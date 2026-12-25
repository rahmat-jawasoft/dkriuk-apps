import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Plus, QrCode, Send, Upload } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { CloudAuthForm } from '../components/CloudAuthForm';
import { PasswordInput } from '../components/PasswordInput';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useSession, type SyncStatus } from '../context/SessionContext';
import { ActionError, saveStaff, updateStore, type ActionErrorCode } from '../db/actions';
import { db } from '../db/dexie';
import { useBackLayer } from '../lib/backNavigation';
import {
  BACKUP_ERROR_MESSAGES,
  BackupError,
  downloadBackup,
  exportBackup,
  parseBackup,
  restoreBackup,
  type BackupFile,
} from '../lib/backup';
import { logoutCloudStore } from '../lib/deviceLogout';
import { formatQty, formatTanggal } from '../lib/format';
import { compressQrisImage, QRIS_ERROR_MESSAGES, QrisImageError } from '../lib/image';
import { isCloudConfigured, PASSWORD_RESET_PATH, supabase, type CloudUser } from '../lib/supabase';
import { isExtraSauceStock } from '../lib/stockCategories';
import { CLOUD_SETUP_ERROR_MESSAGES, CloudSetupError, connectLocalStoreToCloud, createSupabaseRemote } from '../lib/sync';
import { describeTelegramError } from '../lib/telegram';
import { retryTelegramOutbox, sendTelegramTest } from '../lib/telegramOutbox';
import type { OjolChannel, StaffPin, StaffRole, StockItem, TelegramOutboxItem } from '../types/models';

const NO_STAFF: StaffPin[] = [];
const NO_STOCK: StockItem[] = [];
const NO_OUTBOX: TelegramOutboxItem[] = [];

// Kelas dasar tidak memuat ukuran, lebar, atau padding. Varian di bawahnya menambahkan itu,
// supaya tidak ada dua kelas yang saling bertabrakan (mis. px-4 dan px-2) pada satu elemen.
const PRIMARY_BASE =
  'rounded-xl bg-orange-700 font-semibold text-white transition hover:bg-orange-800 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100';
const PRIMARY_BUTTON = `min-h-12 w-full px-4 ${PRIMARY_BASE}`;
const PRIMARY_BUTTON_SMALL = `min-h-11 w-full px-4 ${PRIMARY_BASE}`;
const SECONDARY_BASE = 'rounded-xl bg-stone-100 font-medium text-stone-800 hover:bg-stone-200 disabled:opacity-50';
const SECONDARY_BUTTON = `min-h-11 px-4 ${SECONDARY_BASE}`;
const DANGER_BUTTON = 'min-h-11 rounded-xl bg-red-600 px-4 font-semibold text-white hover:bg-red-700 disabled:opacity-50';
const FIELD =
  'min-h-12 w-full rounded-xl border border-stone-300 bg-white px-4 text-base text-stone-900 outline-none focus:border-orange-700 focus:ring-2 focus:ring-orange-200';
const LABEL = 'block text-sm font-semibold';
const HINT = 'mt-1 text-sm text-stone-600';
const CARD = 'mt-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-xs';
const GROUP = 'mt-5 text-sm font-bold text-stone-600';

const ROLE_LABELS: Record<StaffRole, string> = { owner: 'Pemilik', cashier: 'Kasir' };
const OJOL_APPS: { key: OjolChannel; label: string }[] = [
  { key: 'gofood', label: 'GoFood' },
  { key: 'grabfood', label: 'GrabFood' },
  { key: 'shopeefood', label: 'ShopeeFood' },
];

const ERROR_MESSAGES: Partial<Record<ActionErrorCode, string>> = {
  NAMA_KOSONG: 'Nama belum diisi.',
  PERSEN_TIDAK_VALID: 'Persen komisi harus angka bulat dari 0 sampai 100.',
  GAMBAR_TIDAK_VALID: 'Gambar tidak bisa dipakai. Coba foto lain.',
  PIN_TIDAK_VALID: 'PIN harus 4 sampai 6 angka.',
  PIN_TERLALU_MUDAH: 'PIN 1234 dan 0000 adalah PIN bawaan yang diketahui semua orang. Pakai PIN lain.',
  PIN_SUDAH_DIPAKAI: 'PIN ini sudah dipakai staf lain. Pakai PIN lain.',
  STOK_SAUS_TIDAK_VALID: 'Bahan stok saus tidak valid. Pilih saus sambal atau saus tomat yang aktif.',
  PEMILIK_TERAKHIR: 'Harus ada minimal satu Pemilik yang aktif.',
  STAF_TIDAK_DITEMUKAN: 'Staf tidak ditemukan.',
  TELEGRAM_TIDAK_VALID: 'Chat ID Telegram harus angka, misalnya 123456789.',
};

function describeError(error: unknown, fallback: string): string {
  const message = error instanceof ActionError ? ERROR_MESSAGES[error.code] : undefined;
  if (!message) console.error(fallback, error);
  return message ?? fallback;
}

function FormError({ message }: { message: string }) {
  if (message === '') return null;
  return (
    <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
      {message}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Profil toko
// ---------------------------------------------------------------------------

function ProfileCard() {
  const { store } = useSession();
  const { showToast } = useToast();
  const ids = { name: useId(), address: useId(), phone: useId() };
  const [name, setName] = useState(store.name);
  const [address, setAddress] = useState(store.address);
  const [phone, setPhone] = useState(store.phone);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const isChanged = name.trim() !== store.name || address.trim() !== store.address || phone.trim() !== store.phone;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await updateStore({ storeId: store.id, name, address, phone });
      showToast('Profil toko tersimpan');
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan profil. Coba lagi.'));
    }
    setIsBusy(false);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={CARD} aria-label="Profil Toko">
      <h3 className="font-bold">Profil Toko</h3>
      <p className={HINT}>Nama, alamat, dan nomor ini tampil di struk pembeli.</p>

      <label htmlFor={ids.name} className={`mt-3 ${LABEL}`}>
        Nama Gerobak / Toko
      </label>
      <input
        id={ids.name}
        type="text"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={50}
        autoComplete="off"
        className={`mt-1 ${FIELD}`}
      />

      <label htmlFor={ids.address} className={`mt-4 ${LABEL}`}>
        Alamat <span className="font-normal text-stone-600">(boleh kosong)</span>
      </label>
      <input
        id={ids.address}
        type="text"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
        maxLength={120}
        autoComplete="off"
        placeholder="Contoh: Jl. Cilincing Raya No. 5"
        className={`mt-1 ${FIELD}`}
      />

      <label htmlFor={ids.phone} className={`mt-4 ${LABEL}`}>
        No. WhatsApp Toko <span className="font-normal text-stone-600">(boleh kosong)</span>
      </label>
      <input
        id={ids.phone}
        type="tel"
        inputMode="tel"
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
        maxLength={20}
        autoComplete="off"
        placeholder="Contoh: 08123456789"
        className={`mt-1 tabular-nums ${FIELD}`}
      />

      <FormError message={error} />
      <button type="submit" disabled={isBusy || !isChanged} className={`mt-4 ${PRIMARY_BUTTON}`}>
        {isBusy ? 'Menyimpan...' : 'Simpan Profil'}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Potongan komisi ojol
// ---------------------------------------------------------------------------

function CommissionCard() {
  const { store } = useSession();
  const { showToast } = useToast();
  const baseId = useId();
  const [texts, setTexts] = useState<Record<OjolChannel, string>>(() => ({
    gofood: String(store.ojol_commission_percent.gofood),
    grabfood: String(store.ojol_commission_percent.grabfood),
    shopeefood: String(store.ojol_commission_percent.shopeefood),
  }));
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const isChanged = OJOL_APPS.some(({ key }) => texts[key].trim() !== String(store.ojol_commission_percent[key]));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    // Kolom kosong dianggap 0; selain angka bulat ditolak oleh updateStore.
    const toPercent = (text: string) => (text.trim() === '' ? 0 : /^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);
    setIsBusy(true);
    setError('');
    try {
      const updated = await updateStore({
        storeId: store.id,
        ojolCommissionPercent: {
          gofood: toPercent(texts.gofood),
          grabfood: toPercent(texts.grabfood),
          shopeefood: toPercent(texts.shopeefood),
        },
      });
      setTexts({
        gofood: String(updated.ojol_commission_percent.gofood),
        grabfood: String(updated.ojol_commission_percent.grabfood),
        shopeefood: String(updated.ojol_commission_percent.shopeefood),
      });
      showToast('Potongan komisi ojol tersimpan');
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan komisi. Coba lagi.'));
    }
    setIsBusy(false);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={CARD} aria-label="Potongan Komisi Ojol">
      <h3 className="font-bold">Potongan Komisi Ojol (%)</h3>
      <p className={HINT}>
        Bagian yang diambil GoFood/GrabFood/ShopeeFood dari tiap pesanan. Isi 0 jika tidak ingin dihitung. Angka baru hanya
        berlaku untuk pesanan berikutnya.
      </p>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {OJOL_APPS.map(({ key, label }) => (
          <div key={key}>
            <label htmlFor={`${baseId}-${key}`} className="block text-sm font-semibold">
              {label}
            </label>
            <div className="mt-1 flex min-h-12 items-center gap-1 rounded-xl border border-stone-300 bg-white px-3 focus-within:border-orange-700 focus-within:ring-2 focus-within:ring-orange-200">
              <input
                id={`${baseId}-${key}`}
                type="text"
                inputMode="numeric"
                value={texts[key]}
                onChange={(event) => setTexts((current) => ({ ...current, [key]: event.target.value.replace(/\D/g, '').slice(0, 3) }))}
                autoComplete="off"
                className="w-full min-w-0 bg-transparent py-2 text-lg font-bold tabular-nums outline-none"
              />
              <span className="font-bold text-stone-500">%</span>
            </div>
          </div>
        ))}
      </div>

      <FormError message={error} />
      <button type="submit" disabled={isBusy || !isChanged} className={`mt-4 ${PRIMARY_BUTTON}`}>
        {isBusy ? 'Menyimpan...' : 'Simpan Komisi'}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Gambar QRIS
// ---------------------------------------------------------------------------

function QrisCard() {
  const { store } = useSession();
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // supaya file yang sama bisa dipilih lagi
    if (!file || isBusy) return;

    setIsBusy(true);
    setError('');
    try {
      const dataUrl = await compressQrisImage(file);
      await updateStore({ storeId: store.id, qrisImageData: dataUrl });
      showToast('Gambar QRIS terpasang');
    } catch (cause) {
      const message =
        cause instanceof QrisImageError ? QRIS_ERROR_MESSAGES[cause.code] : describeError(cause, 'Gagal memasang gambar. Coba lagi.');
      setError(message);
      showToast(message, 'error');
    }
    setIsBusy(false);
  }

  async function handleRemove() {
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await updateStore({ storeId: store.id, qrisImageData: null });
      showToast('Gambar QRIS dihapus');
    } catch (cause) {
      setError(describeError(cause, 'Gagal menghapus gambar. Coba lagi.'));
    }
    setIsBusy(false);
  }

  return (
    <section className={CARD} aria-label="QRIS Statis">
      <h3 className="font-bold">QRIS Statis</h3>
      <p className={HINT}>Foto kode QRIS toko Anda. Gambar ini tampil besar saat pembeli memilih bayar QRIS.</p>

      {store.qris_image_data ? (
        <img
          src={store.qris_image_data}
          alt="Kode QRIS toko yang terpasang"
          className="mx-auto mt-3 w-full max-w-60 rounded-xl border border-stone-200"
        />
      ) : (
        <div className="mt-3 rounded-xl border border-dashed border-stone-300 p-6 text-center">
          <QrCode size={40} className="mx-auto text-stone-400" aria-hidden="true" />
          <p className="mt-2 text-sm text-stone-600">Belum ada gambar QRIS</p>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileChange}
        aria-label="Pilih file gambar QRIS"
        className="sr-only"
      />
      <FormError message={error} />
      <div className={`mt-4 grid gap-3 ${store.qris_image_data ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={isBusy}
          className={`min-h-11 w-full px-2 whitespace-nowrap ${PRIMARY_BASE}`}
        >
          {isBusy ? 'Memproses...' : store.qris_image_data ? 'Ganti Gambar' : 'Pilih Gambar QRIS'}
        </button>
        {store.qris_image_data && (
          <button
            type="button"
            onClick={handleRemove}
            disabled={isBusy}
            className={`min-h-11 px-2 whitespace-nowrap ${SECONDARY_BASE}`}
          >
            Hapus Gambar
          </button>
        )}
      </div>
      <p className={HINT}>Hanya foto JPG, PNG, atau WEBP, maksimal 5 MB.</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Saus Lebih
// ---------------------------------------------------------------------------

function ExtraSauceCard() {
  const { store } = useSession();
  const { showToast } = useToast();
  const stockFieldId = useId();
  const qtyFieldId = useId();
  const stockItems = useLiveQuery(
    () => db.stock_items.where('store_id').equals(store.id).toArray(),
    [store.id],
    NO_STOCK,
  );
  const sauceOptions = stockItems
    .filter(
      (stock) =>
        stock.is_active && stock.is_deleted !== true && stock.is_packaging !== true && isExtraSauceStock(stock),
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  const [stockItemId, setStockItemId] = useState(store.extra_sauce_stock?.stock_item_id ?? '');
  const [qtyText, setQtyText] = useState(String(store.extra_sauce_stock?.qty ?? 1));
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const activeStockItemId = sauceOptions.some((stock) => stock.id === stockItemId) ? stockItemId : '';
  const qty = Number(qtyText.trim().replace(',', '.'));
  const selectedStock = sauceOptions.find((stock) => stock.id === activeStockItemId) ?? null;
  const isChanged =
    activeStockItemId !== (store.extra_sauce_stock?.stock_item_id ?? '') ||
    (activeStockItemId !== '' && qty !== store.extra_sauce_stock?.qty);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await updateStore({
        storeId: store.id,
        extraSauceStock: activeStockItemId === '' ? null : { stockItemId: activeStockItemId, qty },
      });
      showToast(
        activeStockItemId === ''
          ? 'Saus lebih tidak memotong stok'
          : `Saus lebih memotong stok ${selectedStock?.name ?? 'bahan'}`,
      );
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan bahan saus. Coba lagi.'));
    }
    setIsBusy(false);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={CARD} aria-label="Saus Lebih">
      <h3 className="font-bold">Saus Lebih</h3>
      <p className={HINT}>
        Stok yang berkurang tiap pembeli minta saus lebih hanya dari saus sambal atau saus tomat. Pilih "Tidak memotong
        stok" jika saus lebih hanya dicatat di struk.
      </p>

      <label htmlFor={stockFieldId} className={`mt-3 ${LABEL}`}>
        Bahan Stok Saus
      </label>
      <select
        id={stockFieldId}
        value={activeStockItemId}
        onChange={(event) => setStockItemId(event.target.value)}
        className={`mt-1 ${FIELD}`}
      >
        <option value="">Tidak memotong stok</option>
        {sauceOptions.map((stock) => (
          <option key={stock.id} value={stock.id}>
            {stock.name} (sisa {formatQty(stock.current_qty)} {stock.unit})
          </option>
        ))}
      </select>
      {sauceOptions.length === 0 && (
        <p className={HINT}>
          Belum ada bahan stok saus sambal atau saus tomat yang aktif. Tambah dulu di tab Stok.
        </p>
      )}

      {activeStockItemId !== '' && (
        <>
          <label htmlFor={qtyFieldId} className={`mt-4 ${LABEL}`}>
            Jumlah Berkurang per Saus Lebih
          </label>
          <div className="mt-1 flex items-center gap-2">
            <div className="w-28 shrink-0">
              <input
                id={qtyFieldId}
                type="text"
                inputMode="decimal"
                value={qtyText}
                onChange={(event) => setQtyText(event.target.value.replace(/[^\d.,]/g, '').slice(0, 8))}
                autoComplete="off"
                className={`tabular-nums ${FIELD}`}
              />
            </div>
            <span className="shrink-0 text-sm text-stone-600">{selectedStock?.unit ?? ''}</span>
          </div>
          <p className={HINT}>Boleh pecahan, misalnya 0,5 untuk setengah porsi atau 0,1 kg.</p>
        </>
      )}

      <FormError message={error} />
      <button type="submit" disabled={isBusy || !isChanged} className={`mt-4 ${PRIMARY_BUTTON}`}>
        {isBusy ? 'Menyimpan...' : 'Simpan Saus Lebih'}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Laporan Telegram
// ---------------------------------------------------------------------------

function TelegramCard() {
  const { store, isLocalMode, cloudUser } = useSession();
  const { showToast } = useToast();
  const chatFieldId = useId();
  const [chatId, setChatId] = useState(store.telegram_chat_id ?? '');
  const [enabled, setEnabled] = useState(store.telegram_enabled === true);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const antrean = useLiveQuery(
    () => db.telegram_outbox.where('store_id').equals(store.id).toArray(),
    [store.id],
    NO_OUTBOX,
  );
  const canSend = supabase !== null && !isLocalMode && cloudUser != null && cloudUser.id === store.owner_user_id;
  const isChanged = chatId.trim() !== (store.telegram_chat_id ?? '') || enabled !== (store.telegram_enabled === true);
  const menunggu = antrean.filter((item) => item.needs_attention !== true);
  const gagal = antrean.filter((item) => item.needs_attention === true);
  const pesanGagal = gagal.find((item) => item.last_error !== null)?.last_error ?? null;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await updateStore({ storeId: store.id, telegramChatId: chatId, telegramEnabled: enabled });
      showToast('Pengaturan Telegram tersimpan');
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan pengaturan Telegram. Coba lagi.'));
    }
    setIsBusy(false);
  }

  async function handleTest() {
    if (isBusy || !supabase || !canSend) return;
    setIsBusy(true);
    setError('');
    const result = await sendTelegramTest(supabase, store.id);
    if (result.ok) showToast('Pesan tes terkirim ke Telegram');
    else {
      const message = describeTelegramError(result.code);
      setError(message);
      showToast(message, 'error');
    }
    setIsBusy(false);
  }

  async function handleRetry() {
    if (isBusy) return;
    setIsBusy(true);
    await retryTelegramOutbox(store.id);
    setIsBusy(false);
    showToast('Laporan akan dicoba lagi');
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={CARD} aria-label="Laporan Telegram">
      <h3 className="font-bold">Laporan Telegram</h3>
      <p className={HINT}>
        Setiap pembayaran selesai dan setiap pembatalan otomatis dikirim ke Telegram pribadi Pemilik, lengkap dengan
        rincian, nama kasir, HPP, untung, komisi, dan laba bersih.
      </p>

      {isLocalMode && (
        <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
          Hubungkan toko ke akun cloud dulu agar laporan Telegram bisa dikirim otomatis.
        </p>
      )}

      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 p-3">
        <input
          type="checkbox"
          checked={enabled}
          disabled={isLocalMode || isBusy}
          onChange={(event) => setEnabled(event.target.checked)}
          className="mt-0.5 h-6 w-6 shrink-0 accent-orange-700"
        />
        <span>
          <span className="block font-semibold">Kirim laporan otomatis</span>
          <span className="block text-sm text-stone-600">Termasuk laporan pembatalan pesanan.</span>
        </span>
      </label>

      <label htmlFor={chatFieldId} className={`mt-4 ${LABEL}`}>
        Chat ID Telegram Pemilik
      </label>
      <input
        id={chatFieldId}
        type="text"
        inputMode="numeric"
        value={chatId}
        disabled={isLocalMode || isBusy}
        onChange={(event) => setChatId(event.target.value.replace(/[^\d-]/g, '').slice(0, 20))}
        autoComplete="off"
        placeholder="Contoh: 123456789"
        className={`mt-1 tabular-nums ${FIELD}`}
      />
      <p className={HINT}>
        Buat bot di @BotFather, pasang token bot di secret Supabase <code>TELEGRAM_BOT_TOKEN</code>, kirim /start ke bot,
        lalu masukkan ID pribadi Anda (bisa dicek lewat @userinfobot).
      </p>

      {!isLocalMode && !canSend && (
        <p className="mt-2 text-sm text-amber-800">Masuk dengan akun pemilik toko agar pengiriman laporan aktif.</p>
      )}
      {(menunggu.length > 0 || pesanGagal !== null) && (
        <div className="mt-3 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm">
          {menunggu.length > 0 && <p className="font-semibold text-stone-800">{menunggu.length} laporan menunggu dikirim.</p>}
          {pesanGagal !== null && (
            <>
              <p className="font-semibold text-red-700">{gagal.length} laporan perlu diperiksa: {pesanGagal}</p>
              <button type="button" onClick={() => void handleRetry()} disabled={isBusy} className={`mt-2 ${SECONDARY_BUTTON}`}>
                Coba Kirim Ulang
              </button>
            </>
          )}
        </div>
      )}

      <FormError message={error} />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button type="submit" disabled={isBusy || !isChanged || isLocalMode} className={PRIMARY_BUTTON_SMALL}>
          {isBusy ? 'Menyimpan...' : 'Simpan'}
        </button>
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={isBusy || isChanged || !canSend || chatId.trim() === ''}
          className={`flex items-center justify-center gap-1 ${SECONDARY_BUTTON}`}
        >
          <Send size={16} aria-hidden="true" />
          Kirim Tes
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Staf & PIN
// ---------------------------------------------------------------------------

function StaffFormSheet({ staff, onClose }: { staff: StaffPin | null; onClose: () => void }) {
  const { store } = useSession();
  const { showToast } = useToast();
  const ids = { name: useId(), pin: useId(), confirm: useId() };
  const [name, setName] = useState(staff?.name ?? '');
  const [role, setRole] = useState<StaffRole>(staff?.role ?? 'cashier');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [isActive, setIsActive] = useState(staff?.is_active ?? true);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  const onlyDigits = (value: string) => value.replace(/\D/g, '').slice(0, 6);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    if (pin !== confirmPin) {
      setError('PIN dan ulangannya tidak sama.');
      return;
    }
    setIsBusy(true);
    setError('');
    try {
      const saved = await saveStaff({ storeId: store.id, staffId: staff?.id, name, role, isActive, pin });
      showToast(pin !== '' ? `PIN ${saved.name} tersimpan` : `Data ${saved.name} tersimpan`);
      onClose();
    } catch (cause) {
      setError(describeError(cause, 'Gagal menyimpan. Coba lagi.'));
      setIsBusy(false);
    }
  }

  return (
    <Sheet title={staff ? `Ubah ${staff.name}` : 'Tambah Staf'} onClose={onClose}>
      <form noValidate onSubmit={handleSubmit}>
        <label htmlFor={ids.name} className={`mt-3 ${LABEL}`}>
          Nama
        </label>
        <input
          id={ids.name}
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={30}
          autoComplete="off"
          placeholder="Contoh: Budi"
          className={`mt-1 ${FIELD}`}
        />

        <fieldset className="mt-4">
          <legend className={LABEL}>Peran</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(['cashier', 'owner'] as const).map((option) => (
              <label
                key={option}
                className={`flex min-h-14 cursor-pointer flex-col justify-center rounded-xl border px-3 py-2 focus-within:ring-2 focus-within:ring-orange-700 focus-within:ring-offset-2 ${
                  role === option ? 'border-orange-700 bg-orange-50' : 'border-stone-200 bg-white'
                }`}
              >
                <input type="radio" name="staff-role" className="sr-only" checked={role === option} onChange={() => setRole(option)} />
                <span className="font-semibold">{ROLE_LABELS[option]}</span>
                <span className="text-xs text-stone-600">
                  {option === 'owner' ? 'Bisa buka Stok, Laporan, Pengaturan' : 'Hanya Kasir, Shift, Belanja'}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <label htmlFor={ids.pin} className={`mt-4 ${LABEL}`}>
          {staff ? 'PIN Baru' : 'PIN'}
        </label>
        <PasswordInput
          id={ids.pin}
          fieldName="PIN baru"
          inputMode="numeric"
          value={pin}
          onChange={(event) => setPin(onlyDigits(event.target.value))}
          autoComplete="new-password"
          placeholder="4 sampai 6 angka"
          className={`tabular-nums ${FIELD}`}
        />
        {staff && <p className={HINT}>Kosongkan jika PIN tidak diganti.</p>}

        <label htmlFor={ids.confirm} className={`mt-4 ${LABEL}`}>
          Ulangi PIN
        </label>
        <PasswordInput
          id={ids.confirm}
          fieldName="ulangan PIN"
          inputMode="numeric"
          value={confirmPin}
          onChange={(event) => setConfirmPin(onlyDigits(event.target.value))}
          autoComplete="new-password"
          placeholder="Ketik PIN yang sama"
          className={`tabular-nums ${FIELD}`}
        />

        {staff && (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 p-3">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
              className="mt-0.5 h-6 w-6 shrink-0 accent-orange-700"
            />
            <span>
              <span className="block font-semibold">Staf masih aktif</span>
              <span className="block text-sm text-stone-600">Hilangkan centang untuk menonaktifkan. PIN-nya tidak bisa dipakai lagi.</span>
            </span>
          </label>
        )}

        <FormError message={error} />
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" onClick={onClose} disabled={isBusy} className={SECONDARY_BUTTON}>
            Batal
          </button>
          <button type="submit" disabled={isBusy} className={PRIMARY_BUTTON_SMALL}>
            {isBusy ? 'Menyimpan...' : 'Simpan'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function StaffCard() {
  const { store } = useSession();
  // undefined = formulir tertutup, null = staf baru.
  const [formStaff, setFormStaff] = useState<StaffPin | null | undefined>(undefined);

  // Semua staf, termasuk yang nonaktif (daftar di SessionContext hanya berisi yang aktif).
  const staff = useLiveQuery(() => db.staff_pins.where('store_id').equals(store.id).toArray(), [store.id], NO_STAFF);
  const sorted = [...staff].sort(
    (a, b) =>
      Number(b.is_active) - Number(a.is_active) || Number(b.role === 'owner') - Number(a.role === 'owner') || a.name.localeCompare(b.name, 'id'),
  );

  return (
    <section className={CARD} aria-label="Staf & PIN">
      <h3 className="font-bold">Staf &amp; PIN</h3>
      <p className={HINT}>PIN Pemilik membuka Stok, Laporan, dan Pengaturan. PIN Kasir dipakai saat ganti kasir.</p>

      <ul className="mt-2 divide-y divide-stone-200">
        {sorted.map((member) => (
          <li key={member.id} className={`flex items-center justify-between gap-2 py-3 ${member.is_active ? '' : 'opacity-60'}`}>
            <div className="min-w-0">
              <p className="font-semibold break-words">{member.name}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1 text-xs font-semibold">
                <span className="rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-stone-700">{ROLE_LABELS[member.role]}</span>
                {member.is_active && member.must_change_pin && (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">PIN bawaan</span>
                )}
                {!member.is_active && (
                  <span className="rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-stone-700">Nonaktif</span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFormStaff(member)}
              aria-label={`Ubah atau ganti PIN ${member.name}`}
              className={`shrink-0 text-sm ${SECONDARY_BUTTON}`}
            >
              Ubah / Ganti PIN
            </button>
          </li>
        ))}
      </ul>

      <button type="button" onClick={() => setFormStaff(null)} className={`mt-2 flex w-full items-center justify-center gap-1 ${SECONDARY_BUTTON}`}>
        <Plus size={18} aria-hidden="true" />
        Tambah Staf
      </button>

      {formStaff !== undefined && <StaffFormSheet staff={formStaff} onClose={() => setFormStaff(undefined)} />}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Akun cloud
// ---------------------------------------------------------------------------

const SYNC_STATUS_TEXT: Record<SyncStatus, string> = {
  local: 'Mode Lokal',
  unconfigured: 'Aplikasi ini belum disetel alamat server cloud. Data tetap aman di HP ini.',
  offline: 'Internet mati. Data dikirim otomatis saat internet kembali.',
  checking: 'Memeriksa akun...',
  needs_login: 'Akun cloud belum masuk di HP ini, jadi data belum terkirim.',
  wrong_account: 'Akun yang masuk bukan pemilik toko ini.',
  syncing: 'Sedang mengirim dan mengambil perubahan toko...',
  error: 'Sinkronisasi dengan cloud belum selesai.',
  pending: 'Ada data menunggu dikirim.',
  synced: 'Semua data sudah tersimpan di cloud.',
};

function CloudCard() {
  const { store, isLocalMode, syncStatus, syncError, pendingSyncCount, cloudUser, syncNow } = useSession();
  const { showToast } = useToast();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  // Swipe-back saat form/konfirmasi inline terbuka hanya menutup form tersebut.
  useBackLayer(() => setIsFormOpen(false), { active: isLocalMode && isFormOpen });
  useBackLayer(() => setConfirmLogout(false), { active: !isLocalMode && confirmLogout && !loggingOut });

  async function handleLogout() {
    if (!confirmLogout || loggingOut || syncStatus !== 'synced' || !cloudUser || pendingSyncCount !== 0) return;
    setLoggingOut(true);
    setLogoutError('');
    try {
      await logoutCloudStore({ storeId: store.id, ownerId: cloudUser.id });
      showToast('Anda sudah keluar dari akun di HP ini.');
    } catch (cause) {
      setLogoutError(cause instanceof Error ? cause.message : 'Gagal keluar. Data lokal tetap disimpan.');
    } finally {
      setLoggingOut(false);
      setConfirmLogout(false);
    }
  }

  /** "Hubungkan ke Akun Cloud": id toko dan semua data lokal dipertahankan, lalu seluruhnya diantrekan untuk dikirim. */
  async function handleConnect(user: CloudUser): Promise<string | null> {
    if (!supabase) return 'Cloud belum disetel di aplikasi ini.';
    try {
      await connectLocalStoreToCloud(createSupabaseRemote(supabase), store.id, user.id);
      setIsFormOpen(false);
      showToast('Toko terhubung ke cloud. Data sedang dikirim.');
      return null;
    } catch (cause) {
      if (cause instanceof CloudSetupError) return CLOUD_SETUP_ERROR_MESSAGES[cause.code];
      console.error('Gagal menghubungkan toko ke cloud', cause);
      return 'Gagal menghubungkan toko. Data di HP ini tidak berubah. Coba lagi.';
    }
  }

  /** Masuk lagi ke toko yang sudah terhubung: hanya akun pemilik toko ini yang diterima. */
  async function handleReLogin(user: CloudUser): Promise<string | null> {
    if (user.id !== store.owner_user_id) return CLOUD_SETUP_ERROR_MESSAGES.BUKAN_PEMILIK_TOKO;
    showToast('Berhasil masuk. Data akan dikirim otomatis.');
    return null;
  }

  if (isLocalMode) {
    return (
      <section className={CARD} aria-label="Akun Cloud">
        <h3 className="font-bold">Akun Cloud</h3>
        {!isCloudConfigured ? (
          <p className={HINT}>
            Toko ini memakai Mode Lokal: data hanya tersimpan di HP ini. Aplikasi ini belum disetel alamat server cloud, jadi
            rajinlah mengunduh cadangan data di bawah.
          </p>
        ) : (
          <>
            <p className={HINT}>
              Toko ini memakai Mode Lokal: data hanya tersimpan di HP ini. Hubungkan ke akun cloud supaya data ikut tersimpan
              di server dan tidak hilang kalau HP rusak. Semua menu, stok, dan riwayat pesanan yang ada sekarang ikut dikirim.
            </p>
            {isFormOpen ? (
              <div className="mt-3 rounded-xl border border-stone-200 p-3">
                <CloudAuthForm
                  initialMode="signup"
                  onAuthenticated={handleConnect}
                  submitLabel={{ signup: 'Daftar & Hubungkan', signin: 'Masuk & Hubungkan' }}
                />
                <button type="button" onClick={() => setIsFormOpen(false)} className={`mt-3 w-full ${SECONDARY_BUTTON}`}>
                  Batal
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setIsFormOpen(true)} className={`mt-3 ${PRIMARY_BUTTON}`}>
                Hubungkan ke Akun Cloud
              </button>
            )}
          </>
        )}
      </section>
    );
  }

  const needsLogin = syncStatus === 'needs_login' || syncStatus === 'wrong_account';
  const canSyncNow = syncStatus === 'pending' || syncStatus === 'error' || syncStatus === 'synced';
  const statusStyle =
    syncStatus === 'synced'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : syncStatus === 'syncing' || syncStatus === 'checking'
        ? 'border-stone-200 bg-stone-100 text-stone-700'
        : 'border-amber-200 bg-amber-50 text-amber-800';

  return (
    <section className={CARD} aria-label="Akun Cloud">
      <h3 className="font-bold">Akun Cloud</h3>
      <p className={HINT}>Toko ini terhubung ke akun cloud. Data dikirim otomatis tiap kali ada internet.</p>

      {cloudUser?.email && <p className="mt-2 text-sm break-all text-stone-800">Akun: {cloudUser.email}</p>}
      <p role="status" className={`mt-2 rounded-xl border px-3 py-2 text-sm font-semibold ${statusStyle}`}>
        {SYNC_STATUS_TEXT[syncStatus]}
        {pendingSyncCount > 0 && syncStatus !== 'synced' && <span className="tabular-nums"> ({pendingSyncCount} data antre)</span>}
      </p>
      {syncStatus === 'error' && syncError && <FormError message={syncError} />}
      {!needsLogin && isCloudConfigured && (
        <a href={PASSWORD_RESET_PATH} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-orange-700 underline">
          Lupa kata sandi akun toko?
        </a>
      )}

      {loggingOut ? <p role="status" className={HINT}>Sedang keluar dari akun di HP ini...</p> : needsLogin ? (
        <div className="mt-3 rounded-xl border border-stone-200 p-3">
          <p className="text-sm font-semibold">Masuk lagi dengan email pemilik toko ini</p>
          <CloudAuthForm
            initialMode="signin"
            allowSignup={false}
            onAuthenticated={handleReLogin}
            submitLabel={{ signup: 'Masuk', signin: 'Masuk' }}
          />
        </div>
      ) : (
        syncStatus !== 'unconfigured' && (
          <button type="button" onClick={() => void syncNow()} disabled={!canSyncNow} className={`mt-3 w-full ${SECONDARY_BUTTON}`}>
            Sinkronkan Sekarang
          </button>
        )
      )}

      {!needsLogin && (
        confirmLogout ? (
          <div role="alertdialog" aria-label="Konfirmasi keluar akun" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="font-semibold">Keluar dari {store.name} di HP ini?</p>
            <p className="mt-1 text-sm">Salinan data toko di HP ini akan dihapus. Data yang sudah tersinkron tetap ada di cloud dan bisa dibuka lagi dengan akun yang sama. Keranjang yang belum dibayar tidak disimpan. Perangkat lain tetap masuk.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" disabled={loggingOut} onClick={() => setConfirmLogout(false)} className={SECONDARY_BUTTON}>Batal</button>
              <button type="button" disabled={loggingOut || syncStatus !== 'synced' || pendingSyncCount !== 0}
                onClick={() => void handleLogout()} className={DANGER_BUTTON}>{loggingOut ? 'Keluar...' : 'Ya, keluar'}</button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={syncStatus !== 'synced' || pendingSyncCount !== 0}
            onClick={() => { setLogoutError(''); setConfirmLogout(true); }} className={`mt-3 w-full ${SECONDARY_BUTTON}`}>
            Keluar &amp; Ganti Akun
          </button>
        )
      )}
      {!needsLogin && syncStatus !== 'synced' && <p className={HINT}>Untuk keluar, sambungkan internet dan tunggu sampai semua data tersinkron.</p>}
      <FormError message={logoutError} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Cadangan data
// ---------------------------------------------------------------------------

function BackupCard() {
  const { isLocalMode, lockOwner } = useSession();
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  // Cadangan yang sudah dipilih dan lolos pemeriksaan, menunggu konfirmasi.
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  // Swipe-back saat konfirmasi pulihkan data terbuka hanya menutup konfirmasinya.
  useBackLayer(() => setPending(null), { active: pending !== null && !isBusy });

  const describeBackupError = (cause: unknown, fallback: string) => {
    if (cause instanceof BackupError) return BACKUP_ERROR_MESSAGES[cause.code];
    console.error(fallback, cause);
    return fallback;
  };

  async function handleDownload() {
    if (isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      downloadBackup(await exportBackup());
      showToast('File cadangan diunduh');
    } catch (cause) {
      setError(describeBackupError(cause, 'Gagal membuat cadangan. Coba lagi.'));
    }
    setIsBusy(false);
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setPending(null);
    try {
      setPending(parseBackup(await file.text()));
    } catch (cause) {
      setError(describeBackupError(cause, 'File tidak bisa dibaca.'));
    }
  }

  async function handleRestore() {
    if (!pending || isBusy) return;
    setIsBusy(true);
    setError('');
    try {
      await restoreBackup(pending);
      setPending(null);
      showToast('Data dipulihkan dari cadangan');
      // PIN ikut berganti dengan isi cadangan, jadi Mode Pemilik dikunci lagi.
      lockOwner();
    } catch (cause) {
      setError(describeBackupError(cause, 'Gagal memulihkan data. Data di HP ini tidak berubah.'));
      setIsBusy(false);
    }
  }

  return (
    <section className={CARD} aria-label="Cadangan Data">
      <h3 className="font-bold">Cadangan Data</h3>
      <p className={HINT}>
        File cadangan berisi semua data toko: menu, stok, pesanan, belanja, dan PIN (dalam bentuk teracak). Simpan di tempat
        aman di luar HP ini.
      </p>

      <button type="button" onClick={handleDownload} disabled={isBusy} className={`mt-3 flex items-center justify-center gap-2 ${PRIMARY_BUTTON}`}>
        <Download size={20} aria-hidden="true" />
        Unduh Cadangan Data
      </button>

      {isLocalMode && (
        <>
          <input
            ref={inputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            aria-label="Pilih file cadangan"
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={isBusy}
            className={`mt-3 flex w-full items-center justify-center gap-2 ${SECONDARY_BUTTON}`}
          >
            <Upload size={18} aria-hidden="true" />
            Pulihkan dari Cadangan
          </button>
        </>
      )}

      {pending && (
        <div role="alertdialog" aria-label="Konfirmasi pulihkan data" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3">
          <p className="font-bold text-red-700">Semua data di HP ini akan diganti</p>
          <p className="mt-1 text-sm text-stone-800">
            Isi file cadangan{pending.exported_at !== '' ? ` tanggal ${formatTanggal(pending.exported_at)}` : ''}:{' '}
            {pending.tables.menu_items.length} menu, {pending.tables.orders.length} pesanan, {pending.tables.expenses.length}{' '}
            belanja. Data yang ada sekarang akan hilang dan tidak bisa dikembalikan.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setPending(null)} disabled={isBusy} className={SECONDARY_BUTTON}>
              Batal
            </button>
            <button type="button" onClick={handleRestore} disabled={isBusy} className={DANGER_BUTTON}>
              {isBusy ? 'Memulihkan...' : 'Ya, Ganti Semua'}
            </button>
          </div>
        </div>
      )}

      <FormError message={error} />
    </section>
  );
}

// ---------------------------------------------------------------------------

/** Pengaturan toko. Hanya bisa dibuka dalam Mode Pemilik (lihat App.tsx). */
export function SettingsPage() {
  const { store } = useSession();

  return (
    <div className="pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <h2 className="text-2xl font-bold tracking-tight">Pengaturan</h2>
      {/* key = id toko: setelah data dipulihkan dari cadangan, formulir diisi ulang dari toko yang baru. */}
      <h3 className={GROUP}>Toko</h3>
      <ProfileCard key={`profile-${store.id}`} />
      <CommissionCard key={`commission-${store.id}`} />
      <QrisCard />
      <ExtraSauceCard key={`sauce-${store.id}`} />
      <h3 className={GROUP}>Notifikasi</h3>
      <TelegramCard key={`telegram-${store.id}`} />
      <h3 className={GROUP}>Tim</h3>
      <StaffCard />
      <h3 className={GROUP}>Akun &amp; Data</h3>
      <CloudCard />
      <BackupCard />
    </div>
  );
}

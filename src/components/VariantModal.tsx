import { Minus, Plus } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { getUnitPrice } from '../lib/calculations';
import { formatRupiah } from '../lib/format';
import type { MenuItem, OrderChannel } from '../types/models';
import { Sheet } from './Sheet';

export interface VariantSelection {
  variantName: string | null;
  sambalOption: string | null;
  note: string;
  qty: number;
}

interface VariantModalProps {
  menu: MenuItem;
  channel: OrderChannel;
  /** Porsi yang masih bisa ditambahkan; null jika menu tidak melacak stok. */
  maxQty: number | null;
  onAdd: (selection: VariantSelection) => void;
  onClose: () => void;
}

/** Bottom sheet pilih potongan ayam, level sambal, catatan, dan jumlah. */
export function VariantModal({ menu, channel, maxQty, onAdd, onClose }: VariantModalProps) {
  const noteFieldId = useId();
  const hasVariants = menu.variants.length > 0;
  const hasSambal = menu.sambal_options.length > 0;

  // Potongan sengaja tidak dipilihkan otomatis karena mengubah harga; sambal memakai pilihan pertama.
  const [variantName, setVariantName] = useState<string | null>(null);
  const [sambalOption, setSambalOption] = useState<string | null>(hasSambal ? menu.sambal_options[0] : null);
  const [note, setNote] = useState('');
  const [qty, setQty] = useState(1);

  const variant = menu.variants.find((option) => option.name === variantName) ?? null;
  const unitPrice = getUnitPrice(menu, channel, variant);
  const needsVariant = hasVariants && variant === null;
  const canIncrease = maxQty === null || qty < maxQty;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (needsVariant) return;
    onAdd({ variantName: variant?.name ?? null, sambalOption, note: note.trim(), qty });
  }

  return (
    <Sheet
      title={menu.name}
      description={maxQty !== null ? `Sisa stok: ${maxQty} porsi` : undefined}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit}>
        {hasVariants && (
          <fieldset className="mt-3">
            <legend className="text-sm font-semibold">Pilih Potongan</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {menu.variants.map((option) => {
                const isSelected = option.name === variantName;
                return (
                  <label
                    key={option.name}
                    className={`flex min-h-14 cursor-pointer flex-col justify-center rounded-xl border px-3 py-2 transition-[background-color,border-color,transform] duration-150 active:scale-[0.98] focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 ${
                      isSelected ? 'border-brand bg-brand-soft' : 'border-line bg-surface'
                    }`}
                  >
                    <input
                      type="radio"
                      name="variant"
                      className="sr-only"
                      checked={isSelected}
                      onChange={() => setVariantName(option.name)}
                    />
                    <span className="font-semibold">{option.name}</span>
                    <span className="text-sm font-bold tabular-nums text-brand">
                      {formatRupiah(getUnitPrice(menu, channel, option))}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        {hasSambal && (
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold">Pilih Sambal</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {menu.sambal_options.map((option) => {
                const isSelected = option === sambalOption;
                return (
                  <label
                    key={option}
                    className={`flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 active:scale-95 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 ${
                      isSelected ? 'border-brand bg-brand-soft text-ink' : 'border-line bg-surface text-ink'
                    }`}
                  >
                    <input
                      type="radio"
                      name="sambal"
                      className="sr-only"
                      checked={isSelected}
                      onChange={() => setSambalOption(option)}
                    />
                    {option}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        <label htmlFor={noteFieldId} className="mt-4 block text-sm font-semibold">
          Catatan <span className="font-normal text-muted">(boleh kosong)</span>
        </label>
        <input
          id={noteFieldId}
          type="text"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={60}
          autoComplete="off"
          placeholder="Contoh: sambal dipisah"
          className="field mt-1"
        />

        <div className="mt-4 flex items-center justify-between gap-3">
          <span className="text-sm font-semibold">Jumlah</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Kurangi jumlah"
              onClick={() => setQty((current) => Math.max(1, current - 1))}
              disabled={qty <= 1}
              className="grid h-12 w-12 place-items-center rounded-xl bg-surface-muted text-ink transition-[background-color,transform] duration-150 hover:bg-line active:scale-95 disabled:pointer-events-none disabled:opacity-50"
            >
              <Minus size={20} aria-hidden="true" />
            </button>
            <span className="w-8 text-center text-xl font-bold tabular-nums" aria-live="polite">
              {qty}
            </span>
            <button
              type="button"
              aria-label="Tambah jumlah"
              onClick={() => setQty((current) => current + 1)}
              disabled={!canIncrease}
              className="grid h-12 w-12 place-items-center rounded-xl bg-surface-muted text-ink transition-[background-color,transform] duration-150 hover:bg-line active:scale-95 disabled:pointer-events-none disabled:opacity-50"
            >
              <Plus size={20} aria-hidden="true" />
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={needsVariant}
          className="btn btn-primary mt-5 w-full min-h-12"
        >
          {needsVariant ? 'Pilih potongan dulu' : `Tambah ke Keranjang • ${formatRupiah(unitPrice * qty)}`}
        </button>
      </form>
    </Sheet>
  );
}

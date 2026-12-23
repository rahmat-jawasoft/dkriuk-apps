// Edge Function: kirim laporan pembayaran/void ke Telegram pribadi Pemilik.
// Token bot hanya ada di secret TELEGRAM_BOT_TOKEN (server), tidak pernah dikirim ke browser.
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type ErrorCode =
  | 'CHAT_BELUM_DIATUR'
  | 'CHAT_TIDAK_DITEMUKAN'
  | 'BOT_DIBLOKIR'
  | 'TOKEN_TIDAK_VALID'
  | 'BOT_TOKEN_BELUM_DIATUR'
  | 'PESAN_TERLALU_PANJANG'
  | 'TERLALU_SERING'
  | 'PEMILIK_TIDAK_VALID'
  | 'PERMINTAAN_TIDAK_VALID'
  | 'SERVER_TIDAK_TERJANGKAU'
  | 'GAGAL_KIRIM_TELEGRAM';

const ERROR_MESSAGES: Record<ErrorCode, string> = {
  CHAT_BELUM_DIATUR: 'Chat ID Telegram belum diisi di Pengaturan.',
  CHAT_TIDAK_DITEMUKAN: 'Chat Telegram tidak ditemukan. Periksa Chat ID dan pastikan Anda sudah mengirim pesan ke bot.',
  BOT_DIBLOKIR: 'Bot Telegram diblokir atau dibatasi. Buka obrolan dengan bot, lalu kirim /start lagi.',
  TOKEN_TIDAK_VALID: 'Token bot Telegram tidak berlaku. Periksa secret TELEGRAM_BOT_TOKEN di Supabase.',
  BOT_TOKEN_BELUM_DIATUR: 'Token bot Telegram belum dipasang di server.',
  PESAN_TERLALU_PANJANG: 'Pesan laporan terlalu panjang untuk Telegram.',
  TERLALU_SERING: 'Telegram atau server membatasi pengiriman. Coba lagi sebentar.',
  PEMILIK_TIDAK_VALID: 'Sesi pemilik tidak berlaku untuk mengirim laporan.',
  PERMINTAAN_TIDAK_VALID: 'Isi permintaan laporan tidak benar.',
  SERVER_TIDAK_TERJANGKAU: 'Server laporan tidak bisa dihubungi. Laporan akan dicoba lagi otomatis.',
  GAGAL_KIRIM_TELEGRAM: 'Telegram gagal menerima laporan.',
};

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function fail(code: ErrorCode, status = 400): Response {
  return json({ ok: false, code, message: ERROR_MESSAGES[code] }, status);
}

function readKey(jsonEnv: string, legacyEnv: string): string | null {
  const raw = Deno.env.get(jsonEnv);
  if (raw) {
    try {
      const map = JSON.parse(raw) as Record<string, unknown>;
      const value = map.default ?? Object.values(map)[0];
      if (typeof value === 'string' && value !== '') return value;
    } catch { /* Fall back ke nama variabel lama. */ }
  }
  return Deno.env.get(legacyEnv) ?? null;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);
}

function telegramErrorCode(status: number, description: string): ErrorCode {
  const lower = description.toLowerCase();
  if (lower.includes('chat not found')) return 'CHAT_TIDAK_DITEMUKAN';
  if (lower.includes('bot was blocked') || lower.includes('bot was kicked') || lower.includes('user is deactivated')) {
    return 'BOT_DIBLOKIR';
  }
  if (status === 401 || lower.includes('unauthorized')) return 'TOKEN_TIDAK_VALID';
  if (lower.includes('message is too long')) return 'PESAN_TERLALU_PANJANG';
  if (status === 429 || lower.includes('retry after')) return 'TERLALU_SERING';
  return 'GAGAL_KIRIM_TELEGRAM';
}

interface RequestBody {
  mode?: unknown;
  eventId?: unknown;
  storeId?: unknown;
  orderId?: unknown;
  kind?: unknown;
  messages?: unknown;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return fail('PERMINTAAN_TIDAK_VALID', 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const publishableKey = readKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
  const secretKey = readKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  if (!supabaseUrl || !publishableKey || !secretKey) return fail('GAGAL_KIRIM_TELEGRAM', 500);
  if (!botToken) return fail('BOT_TOKEN_BELUM_DIATUR', 500);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return fail('PEMILIK_TIDAK_VALID', 401);

  // Client yang dibatasi RLS: hanya bisa membaca toko milik pengguna yang sedang masuk.
  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser();
  if (authError || !userData.user) return fail('PEMILIK_TIDAK_VALID', 401);

  let body: RequestBody;
  try {
    body = await req.json() as RequestBody;
  } catch {
    return fail('PERMINTAAN_TIDAK_VALID');
  }

  const mode = body.mode === 'test' ? 'test' : 'report';
  if (!isUuid(body.storeId)) return fail('PERMINTAAN_TIDAK_VALID');
  const storeId = body.storeId;

  const { data: store, error: storeError } = await userClient
    .from('stores')
    .select('id, owner_user_id, telegram_chat_id, telegram_enabled')
    .eq('id', storeId)
    .maybeSingle();
  if (storeError || !store || store.owner_user_id !== userData.user.id) return fail('PEMILIK_TIDAK_VALID', 403);

  const chatId = typeof store.telegram_chat_id === 'string' ? store.telegram_chat_id.trim() : '';
  if (chatId === '') return fail('CHAT_BELUM_DIATUR');
  if (mode === 'report' && store.telegram_enabled !== true) return json({ ok: true, skipped: true });

  const messages = mode === 'test'
    ? ['<b>✅ Tes laporan Telegram</b>\nKiosku terhubung. Laporan pembayaran dan pembatalan akan dikirim ke chat ini.']
    : body.messages;
  if (
    !Array.isArray(messages) ||
    messages.length === 0 ||
    messages.length > 50 ||
    !messages.every((text) => typeof text === 'string' && text.length > 0 && text.length <= 4096)
  ) {
    return fail('PERMINTAAN_TIDAK_VALID');
  }

  const eventId = mode === 'report' && isUuid(body.eventId) ? body.eventId : null;
  const kind = mode === 'test' ? 'test' : body.kind === 'void' ? 'void' : 'payment';
  const orderId = isUuid(body.orderId) ? body.orderId : '00000000-0000-0000-0000-000000000000';
  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const nowIso = new Date().toISOString();

  // Dedup berdasarkan event_id antrean lokal: mencegah laporan ganda bila respons tersesat lalu di-retry.
  if (eventId) {
    const { error: insertError } = await admin.from('telegram_deliveries').insert({
      event_id: eventId,
      store_id: storeId,
      order_id: orderId,
      kind,
      status: 'sending',
      attempts: 1,
      updated_at: nowIso,
    });
    if (insertError) {
      if (insertError.code !== '23505') return fail('GAGAL_KIRIM_TELEGRAM', 500);
      const { data: existing } = await admin.from('telegram_deliveries')
        .select('status, attempts, updated_at')
        .eq('event_id', eventId)
        .maybeSingle();
      if (existing?.status === 'sent') return json({ ok: true, deduped: true });
      if (existing?.status === 'sending' && Date.now() - Date.parse(existing.updated_at) < 2 * 60_000) {
        return fail('TERLALU_SERING', 409);
      }
      await admin.from('telegram_deliveries').update({
        status: 'sending',
        attempts: (existing?.attempts ?? 0) + 1,
        updated_at: nowIso,
        last_error: null,
      }).eq('event_id', eventId);
    }
  }

  for (const text of messages) {
    let response: Response;
    try {
      response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
    } catch (cause) {
      const code: ErrorCode = 'SERVER_TIDAK_TERJANGKAU';
      console.error('Telegram tidak terjangkau', cause instanceof Error ? cause.message : cause);
      if (eventId) await admin.from('telegram_deliveries').update({ status: 'failed', last_error: code }).eq('event_id', eventId);
      return fail(code, 502);
    }
    const payload = await response.json().catch(() => null) as { ok?: boolean; description?: string } | null;
    if (!response.ok || !payload?.ok) {
      const description = payload?.description ?? `HTTP ${response.status}`;
      const code = telegramErrorCode(response.status, description);
      console.error('Telegram menolak pesan', response.status, description);
      if (eventId) await admin.from('telegram_deliveries').update({ status: 'failed', last_error: code }).eq('event_id', eventId);
      return fail(code, code === 'TERLALU_SERING' ? 429 : 400);
    }
  }

  if (eventId) {
    await admin.from('telegram_deliveries').update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
      .eq('event_id', eventId);
  }
  return json({ ok: true });
});

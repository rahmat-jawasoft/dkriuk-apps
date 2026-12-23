import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { useSession } from '../context/SessionContext';
import { db } from '../db/dexie';
import { supabase } from '../lib/supabase';
import { flushTelegramOutbox, sendViaSupabase } from '../lib/telegramOutbox';
import type { TelegramOutboxItem } from '../types/models';

const NO_OUTBOX: TelegramOutboxItem[] = [];

/**
 * Mengirim antrean laporan Telegram otomatis begitu toko terhubung ke cloud, pemilik masuk, dan online.
 * Tidak merender apa pun; dipasang di dalam SessionProvider.
 */
export function TelegramOutboxRunner() {
  const { store, isLocalMode, isOnline, cloudUser } = useSession();
  const canSend = supabase !== null && !isLocalMode && cloudUser != null && cloudUser.id === store.owner_user_id;
  const outbox = useLiveQuery(
    () => db.telegram_outbox.where('store_id').equals(store.id).toArray(),
    [store.id],
    NO_OUTBOX,
  );

  useEffect(() => {
    if (!canSend || !isOnline || outbox.length === 0 || supabase === null) return;
    const send = sendViaSupabase(supabase);
    const run = () => void flushTelegramOutbox(store.id, send);
    const timer = window.setTimeout(run, 300);
    const interval = window.setInterval(run, 30_000);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
    };
  }, [canSend, isOnline, outbox, store.id]);

  return null;
}

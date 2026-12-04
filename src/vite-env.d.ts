/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Project URL Supabase, mis. https://abcdefgh.supabase.co. Kosong = aplikasi hanya Mode Lokal. */
  readonly VITE_SUPABASE_URL?: string;
  /** Kunci publik Supabase (publishable key, diawali sb_publishable_). Bukan secret key. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Nama lama untuk kunci publik (anon key). Hanya dibaca jika VITE_SUPABASE_PUBLISHABLE_KEY kosong. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

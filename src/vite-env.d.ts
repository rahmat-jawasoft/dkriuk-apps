/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Project URL Supabase, mis. https://abcdefgh.supabase.co. Kosong = aplikasi hanya Mode Lokal. */
  readonly VITE_SUPABASE_URL?: string;
  /** Kunci publik Supabase (anon / publishable key). Bukan service_role key. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

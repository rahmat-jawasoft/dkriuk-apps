import { AlertTriangle, RotateCw, Trash2 } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearAppCacheAndReload } from '../lib/pwaRecovery';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Pengaman tampilan: bila terjadi error saat render, jangan biarkan layar menjadi putih kosong.
 * Data lokal di IndexedDB tidak dihapus; pengguna cukup memuat ulang halaman.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Kiosku gagal ditampilkan', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center bg-cream px-4 py-8 text-center text-ink sm:border-x sm:border-line">
        <div className="alert-warning grid h-16 w-16 place-items-center rounded-2xl border">
          <AlertTriangle size={32} aria-hidden="true" />
        </div>
        <h1 className="page-title mt-4">Aplikasi belum bisa dibuka</h1>
        <p className="mt-2 text-sm text-muted">
          Terjadi kesalahan saat menampilkan halaman. Data toko di HP ini tetap aman dan tidak dihapus.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="btn btn-primary mt-5 w-full min-h-12"
        >
          <RotateCw size={18} aria-hidden="true" />
          Muat Ulang Aplikasi
        </button>
        <button
          type="button"
          onClick={() => void clearAppCacheAndReload()}
          className="btn btn-secondary mt-2 w-full"
        >
          <Trash2 size={18} aria-hidden="true" />
          Bersihkan Cache &amp; Muat Ulang
        </button>
        <p className="meta-text mt-2">
          Tombol kedua menghapus cache aplikasi saja. Data toko di HP ini tidak dihapus.
        </p>
        <details className="mt-4 w-full text-left text-xs text-muted">
          <summary className="cursor-pointer py-2 font-semibold">Lihat rincian kesalahan</summary>
          <p className="rounded-xl border border-line bg-surface-muted p-3 break-words">
            {this.state.error.message || 'Kesalahan tidak diketahui'}
          </p>
        </details>
      </div>
    );
  }
}

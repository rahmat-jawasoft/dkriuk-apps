import { useEffect, useRef } from 'react';

const STATE_KEY = '__kioskuBack';
const TOKEN_PREFIX = 'kiosku:';
const ROOT_TOKEN = `${TOKEN_PREFIX}root`;

export interface BackHistoryAdapter {
  readonly state: unknown;
  pushState(data: unknown, unused: string): void;
  replaceState(data: unknown, unused: string): void;
  back(): void;
}

type PopStateListener = () => void;

interface Layer {
  token: string;
  onBack: () => void;
  canGoBack: () => boolean;
}

function tokenOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null) return null;
  const marker = (state as Record<string, unknown>)[STATE_KEY];
  if (typeof marker !== 'object' || marker === null) return null;
  const token = (marker as Record<string, unknown>).token;
  return typeof token === 'string' ? token : null;
}

/**
 * Menyambungkan gestur kembali (swipe-back / tombol back) ke tumpukan layer aplikasi.
 * Setiap layer yang aktif punya satu entri riwayat sendiri. Saat pengguna mundur,
 * layer teratas ditutup; di akar aplikasi entri penjaga dipasang lagi supaya aplikasi tidak keluar.
 */
export class BackNavigator {
  private layers: Layer[] = [];
  private rootGuardActive = false;
  private pendingInternalBacks = 0;
  private reconcileScheduled = false;
  private nextToken = 0;

  constructor(
    private readonly history: BackHistoryAdapter,
    private readonly listen: (listener: PopStateListener) => () => void,
  ) {}

  /** Memasang penjaga riwayat di akar aplikasi. Aman dipanggil berulang kali. */
  startRootGuard(): void {
    if (this.rootGuardActive) return;
    this.rootGuardActive = true;
    this.listen(() => this.handlePopState());

    const token = tokenOf(this.history.state);
    if (token === ROOT_TOKEN) return;
    if (this.isOurToken(token)) {
      // Muat ulang saat sheet/layar lain terbuka: ganti entri lama dengan penjaga akar.
      this.replaceToken(ROOT_TOKEN);
    } else {
      // Butuh minimal satu entri di belakang agar gestur kembali memicu popstate, bukan menutup aplikasi.
      this.pushToken(ROOT_TOKEN);
    }
  }

  /** Mendaftarkan layer baru dan mengembalikan token untuk dilepas saat layer ditutup. */
  register(onBack: () => void, canGoBack: () => boolean = () => true): string {
    if (!this.rootGuardActive) this.startRootGuard();

    const token = `${TOKEN_PREFIX}layer:${++this.nextToken}`;
    const expectedBefore = this.expectedToken();
    const current = tokenOf(this.history.state);
    this.layers.push({ token, onBack, canGoBack });

    if (current === expectedBefore) {
      this.pushToken(token);
    } else if (this.isOurToken(current)) {
      // Layer sebelumnya ditutup dan layer baru dibuka pada render yang sama: ganti entrinya.
      this.replaceToken(token);
    } else {
      this.pushToken(token);
    }
    return token;
  }

  unregister(token: string): void {
    const index = this.layers.findIndex((layer) => layer.token === token);
    if (index === -1) return;
    this.layers.splice(index, 1);
    this.scheduleReconcile();
  }

  private expectedToken(): string {
    const top = this.layers[this.layers.length - 1];
    return top ? top.token : ROOT_TOKEN;
  }

  private isOurToken(token: string | null): token is string {
    return token !== null && token.startsWith(TOKEN_PREFIX);
  }

  private isActiveToken(token: string | null): boolean {
    if (token === ROOT_TOKEN) return this.rootGuardActive;
    return token !== null && this.layers.some((layer) => layer.token === token);
  }

  private withToken(token: string): Record<string, unknown> {
    const current = this.history.state;
    const base =
      typeof current === 'object' && current !== null && !Array.isArray(current)
        ? { ...(current as Record<string, unknown>) }
        : {};
    base[STATE_KEY] = { token };
    return base;
  }

  private pushToken(token: string): void {
    this.history.pushState(this.withToken(token), '');
  }

  private replaceToken(token: string): void {
    this.history.replaceState(this.withToken(token), '');
  }

  private handlePopState(): void {
    if (this.pendingInternalBacks > 0) {
      this.pendingInternalBacks -= 1;
      this.scheduleReconcile();
      return;
    }

    const current = tokenOf(this.history.state);
    const expected = this.expectedToken();
    if (current === expected) return;

    const top = this.layers[this.layers.length - 1];
    if (!top) {
      // Pengguna mundur di layar utama: pasang lagi penjaga agar aplikasi tidak tertutup.
      if (this.rootGuardActive) this.pushToken(ROOT_TOKEN);
      return;
    }

    if (!top.canGoBack()) {
      // Form sedang sibuk/menyimpan: tolak gestur kembali dan pulihkan entri layer teratas.
      this.pushToken(top.token);
      return;
    }

    top.onBack();
  }

  private scheduleReconcile(): void {
    if (this.reconcileScheduled) return;
    this.reconcileScheduled = true;
    queueMicrotask(() => {
      this.reconcileScheduled = false;
      this.reconcile();
    });
  }

  private reconcile(): void {
    if (!this.rootGuardActive) return;
    const current = tokenOf(this.history.state);
    const expected = this.expectedToken();
    if (current === expected) return;
    if (!this.isOurToken(current)) return;
    if (this.isActiveToken(current)) return;

    // Entri milik layer yang sudah ditutup lewat tombol/Escape: buang dari riwayat tanpa menutup layer lain.
    this.pendingInternalBacks += 1;
    this.history.back();
  }
}

let browserNavigator: BackNavigator | null = null;

function getBrowserNavigator(): BackNavigator {
  if (!browserNavigator) {
    browserNavigator = new BackNavigator(
      {
        get state() {
          return window.history.state;
        },
        pushState(data, unused) {
          window.history.pushState(data, unused);
        },
        replaceState(data, unused) {
          window.history.replaceState(data, unused);
        },
        back() {
          window.history.back();
        },
      },
      (listener) => {
        window.addEventListener('popstate', listener);
        return () => window.removeEventListener('popstate', listener);
      },
    );
  }
  return browserNavigator;
}

interface BackLayerOptions {
  /** Hanya daftarkan layer saat bernilai true (mis. form inline yang bisa dibuka-tutup). */
  active?: boolean;
  /** Bawaan true. Jika false, gestur kembali tidak menutup layer ini. */
  dismissible?: boolean;
}

/** Hook layer yang bisa ditutup oleh gestur kembali. */
export function useBackLayer(onBack: () => void, { active = true, dismissible = true }: BackLayerOptions = {}): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;

  useEffect(() => {
    if (!active) return;
    const navigator = getBrowserNavigator();
    const token = navigator.register(
      () => onBackRef.current(),
      () => dismissibleRef.current,
    );
    return () => navigator.unregister(token);
  }, [active]);
}

/** Menahan gestur kembali di layar utama supaya aplikasi tidak tertutup. */
export function usePreventAppExit(): void {
  useEffect(() => {
    getBrowserNavigator().startRootGuard();
  }, []);
}

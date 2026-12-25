import { describe, expect, it, vi } from 'vitest';
import { BackNavigator, type BackHistoryAdapter } from './backNavigation';

class FakeHistory implements BackHistoryAdapter {
  entries: unknown[] = [null];
  index = 0;
  private listeners = new Set<() => void>();

  get state(): unknown {
    return this.entries[this.index];
  }

  pushState(data: unknown): void {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(data);
    this.index = this.entries.length - 1;
  }

  replaceState(data: unknown): void {
    this.entries[this.index] = data;
  }

  back(): void {
    this.go(-1);
  }

  userBack(): void {
    this.go(-1);
  }

  listen(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private go(delta: number): void {
    const next = this.index + delta;
    if (next < 0 || next >= this.entries.length) return;
    this.index = next;
    for (const listener of [...this.listeners]) listener();
  }
}

function setup() {
  const history = new FakeHistory();
  const navigator = new BackNavigator(history, (listener) => history.listen(listener));
  navigator.startRootGuard();
  return { history, navigator };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('navigasi gestur kembali', () => {
  it('menutup sheet teratas lalu kembali ke layar sebelumnya, dan tidak keluar di layar utama', async () => {
    const { history, navigator } = setup();
    let screenToken = '';
    let sheetToken = '';
    const onScreenBack = vi.fn(() => navigator.unregister(screenToken));
    const onSheetBack = vi.fn(() => navigator.unregister(sheetToken));
    screenToken = navigator.register(onScreenBack);
    sheetToken = navigator.register(onSheetBack);

    history.userBack();
    expect(onSheetBack).toHaveBeenCalledTimes(1);
    expect(onScreenBack).not.toHaveBeenCalled();
    expect(history.index).toBe(2);
    await flushMicrotasks();
    expect(history.index).toBe(2);

    history.userBack();
    expect(onScreenBack).toHaveBeenCalledTimes(1);
    expect(history.index).toBe(1);
    await flushMicrotasks();
    expect(history.index).toBe(1);

    // Masih di layar utama: gestur kembali berikutnya tetap di aplikasi.
    history.userBack();
    expect(history.index).toBe(1);
    expect(onScreenBack).toHaveBeenCalledTimes(1);
    expect(onSheetBack).toHaveBeenCalledTimes(1);
  });

  it('tidak menutup form yang sedang sibuk, lalu bisa ditutup lagi setelah selesai', async () => {
    const { history, navigator } = setup();
    let dismissible = false;
    let token = '';
    const onBack = vi.fn(() => navigator.unregister(token));
    token = navigator.register(onBack, () => dismissible);

    history.userBack();
    expect(onBack).not.toHaveBeenCalled();
    expect(history.index).toBe(2);

    dismissible = true;
    history.userBack();
    expect(onBack).toHaveBeenCalledTimes(1);
    await flushMicrotasks();
    expect(history.index).toBe(1);
  });

  it('menutup sheet lewat tombol tidak ikut menutup layar di belakangnya', async () => {
    const { history, navigator } = setup();
    let screenToken = '';
    let sheetToken = '';
    const onScreenBack = vi.fn(() => navigator.unregister(screenToken));
    const onSheetBack = vi.fn(() => navigator.unregister(sheetToken));
    screenToken = navigator.register(onScreenBack);
    sheetToken = navigator.register(onSheetBack);

    navigator.unregister(sheetToken);
    await flushMicrotasks();
    expect(onSheetBack).not.toHaveBeenCalled();
    expect(onScreenBack).not.toHaveBeenCalled();
    expect(history.index).toBe(2);

    history.userBack();
    expect(onScreenBack).toHaveBeenCalledTimes(1);
    expect(onSheetBack).not.toHaveBeenCalled();
  });

  it('mengganti sheet pada render yang sama tidak menyisakan entri riwayat ganda', async () => {
    const { history, navigator } = setup();
    const onOldBack = vi.fn();
    const oldToken = navigator.register(onOldBack);

    navigator.unregister(oldToken);
    let newToken = '';
    const onNewBack = vi.fn(() => navigator.unregister(newToken));
    newToken = navigator.register(onNewBack);
    await flushMicrotasks();

    expect(history.entries.length).toBe(3);
    history.userBack();
    expect(onNewBack).toHaveBeenCalledTimes(1);
    expect(onOldBack).not.toHaveBeenCalled();
    expect(history.index).toBe(1);
  });

  it('melewati entri layer lama yang sempat tertutup di tengah tumpukan', async () => {
    const { history, navigator } = setup();
    const onOldBack = vi.fn();
    const oldToken = navigator.register(onOldBack);
    let topToken = '';
    const onTopBack = vi.fn(() => navigator.unregister(topToken));
    topToken = navigator.register(onTopBack);

    navigator.unregister(oldToken);
    await flushMicrotasks();
    expect(history.index).toBe(3);

    history.userBack();
    await flushMicrotasks();
    expect(onTopBack).toHaveBeenCalledTimes(1);
    expect(onOldBack).not.toHaveBeenCalled();
    expect(history.index).toBe(1);
  });

  it('memasang penjaga akar berulang kali tanpa menambah entri riwayat', () => {
    const { history, navigator } = setup();
    navigator.startRootGuard();
    navigator.startRootGuard();
    expect(history.entries.length).toBe(2);
    expect(history.index).toBe(1);
  });
});

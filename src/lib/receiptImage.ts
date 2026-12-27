import { CHANNEL_LABELS, formatRupiah, formatTanggal, PAYMENT_METHOD_LABELS } from './format';
import { resolveReceiptCategoryName, type ReceiptCategoryNames } from './receiptCategory';
import type { Order, Store } from '../types/models';

export type ReceiptDrawCommand =
  | { type: 'text'; text: string; align?: 'center' | 'left'; bold?: boolean; size?: 'sm' | 'md' | 'lg' }
  | { type: 'pair'; left: string; right: string; bold?: boolean; size?: 'sm' | 'md' | 'lg' }
  | { type: 'divider' }
  | { type: 'spacer'; height?: number };

/** Isi struk pembeli (tanpa HPP/komisi), disusun seperti kertas struk kasir. */
export function buildReceiptCommands(
  store: Pick<Store, 'name' | 'address' | 'phone'>,
  order: Order,
  categoryNames?: ReceiptCategoryNames,
): ReceiptDrawCommand[] {
  const commands: ReceiptDrawCommand[] = [
    { type: 'text', text: store.name.trim(), align: 'center', bold: true, size: 'lg' },
  ];
  if (store.address.trim() !== '') commands.push({ type: 'text', text: store.address.trim(), align: 'center', size: 'sm' });
  if (store.phone.trim() !== '') commands.push({ type: 'text', text: `WA: ${store.phone.trim()}`, align: 'center', size: 'sm' });
  if (order.status === 'voided') {
    commands.push({ type: 'text', text: 'PESANAN DIBATALKAN', align: 'center', bold: true, size: 'md' });
  }
  commands.push(
    { type: 'divider' },
    { type: 'pair', left: 'No. Pesanan', right: order.order_number, size: 'sm' },
    { type: 'pair', left: 'Tanggal', right: formatTanggal(order.created_at), size: 'sm' },
    { type: 'pair', left: 'Saluran', right: CHANNEL_LABELS[order.channel], size: 'sm' },
    { type: 'divider' },
  );

  for (const item of order.items) {
    // Nama menu diganti kategori (mis. "Dada Ori"); nama menu hanya dipakai bila kategori belum ada.
    const displayName = resolveReceiptCategoryName(item, categoryNames) || item.name;
    commands.push({
      type: 'pair',
      left: `${item.qty}x ${displayName}`,
      right: formatRupiah(item.subtotal_revenue),
      size: 'md',
    });
    if (item.note !== '') commands.push({ type: 'text', text: `   Catatan: ${item.note}`, size: 'sm' });
    commands.push({ type: 'text', text: `   ${item.qty} x ${formatRupiah(item.unit_price)}`, size: 'sm' });
  }
  if (order.extra_sauce === true) commands.push({ type: 'text', text: 'Tambahan: Saus Lebih', size: 'sm' });

  commands.push(
    { type: 'divider' },
    { type: 'pair', left: 'Total', right: formatRupiah(order.total_revenue), bold: true, size: 'lg' },
    { type: 'pair', left: 'Cara Bayar', right: PAYMENT_METHOD_LABELS[order.payment_method], size: 'sm' },
  );
  if (order.payment_method === 'cash') {
    commands.push(
      { type: 'pair', left: 'Tunai', right: formatRupiah(order.cash_received), size: 'sm' },
      { type: 'pair', left: 'Kembalian', right: formatRupiah(order.change_amount), size: 'sm' },
    );
  }
  commands.push({ type: 'divider' }, { type: 'text', text: 'Terima kasih sudah membeli!', align: 'center', size: 'sm' });
  return commands;
}

const WIDTH = 640;
const PADDING = 40;
const CONTENT_WIDTH = WIDTH - PADDING * 2;
const FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const FONT_SIZES = { sm: 20, md: 22, lg: 28 } as const;
const LINE_HEIGHT = { sm: 28, md: 32, lg: 38 } as const;

interface DrawLine {
  kind: 'line';
  text: string;
  x: number;
  y: number;
  bold: boolean;
  size: 'sm' | 'md' | 'lg';
  align: 'left' | 'right' | 'center';
}

interface DrawDashed {
  kind: 'dashed';
  y: number;
}

function fontOf(bold: boolean, size: 'sm' | 'md' | 'lg'): string {
  return `${bold ? 'bold ' : ''}${FONT_SIZES[size]}px ${FONT_FAMILY}`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (ctx.measureText(candidate).width <= maxWidth || current === '') {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current !== '') lines.push(current);

  // Kata yang lebih panjang dari kolom (mis. nomor panjang) dipecah per karakter.
  return lines.flatMap((line) => {
    if (ctx.measureText(line).width <= maxWidth) return [line];
    const parts: string[] = [];
    let chunk = '';
    for (const char of line) {
      if (chunk !== '' && ctx.measureText(chunk + char).width > maxWidth) {
        parts.push(chunk);
        chunk = char;
      } else {
        chunk += char;
      }
    }
    if (chunk !== '') parts.push(chunk);
    return parts;
  });
}

function layoutCommands(ctx: CanvasRenderingContext2D, commands: readonly ReceiptDrawCommand[]) {
  const draws: (DrawLine | DrawDashed)[] = [];
  let y = PADDING + 8;

  for (const command of commands) {
    if (command.type === 'spacer') {
      y += command.height ?? 12;
      continue;
    }
    if (command.type === 'divider') {
      y += 8;
      draws.push({ kind: 'dashed', y });
      y += 18;
      continue;
    }
    const size = command.size ?? 'md';
    const bold = command.bold ?? false;
    const lineHeight = LINE_HEIGHT[size];
    ctx.font = fontOf(bold, size);

    if (command.type === 'text') {
      const align = command.align ?? 'left';
      for (const line of wrapText(ctx, command.text, CONTENT_WIDTH)) {
        draws.push({ kind: 'line', text: line, x: align === 'center' ? WIDTH / 2 : PADDING, y, bold, size, align });
        y += lineHeight;
      }
      continue;
    }

    const rightWidth = ctx.measureText(command.right).width;
    const leftMax = Math.max(80, CONTENT_WIDTH - rightWidth - 16);
    const leftLines = wrapText(ctx, command.left, leftMax);
    const rightLines = wrapText(ctx, command.right, Math.min(CONTENT_WIDTH, rightWidth + 4));
    const totalLines = Math.max(leftLines.length, rightLines.length);
    for (let index = 0; index < totalLines; index += 1) {
      const left = leftLines[index] ?? '';
      const right = rightLines[index] ?? '';
      if (left !== '') draws.push({ kind: 'line', text: left, x: PADDING, y, bold, size, align: 'left' });
      if (right !== '') draws.push({ kind: 'line', text: right, x: WIDTH - PADDING, y, bold, size, align: 'right' });
      y += lineHeight;
    }
  }

  return { draws, height: y + PADDING };
}

/** Render struk menjadi PNG (2x resolusi) yang bisa dibagikan ke WhatsApp lewat share sheet. */
export function renderReceiptBlob(
  store: Pick<Store, 'name' | 'address' | 'phone'>,
  order: Order,
  categoryNames?: ReceiptCategoryNames,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('Gambar struk hanya bisa dibuat di browser.'));
      return;
    }
    const scale = 2;
    const measureCanvas = document.createElement('canvas');
    const measureCtx = measureCanvas.getContext('2d');
    if (!measureCtx) {
      reject(new Error('Canvas tidak tersedia.'));
      return;
    }
    const { draws, height } = layoutCommands(measureCtx, buildReceiptCommands(store, order, categoryNames));
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH * scale;
    canvas.height = Math.ceil(height) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas tidak tersedia.'));
      return;
    }
    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, WIDTH, height);
    ctx.fillStyle = '#1c1917';
    ctx.textBaseline = 'top';

    for (const item of draws) {
      if (item.kind === 'dashed') {
        ctx.save();
        ctx.setLineDash([8, 8]);
        ctx.strokeStyle = '#a8a29e';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(PADDING, item.y);
        ctx.lineTo(WIDTH - PADDING, item.y);
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.font = fontOf(item.bold, item.size);
        ctx.textAlign = item.align;
        ctx.fillText(item.text, item.x, item.y);
      }
    }

    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Gagal membuat gambar struk.'));
    }, 'image/png');
  });
}

export function canShareReceiptFile(file: File): boolean {
  return typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] });
}

export function downloadReceiptFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Membuka share sheet HP (pilih WhatsApp) dengan file gambar struk; fallback mengunduh gambar. */
export async function shareReceiptFile(file: File, orderNumber: string): Promise<'shared' | 'cancelled' | 'downloaded'> {
  if (canShareReceiptFile(file)) {
    try {
      await navigator.share({ files: [file], title: `Struk ${orderNumber}`, text: '' });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    }
  }
  downloadReceiptFile(file);
  return 'downloaded';
}

import type { ChangeEvent } from 'react';

interface CurrencyInputProps {
  value: number;
  onChange: (value: number) => void;
  id?: string;
  placeholder?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

const MAX_DIGITS = 12;
const digitFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

/**
 * Input Rupiah ramah HP: keyboard angka, tampil "15.000" dengan awalan Rp.
 * Nilai 0 tampil kosong supaya tidak muncul "015000" saat diketik.
 */
export function CurrencyInput({
  value,
  onChange,
  id,
  placeholder = '0',
  ariaLabel,
  autoFocus,
  disabled,
}: CurrencyInputProps) {
  const display = value > 0 ? digitFormatter.format(value) : '';

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const digits = event.target.value.replace(/\D/g, '').slice(0, MAX_DIGITS);
    onChange(digits === '' ? 0 : Number(digits));
  }

  return (
    <div
      className={`flex min-h-12 items-center gap-2 rounded-xl border border-stone-300 bg-white px-4 focus-within:border-orange-600 focus-within:ring-2 focus-within:ring-orange-200 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <span className="font-bold text-stone-500">Rp</span>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={display}
        onChange={handleChange}
        className="w-full min-w-0 bg-transparent py-2 text-lg font-bold tabular-nums text-stone-900 outline-none placeholder:font-normal placeholder:text-stone-400"
      />
    </div>
  );
}

import { useState, type ComponentPropsWithoutRef } from 'react';

interface PasswordInputProps extends Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'id'> {
  id: string;
  fieldName: string;
}

/** Hanya menampilkan nilai yang sedang diketik, bukan PIN atau sandi yang tersimpan. */
export function PasswordInput({ id, fieldName, className, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const action = visible ? 'Sembunyikan' : 'Tampilkan';
  return (
    <div className="mt-1 flex items-center gap-2">
      <input {...props} id={id} type={visible ? 'text' : 'password'} className={`min-w-0 flex-1 ${className ?? ''}`} />
      <button
        type="button"
        aria-controls={id}
        aria-label={`${action} ${fieldName}`}
        disabled={props.disabled}
        onClick={() => setVisible((wasVisible) => !wasVisible)}
        className="min-h-12 shrink-0 rounded-xl bg-stone-100 px-3 text-sm font-semibold text-stone-800 hover:bg-stone-200"
      >
        {action}
      </button>
    </div>
  );
}

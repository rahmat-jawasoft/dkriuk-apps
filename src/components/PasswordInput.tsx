import { Eye, EyeOff } from 'lucide-react';
import { useState, type ComponentPropsWithoutRef } from 'react';

interface PasswordInputProps extends Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'id'> {
  id: string;
  fieldName: string;
}

/** Hanya menampilkan nilai yang sedang diketik, bukan PIN atau sandi yang tersimpan. */
export function PasswordInput({ id, fieldName, className, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const label = `${visible ? 'Sembunyikan' : 'Tampilkan'} ${fieldName}`;
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="relative mt-1">
      <input {...props} id={id} type={visible ? 'text' : 'password'} className={`block w-full pr-14 ${className ?? ''}`} />
      <button
        type="button"
        aria-controls={id}
        aria-label={label}
        title={label}
        disabled={props.disabled}
        onClick={() => setVisible((wasVisible) => !wasVisible)}
        className="absolute top-1/2 right-1 grid size-11 -translate-y-1/2 place-items-center rounded-lg text-muted transition-[color,transform] duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand active:scale-95 disabled:opacity-50"
      >
        <Icon size={20} aria-hidden="true" />
      </button>
    </div>
  );
}

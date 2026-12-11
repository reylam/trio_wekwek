import { useEffect, useRef, useState } from 'react';
import { parseJumpPageInput } from '@/lib/reportHelpers';
import { cn } from '@/lib/utils';

interface PaginationEllipsisInputProps {
  totalPages: number;
  onJump: (page: number) => void;
  compact?: boolean;
}

export function PaginationEllipsisInput({
  totalPages,
  onJump,
  compact = false,
}: PaginationEllipsisInputProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const skipBlurRef = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
    }
  }, [editing]);

  const close = () => {
    setEditing(false);
    setValue('');
  };

  const commit = () => {
    const target = parseJumpPageInput(value, totalPages);
    close();
    if (target !== null) {
      onJump(target);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          skipBlurRef.current = false;
          setValue('');
          setEditing(true);
        }}
        title={`Klik untuk ketik nomor halaman (1–${totalPages})`}
        aria-label={`Lompat ke halaman antara 1 sampai ${totalPages}`}
        className={cn(
          'flex items-center justify-center rounded-full text-xs font-semibold transition',
          compact
            ? 'h-7 min-w-[1.75rem] px-1.5 text-primary/70 hover:bg-white/60 hover:text-primary'
            : 'h-8 min-w-[2rem] px-1.5 text-primary/60 hover:bg-[#EEF4FD] hover:text-primary',
        )}
      >
        ...
      </button>
    );
  }

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={value}
      onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          skipBlurRef.current = true;
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          skipBlurRef.current = true;
          close();
        }
      }}
      onBlur={() => {
        if (skipBlurRef.current) {
          skipBlurRef.current = false;
          return;
        }
        commit();
      }}
      placeholder="Hal"
      aria-label={`Masukkan nomor halaman (1 sampai ${totalPages})`}
      className={cn(
        'rounded-full border border-primary bg-white text-center text-xs font-bold text-primary outline-none ring-2 ring-primary/20',
        compact ? 'h-7 w-11 px-1' : 'h-8 w-12 px-1.5',
      )}
    />
  );
}

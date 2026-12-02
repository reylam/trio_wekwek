import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StyledSelectOption {
  value: string;
  label: string;
}

interface StyledSelectProps {
  options: StyledSelectOption[];
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  icon?: ReactNode;
  className?: string;
}

interface PanelPos {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

/**
 * Dropdown pengganti <select> bawaan browser, gaya mengikuti CitySearchCombobox.
 * Panel dirender lewat portal (fixed) agar tidak terpotong container overflow-hidden.
 */
export default function StyledSelect({
  options,
  value,
  onChange,
  ariaLabel,
  icon,
  className,
}: StyledSelectProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pos, setPos] = useState<PanelPos | null>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node | null;
      if (
        t &&
        !containerRef.current?.contains(t) &&
        !panelRef.current?.contains(t)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const update = () => {
      const el = containerRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 20;
      const above = r.top - 20;
      if (below >= 180 || below >= above) {
        setPos({
          top: r.bottom + 8,
          left: r.left,
          width: r.width,
          maxHeight: Math.min(288, below),
        });
      } else {
        setPos({
          bottom: window.innerHeight - r.top + 8,
          left: r.left,
          width: r.width,
          maxHeight: Math.min(288, above),
        });
      }
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [isOpen]);

  const pick = (next: string) => {
    onChange(next);
    setIsOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(Math.max(0, options.findIndex((o) => o.value === value)));
        return;
      }
      setActiveIndex((prev) =>
        e.key === 'ArrowDown'
          ? (prev + 1) % options.length
          : prev <= 0
            ? options.length - 1
            : prev - 1,
      );
    } else if (e.key === 'Enter' && isOpen && activeIndex >= 0) {
      e.preventDefault();
      pick(options[activeIndex]!.value);
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-controls={listboxId}
        onClick={() => {
          setIsOpen((v) => !v);
          setActiveIndex(-1);
        }}
        onKeyDown={onKeyDown}
        className={cn(
          'flex w-full items-center gap-2 rounded-xl bg-white px-3 py-2 text-left text-xs shadow-sm ring-1 transition',
          isOpen ? 'ring-2 ring-primary/40' : 'ring-slate-200 hover:ring-primary/40',
        )}
      >
        {icon && <span className="shrink-0 text-slate-400">{icon}</span>}
        <span
          className={cn(
            'min-w-0 flex-1 truncate font-medium',
            value === options[0]?.value ? 'text-slate-500' : 'font-semibold text-primary',
          )}
        >
          {selected?.label}
        </span>
        <ChevronDown
          className={cn(
            'h-4 w-4 shrink-0 text-slate-500 transition-transform duration-200',
            isOpen && 'rotate-180 text-primary',
          )}
          aria-hidden="true"
        />
      </button>

      {isOpen &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              width: pos.width,
              maxHeight: pos.maxHeight,
            }}
            className="animate-patra-pop patra-blue-scroll z-[500] overflow-y-auto rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-[0_18px_42px_-12px_rgba(4,30,84,0.35)]"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(opt.value)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition',
                    isSelected
                      ? 'bg-[#EEF4FD] font-bold text-primary'
                      : activeIndex === idx
                        ? 'bg-slate-100 font-semibold text-slate-800'
                        : 'font-medium text-slate-700 hover:bg-slate-50',
                  )}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Check, ChevronDown, Globe2, Loader2, MapPin, Search, X } from 'lucide-react';
import { partitionCitySuggestions } from '@/lib/publicHelpers';
import { cn } from '@/lib/utils';
import type { PublicCityItem } from '@/types';

interface CitySearchComboboxProps {
  cities: PublicCityItem[];
  value: string;
  onChange: (nextCity: string) => void;
  isLoading?: boolean;
  placeholder?: string;
  allLabel?: string;
  className?: string;
}

function formatCityLabel(city: PublicCityItem): string {
  return `${city.city}, ${city.province}`;
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;

  const lowerText = text.toLowerCase();
  const lowerQuery = q.toLowerCase();
  const idx = lowerText.indexOf(lowerQuery);
  if (idx === -1) return text;

  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-blue-100 px-0.5 font-extrabold text-primary">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export default function CitySearchCombobox({
  cities,
  value,
  onChange,
  isLoading = false,
  placeholder = 'Pilih atau ketik Provinsi & Kabupaten/Kota...',
  allLabel = 'Semua Provinsi & Kabupaten/Kota',
  className,
}: CitySearchComboboxProps) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedCityObj = useMemo(
    () => cities.find((c) => c.city === value) ?? null,
    [cities, value],
  );

  const selectedDisplayText = selectedCityObj
    ? formatCityLabel(selectedCityObj)
    : value !== 'all'
      ? value
      : '';

  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState(selectedDisplayText);
  const [isSearching, setIsSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  // Sinkronkan teks input ketika nilai terpilih berubah dari luar atau saat dropdown ditutup
  useEffect(() => {
    if (!isOpen) {
      setInputValue(selectedDisplayText);
      setIsSearching(false);
      setActiveIndex(-1);
    }
  }, [selectedDisplayText, isOpen]);

  // Tutup dropdown saat klik di luar komponen
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (containerRef.current && target && !containerRef.current.contains(target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [isOpen]);

  const effectiveQuery = isSearching ? inputValue : '';
  const { hasQuery, suggestions, others } = useMemo(
    () => partitionCitySuggestions(cities, effectiveQuery),
    [cities, effectiveQuery],
  );

  // Urutan datar opsi untuk navigasi keyboard (ArrowDown / ArrowUp / Enter)
  const navigableOptions = useMemo(() => {
    const items: Array<{ value: string; label: string }> = [
      { value: 'all', label: allLabel },
    ];
    for (const c of suggestions) {
      items.push({ value: c.city, label: formatCityLabel(c) });
    }
    for (const c of others) {
      items.push({ value: c.city, label: formatCityLabel(c) });
    }
    return items;
  }, [allLabel, suggestions, others]);

  const selectValue = (nextValue: string) => {
    onChange(nextValue);
    setIsSearching(false);
    setIsOpen(false);
    setActiveIndex(-1);
    if (nextValue === 'all') {
      setInputValue('');
    } else {
      const found = cities.find((c) => c.city === nextValue);
      setInputValue(found ? formatCityLabel(found) : nextValue);
    }
  };

  const handleOpenAndFocus = () => {
    setIsOpen(true);
    setIsSearching(false);
    setActiveIndex(-1);
  };

  const handleToggleButton = () => {
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    setIsOpen(true);
    setIsSearching(false);
    setActiveIndex(-1);
    inputRef.current?.focus();
  };

  const handleClear = () => {
    setInputValue('');
    setIsSearching(false);
    setActiveIndex(-1);
    if (value !== 'all') {
      onChange('all');
    }
    setIsOpen(true);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(0);
        return;
      }
      setActiveIndex((prev) =>
        navigableOptions.length === 0 ? -1 : (prev + 1) % navigableOptions.length,
      );
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(Math.max(0, navigableOptions.length - 1));
        return;
      }
      setActiveIndex((prev) =>
        navigableOptions.length === 0
          ? -1
          : prev <= 0
            ? navigableOptions.length - 1
            : prev - 1,
      );
      return;
    }

    if (event.key === 'Enter') {
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      event.preventDefault();
      if (activeIndex >= 0 && navigableOptions[activeIndex]) {
        selectValue(navigableOptions[activeIndex].value);
      } else if (hasQuery && suggestions.length > 0) {
        selectValue(suggestions[0]!.city);
      } else if (!inputValue.trim()) {
        selectValue('all');
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setIsOpen(false);
      inputRef.current?.blur();
    }
  };

  const showClearButton = Boolean(inputValue.trim() || value !== 'all');

  // Hitung indeks datar tiap item agar sinkron dengan activeIndex keyboard
  const suggestionStartIdx = 1;
  const othersStartIdx = 1 + suggestions.length;

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <label htmlFor={inputId} className="sr-only">
        Pilih atau cari Provinsi dan Kabupaten atau Kota
      </label>

      <div
        className={cn(
          'flex items-center rounded-xl bg-white shadow-lg ring-1 transition',
          isOpen
            ? 'ring-2 ring-white shadow-[0_14px_34px_-10px_rgba(0,25,80,0.45)]'
            : 'ring-white/40 hover:ring-white/80',
        )}
      >
        <span className="pointer-events-none flex items-center pl-3 text-slate-400">
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
          ) : (
            <Search className="h-4 w-4" aria-hidden="true" />
          )}
        </span>

        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          autoComplete="off"
          value={inputValue}
          placeholder={placeholder}
          onFocus={(e) => {
            handleOpenAndFocus();
            if (e.currentTarget.value) {
              e.currentTarget.select();
            }
          }}
          onClick={() => {
            if (!isOpen) handleOpenAndFocus();
          }}
          onChange={(e) => {
            const nextText = e.target.value;
            setInputValue(nextText);
            setIsSearching(true);
            setIsOpen(true);
            setActiveIndex(nextText.trim() ? 1 : 0);
          }}
          onKeyDown={handleKeyDown}
          className="w-full min-w-0 bg-transparent py-2.5 pl-2 pr-1 text-xs font-medium text-slate-700 placeholder:text-slate-400 outline-none sm:py-3 sm:text-[13px]"
        />

        {showClearButton && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Hapus pilihan atau pencarian wilayah"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={handleToggleButton}
          aria-label={isOpen ? 'Tutup daftar wilayah' : 'Buka daftar wilayah'}
          tabIndex={-1}
          className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-primary"
        >
          <ChevronDown
            className={cn(
              'h-4 w-4 transition-transform duration-200',
              isOpen && 'rotate-180 text-primary',
            )}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Dropdown Panel: Selalu membuka ke bawah (top-full) tanpa pernah terbalik ke atas */}
      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Daftar Provinsi dan Kabupaten atau Kota"
          className="patra-blue-scroll absolute left-0 top-full z-50 mt-2 max-h-72 w-full min-w-[265px] overflow-y-auto rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-[0_18px_42px_-12px_rgba(4,30,84,0.35)] sm:min-w-full"
        >
          {/* Opsi Semua Kota */}
          <button
            type="button"
            role="option"
            aria-selected={value === 'all'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => selectValue('all')}
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition',
              value === 'all'
                ? 'bg-[#EEF4FD] font-bold text-primary'
                : activeIndex === 0
                  ? 'bg-slate-100 font-semibold text-slate-800'
                  : 'font-medium text-slate-700 hover:bg-slate-50',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Globe2 className="h-3.5 w-3.5 shrink-0 text-primary/80" />
              <span className="truncate">{allLabel}</span>
            </span>
            {value === 'all' && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
          </button>

          {/* Bagian Saran Pencarian saat pengguna mengetik */}
          {hasQuery && (
            <div className="mt-1 border-t border-slate-100 pt-1.5">
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-primary/75">
                Saran Pencarian ({suggestions.length})
              </p>

              {suggestions.length === 0 ? (
                <p className="px-2.5 py-2 text-[11.5px] text-slate-500">
                  Tidak ada wilayah yang cocok dengan &ldquo;{effectiveQuery.trim()}&rdquo;.
                  Pilih dari daftar di bawah:
                </p>
              ) : (
                suggestions.map((city, idx) => {
                  const flatIdx = suggestionStartIdx + idx;
                  const isSelected = value === city.city;
                  return (
                    <button
                      key={`sugg-${city.id}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => selectValue(city.city)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition',
                        isSelected
                          ? 'bg-[#EEF4FD] text-primary'
                          : activeIndex === flatIdx
                            ? 'bg-blue-50/90 text-slate-900'
                            : 'text-slate-700 hover:bg-[#F4F8FF]',
                      )}
                    >
                      <span className="flex min-w-0 items-start gap-2">
                        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-bold leading-tight">
                            {highlightMatch(city.city, effectiveQuery)}
                          </span>
                          <span className="block truncate text-[10.5px] text-slate-500">
                            {highlightMatch(city.province, effectiveQuery)}
                          </span>
                        </span>
                      </span>
                      {isSelected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* Daftar Lengkap / Sisa Wilayah agar list kota selalu tersedia */}
          {others.length > 0 && (
            <div className="mt-1 border-t border-slate-100 pt-1.5">
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {hasQuery
                  ? `Wilayah Lainnya (${others.length})`
                  : `Daftar Wilayah (${others.length})`}
              </p>

              {others.map((city, idx) => {
                const flatIdx = othersStartIdx + idx;
                const isSelected = value === city.city;
                return (
                  <button
                    key={city.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => selectValue(city.city)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition',
                      isSelected
                        ? 'bg-[#EEF4FD] text-primary'
                        : activeIndex === flatIdx
                          ? 'bg-slate-100 text-slate-900'
                          : 'text-slate-700 hover:bg-slate-50',
                    )}
                  >
                    <span className="flex min-w-0 items-start gap-2">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold leading-tight">
                          {city.city}
                        </span>
                        <span className="block truncate text-[10.5px] text-slate-500">
                          {city.province}
                        </span>
                      </span>
                    </span>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {!isLoading && cities.length === 0 && (
            <p className="px-3 py-3 text-center text-xs text-slate-500">
              Daftar wilayah belum tersedia.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

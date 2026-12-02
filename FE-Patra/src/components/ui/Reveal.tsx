import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface RevealProps {
  children: ReactNode;
  /** up: naik dari bawah; left/right: geser dari samping (hanya di layar md ke atas) */
  from?: 'up' | 'left' | 'right';
  /** Jeda dalam ms agar elemen bersaudara muncul bergantian */
  delay?: number;
  className?: string;
}

/**
 * Animasi masuk saat elemen terlihat di layar (sekali saja).
 * Hanya memakai opacity + transform lewat IntersectionObserver, ringan untuk perangkat low-end.
 */
export default function Reveal({ children, from = 'up', delay = 0, className }: RevealProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [isIn, setIsIn] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setIsIn(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsIn(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -6% 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-in={isIn ? 'true' : 'false'}
      style={{ '--reveal-delay': `${delay}ms` } as CSSProperties}
      className={cn('patra-reveal', `patra-reveal-${from}`, className)}
    >
      {children}
    </div>
  );
}

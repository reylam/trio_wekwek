import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, LogIn, Menu, X } from 'lucide-react';
import { PatraMark, PatraWordmark } from '@/components/ui/PatraLogo';
import { useWalkthrough } from '@/components/walkthrough/WalkthroughContext';
import WalkthroughTriggerButton from '@/components/walkthrough/WalkthroughTriggerButton';
import { useAuth } from '@/context/AuthContext';
import { cn } from '@/lib/utils';

const PUBLIC_NAV_ITEMS = [
  { to: '/', label: 'Beranda', end: true, kind: 'route' as const },
  { to: '/zona-hijau', label: 'Peta Transparansi', end: false, kind: 'route' as const },
  { to: '/panduan-pkl', label: 'Panduan PKL', end: false, kind: 'route' as const },
  { to: '/#alur-penataan', label: 'Timeline', end: false, kind: 'hash' as const },
];

export default function PublicLayout() {
  const { user } = useAuth();
  const { isOpen: isTourOpen } = useWalkthrough();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isHomePage = location.pathname === '/';
  const isMapPage = location.pathname === '/zona-hijau';

  // Tutup menu mobile dan atur posisi gulir saat pindah halaman publik
  useEffect(() => {
    setMobileOpen(false);
    if (isTourOpen) return;

    if (location.pathname === '/' && location.hash === '#alur-penataan') {
      const target = document.getElementById('alur-penataan');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }

    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname, location.hash, isTourOpen]);

  const handleTimelineClick = () => {
    setMobileOpen(false);
    if (location.pathname === '/') {
      const target = document.getElementById('alur-penataan');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    navigate('/#alur-penataan');
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      {/* Sticky Civic Navigation Bar (Sesuai Mockup Public Beranda Desktop & Mobile) */}
      <header className="sticky top-0 z-40 border-b border-slate-100 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-10">
          {/* Kiri: Hamburger Mobile + Logo PATRA */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-tour="public-nav"
              onClick={() => setMobileOpen((prev) => !prev)}
              className="-ml-1.5 flex h-9 w-9 items-center justify-center rounded-lg text-slate-900 transition hover:bg-slate-100 md:hidden"
              aria-label={mobileOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>

            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <PatraMark className="h-7 w-7 sm:h-8 sm:w-8" />
              <span className="text-lg font-extrabold tracking-tight text-primary sm:text-xl">
                Patra
              </span>
            </Link>
          </div>

          {/* Kanan: Navigasi Desktop + CTA Portal Petugas */}
          <div className="flex items-center gap-6 lg:gap-8">
            <nav
              data-tour="public-nav"
              aria-label="Navigasi Portal Publik"
              className="hidden h-16 items-stretch gap-6 md:flex lg:gap-8"
            >
              {PUBLIC_NAV_ITEMS.map((item) => {
                if (item.kind === 'hash') {
                  const isTimelineActive =
                    location.pathname === '/' && location.hash === '#alur-penataan';
                  return (
                    <button
                      key={item.to}
                      type="button"
                      onClick={handleTimelineClick}
                      className={cn(
                        'relative inline-flex items-center px-1 text-[13px] font-semibold transition-colors',
                        isTimelineActive
                          ? 'text-primary'
                          : 'text-slate-400 hover:text-primary',
                      )}
                    >
                      <span>{item.label}</span>
                      {isTimelineActive && (
                        <span
                          className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-primary"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                }

                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => {
                      const active =
                        isActive &&
                        !(
                          item.to === '/' &&
                          location.pathname === '/' &&
                          location.hash === '#alur-penataan'
                        );
                      return cn(
                        'relative inline-flex items-center px-1 text-[13px] font-semibold transition-colors',
                        active
                          ? 'text-primary'
                          : 'text-slate-400 hover:text-primary',
                      );
                    }}
                  >
                    {({ isActive }) => {
                      const active =
                        isActive &&
                        !(
                          item.to === '/' &&
                          location.pathname === '/' &&
                          location.hash === '#alur-penataan'
                        );
                      return (
                        <>
                          <span>{item.label}</span>
                          {active && (
                            <span
                              className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-primary"
                              aria-hidden="true"
                            />
                          )}
                        </>
                      );
                    }}
                  </NavLink>
                );
              })}
            </nav>

            <div data-tour="public-demo-panel" className="shrink-0">
              {user ? (
                <Link
                  to={
                    user.role === 'SATPOL_PP'
                      ? '/satpol/cctv'
                      : '/dinas/dashboard'
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#002870] px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-primary"
                >
                  <span className="max-w-[120px] truncate sm:max-w-none">
                    Portal {user.region.city}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </Link>
              ) : (
                <Link
                  to="/login"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#002870] px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-primary sm:px-4"
                >
                  <LogIn className="h-3.5 w-3.5 shrink-0 md:hidden" />
                  <span className="md:hidden">Portal Petugas</span>
                  <span className="hidden md:inline">Masuk Portal Petugas</span>
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileOpen && (
          <nav
            aria-label="Navigasi Mobile Portal Publik"
            className="border-t border-slate-100 bg-white px-4 py-3 shadow-md md:hidden"
          >
            <div className="flex flex-col gap-1">
              {PUBLIC_NAV_ITEMS.map((item) =>
                item.kind === 'hash' ? (
                  <button
                    key={item.to}
                    type="button"
                    onClick={handleTimelineClick}
                    className={cn(
                      'rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition-colors',
                      location.pathname === '/' &&
                        location.hash === '#alur-penataan'
                        ? 'bg-[#EEF4FD] text-primary'
                        : 'text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    {item.label}
                  </button>
                ) : (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      cn(
                        'rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors',
                        isActive
                          ? 'bg-[#EEF4FD] text-primary'
                          : 'text-slate-600 hover:bg-slate-50',
                      )
                    }
                  >
                    {item.label}
                  </NavLink>
                ),
              )}

              <NavLink
                to="/tentang"
                className={({ isActive }) =>
                  cn(
                    'rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors',
                    isActive
                      ? 'bg-[#EEF4FD] text-primary'
                      : 'text-slate-600 hover:bg-slate-50',
                  )
                }
              >
                Tentang &amp; Privasi
              </NavLink>

              <div className="mt-2 border-t border-slate-100 pt-2.5">
                <WalkthroughTriggerButton
                  tourId="public"
                  label="Panduan Tur Interaktif"
                  className="w-full justify-center rounded-lg border-slate-200 shadow-none"
                />
              </div>
            </div>
          </nav>
        )}
      </header>

      {/* Active Public Page */}
      <div className="flex-1">
        <Outlet />
      </div>

      {/* Shared Footer */}
      {isMapPage ? (
        <footer className="border-t border-white/15 bg-gradient-to-r from-[#001A4D] via-[#002870] to-[#043FA5] px-4 py-4 text-center text-xs font-medium text-blue-50/95 sm:text-sm">
          © 2026 PATRA | Pantauan Transparan Ruang Publik. Tata Kelola Terbuka &amp; Berkeadilan Sosial.
        </footer>
      ) : (
        <footer
          className={cn(
            'border-t border-[#1D56B8]/40 bg-gradient-to-br from-[#001A4D] via-[#002870] to-[#043FA5] text-white',
            !isHomePage && 'mt-12',
          )}
        >
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-8 sm:flex-row sm:items-center sm:px-6 sm:py-10 lg:px-10">
            <div className="max-w-md space-y-2.5">
              <PatraWordmark variant="white" />
              <p className="text-xs leading-relaxed text-blue-100/85 sm:text-sm">
                Menjembatani ketertiban ruang publik dan pemberdayaan ekonomi
                mikro secara transparan, terukur, dan menghormati privasi warga.
              </p>
            </div>

            <nav
              aria-label="Navigasi Footer Portal Publik"
              className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs font-semibold text-blue-100 sm:text-sm"
            >
              <Link to="/" className="transition hover:text-white">
                Beranda
              </Link>
              <Link to="/zona-hijau" className="transition hover:text-white">
                Peta Transparansi
              </Link>
              <Link to="/panduan-pkl" className="transition hover:text-white">
                Panduan PKL
              </Link>
              <Link to="/tentang" className="transition hover:text-white">
                Tentang &amp; Privasi
              </Link>
            </nav>
          </div>

          <div className="border-t border-white/15 bg-[#00143D]/55 px-4 py-4 text-center text-xs font-medium text-blue-100/90 sm:text-[13px]">
            © 2026 PATRA | Pantauan Transparan Ruang Publik. Tata Kelola Terbuka &amp; Berkeadilan Sosial.
          </div>
        </footer>
      )}
    </div>
  );
}

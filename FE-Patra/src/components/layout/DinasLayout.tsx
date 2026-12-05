import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Bell,
  ClipboardCheck,
  HelpCircle,
  LogOut,
  MapPin,
  Menu,
  UserCircle2,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { getUserScopeKey } from '@/lib/capacityHelpers';
import { resolveRoleLoginPath } from '@/lib/authRouting';
import { dinasReportApi } from '@/services/dinasApi';
import { PatraWordmark } from '@/components/ui/PatraLogo';
import WalkthroughTriggerButton from '@/components/walkthrough/WalkthroughTriggerButton';
import { useWalkthrough } from '@/components/walkthrough/WalkthroughContext';
import { REPORT_STATUS_META } from '@/lib/formatters';
import { formatWibHeaderClock } from '@/lib/dinasUiHelpers';
import { cn } from '@/lib/utils';

// LOCKED DECISION: Portal Dinas UMKM hanya memiliki 3 Menu Inti
const DINAS_NAV_ITEMS = [
  { to: '/dinas/dashboard', label: 'Dasbor Analitik', icon: BarChart3 },
  { to: '/dinas/validasi', label: 'Validasi Laporan', icon: ClipboardCheck },
  { to: '/dinas/lokasi-binaan', label: 'Data Lokasi Binaan', icon: MapPin },
];

function usePendingValidationQuery() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['dinas', 'reports', 'pending-bell', getUserScopeKey(user)],
    queryFn: () =>
      dinasReportApi.list({
        statuses: ['PENDING_VALIDATION'],
        pageSize: 5,
      }),
    enabled: Boolean(user && user.role === 'DINAS_UMKM'),
    staleTime: 30_000,
  });
}

function useWibClock(): string {
  const [clockText, setClockText] = useState(() => formatWibHeaderClock());
  useEffect(() => {
    const id = window.setInterval(() => setClockText(formatWibHeaderClock()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return clockText;
}

function DinasNotificationBell({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [bellOpen, setBellOpen] = useState(false);
  const pendingQuery = usePendingValidationQuery();

  const pendingReports = pendingQuery.data?.reports ?? [];
  const pendingCount = pendingQuery.data?.pagination.totalItems ?? pendingReports.length;

  return (
    <div className="relative">
      <button
        type="button"
        data-tour="dinas-header-bell"
        onClick={() => setBellOpen((prev) => !prev)}
        className={cn(
          'relative flex items-center justify-center rounded-full text-primary transition hover:bg-accent/25',
          compact ? 'h-8 w-8' : 'h-10 w-10',
        )}
        aria-label="Notifikasi laporan menunggu validasi"
      >
        <Bell className={compact ? 'h-5 w-5' : 'h-6 w-6'} />
        {pendingCount > 0 && (
          <span className="absolute right-1 top-1 flex h-2.5 w-2.5 sm:right-1.5 sm:top-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
          </span>
        )}
      </button>

      {bellOpen && (
        <div className="absolute right-0 top-11 z-50 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-accent/60 bg-white p-4 shadow-xl sm:top-12">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <div>
              <p className="text-sm font-bold text-primary">Menunggu Validasi</p>
              <p className="text-[11px] text-slate-500">
                {pendingCount} laporan di {user?.region.city}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBellOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              aria-label="Tutup panel notifikasi"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2.5 max-h-64 space-y-2 overflow-y-auto">
            {pendingReports.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                Tidak ada laporan menunggu validasi saat ini.
              </p>
            ) : (
              pendingReports.map((rep) => {
                const meta = REPORT_STATUS_META[rep.status];
                return (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => {
                      setBellOpen(false);
                      navigate(`/dinas/validasi/${rep.id}`);
                    }}
                    className="w-full rounded-xl border border-slate-100 bg-canvas/70 p-2.5 text-left transition hover:border-accent hover:bg-accent/15"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-primary">
                        {rep.reportCode}
                      </span>
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                          meta.badgeClass,
                        )}
                      >
                        {meta.shortLabel}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-1 text-xs font-medium text-slate-700">
                      {rep.address}
                    </p>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setBellOpen(false);
              navigate('/dinas/validasi');
            }}
            className="mt-3 w-full rounded-xl bg-primary/10 py-2 text-xs font-semibold text-primary transition hover:bg-primary hover:text-white"
          >
            Buka Validasi Laporan
          </button>
        </div>
      )}
    </div>
  );
}

function DinasProfileButton({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate('/dinas/profile')}
      className={cn(
        'flex items-center justify-center rounded-full text-primary transition hover:bg-accent/25',
        compact ? 'h-9 w-9' : 'h-12 w-12',
      )}
      title={user?.fullName ?? 'Profil Dinas UMKM'}
      aria-label="Profil akun dinas"
    >
      <UserCircle2 className={compact ? 'h-8 w-8' : 'h-11 w-11'} strokeWidth={1.6} />
    </button>
  );
}

export function DinasTopHeader({
  title,
  subtitle,
  leftSlot,
}: {
  title?: string;
  subtitle?: string;
  leftSlot?: ReactNode;
}) {
  const { user } = useAuth();
  const clockText = useWibClock();

  return (
    <header
      className={cn(
        'items-start justify-between gap-3 pb-5 sm:gap-4 lg:flex lg:pb-7',
        leftSlot ? 'flex' : 'hidden',
      )}
    >
      <div className="min-w-0 flex-1">
        {leftSlot ? (
          leftSlot
        ) : (
          <>
            <h1 className="break-words text-2xl font-extrabold leading-snug tracking-tight text-primary lg:text-[28px]">
              {title ?? user?.region.umkmAgencyName ?? 'Portal Dinas UMKM'}
            </h1>
            <p className="mt-1 text-sm font-medium text-primary/85">{subtitle ?? clockText}</p>
          </>
        )}
      </div>

      <div className="relative hidden shrink-0 items-center gap-2 sm:gap-3 lg:flex">
        <WalkthroughTriggerButton tourId="dinas" label="Panduan" />
        <DinasNotificationBell />
        <DinasProfileButton />
      </div>
    </header>
  );
}

function resolveMobileTitle(pathname: string, agencyName: string): string {
  if (pathname.startsWith('/dinas/dashboard')) return 'Dasbor Analitik';
  if (pathname.startsWith('/dinas/profile')) return 'Profil';
  return agencyName;
}

export default function DinasLayout() {
  const { user, logout } = useAuth();
  const { startTour } = useWalkthrough();
  const navigate = useNavigate();
  const location = useLocation();
  const clockText = useWibClock();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [modalType, setModalType] = useState<'help' | null>(null);

  const pendingBadgeQuery = usePendingValidationQuery();
  const pendingCount = pendingBadgeQuery.data?.pagination.totalItems ?? 0;

  const mobileTitle = resolveMobileTitle(
    location.pathname,
    user?.region.umkmAgencyName ?? 'Portal Dinas UMKM',
  );

  const handleLogout = async () => {
    await logout();
    navigate(resolveRoleLoginPath('DINAS_UMKM'), { replace: true });
  };

  const secondaryLinkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'relative flex w-full items-center gap-3.5 px-8 py-3.5 text-[15px] font-medium transition-colors',
      isActive
        ? 'bg-[#E9F1FD] font-semibold text-primary'
        : 'text-slate-400 hover:bg-slate-50 hover:text-slate-700',
    );

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        <div className="px-8 pb-10 pt-9">
          <PatraWordmark subtitle={user?.region.city ?? 'Portal Suku Dinas'} />
        </div>

        <nav data-tour="dinas-nav" className="space-y-1.5" aria-label="Menu Utama Dinas UMKM">
          {DINAS_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                cn(
                  'relative flex items-center justify-between px-8 py-3.5 text-[15px] font-medium transition-colors',
                  isActive
                    ? 'bg-[#E9F1FD] font-semibold text-primary'
                    : 'text-slate-400 hover:bg-slate-50 hover:text-slate-700',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <div className="flex items-center gap-3.5">
                    <Icon
                      className={cn(
                        'h-5 w-5 shrink-0',
                        isActive ? 'text-primary' : 'text-slate-400',
                      )}
                    />
                    <span>{label}</span>
                  </div>
                  {to === '/dinas/validasi' && pendingCount > 0 && (
                    <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-white">
                      {pendingCount}
                    </span>
                  )}
                  {isActive && (
                    <span className="absolute bottom-0 right-0 top-0 w-1 rounded-l-full bg-primary" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="mx-8 my-6 h-px bg-gradient-to-r from-transparent via-slate-300 to-transparent" />

        <div className="space-y-1.5">
          <NavLink
            to="/dinas/profile"
            onClick={() => setMobileMenuOpen(false)}
            className={secondaryLinkClass}
          >
            {({ isActive }) => (
              <>
                <UserCircle2
                  className={cn('h-5 w-5 shrink-0', isActive ? 'text-primary' : 'text-slate-400')}
                />
                <span>Profil</span>
                {isActive && (
                  <span className="absolute bottom-0 right-0 top-0 w-1 rounded-l-full bg-primary" />
                )}
              </>
            )}
          </NavLink>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setModalType('help');
            }}
            className="flex w-full items-center gap-3.5 px-8 py-3.5 text-[15px] font-medium text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
          >
            <HelpCircle className="h-5 w-5" />
            <span>Bantuan</span>
          </button>
        </div>
      </div>

      <div className="px-6 pb-8 pt-4">
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="flex w-full items-center gap-3.5 rounded-xl px-2 py-2.5 text-[15px] font-medium text-slate-400 transition hover:bg-red-50 hover:text-red-600"
        >
          <LogOut className="h-5 w-5" />
          <span>Keluar</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8F9FB]">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-[700] hidden w-64 bg-white shadow-[6px_0_30px_-14px_rgba(15,23,42,0.18)] lg:block xl:w-72">
        {sidebarContent}
      </aside>

      {/* Mobile Topbar (pola sama dengan portal Satpol PP) */}
      <div className="fixed inset-x-0 top-0 z-[800] flex h-16 items-center justify-between gap-2.5 border-b border-slate-200/80 bg-white px-3.5 lg:hidden">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              data-tour="dinas-nav"
              onClick={() => setMobileMenuOpen(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-primary hover:bg-accent/20"
              aria-label="Buka navigasi"
            >
              <Menu className="h-6 w-6" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-[15px] font-extrabold leading-tight tracking-tight text-primary">
                {mobileTitle}
              </h1>
              <p className="truncate text-[10.5px] font-medium text-primary/75">{clockText}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <WalkthroughTriggerButton tourId="dinas" label="Panduan" />
            <DinasNotificationBell compact />
            <DinasProfileButton compact />
          </div>
        </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[900] lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 w-72 bg-white shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              aria-label="Tutup navigasi"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content: kontainer peta Leaflet di tiap halaman memakai `isolate` sendiri agar
          tetap di bawah topbar/drawer tanpa mengurung modal halaman (z-[1000]). */}
      <main
        key={location.pathname}
        className="animate-patra-page min-h-screen min-w-0 flex-1 pt-16 lg:pl-64 lg:pt-0 xl:pl-72"
      >
        <Outlet />
      </main>

      {modalType === 'help' && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-primary">Panduan Kerja Dinas UMKM</h2>
              <button
                type="button"
                onClick={() => setModalType(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Tutup modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs leading-relaxed text-slate-600">
              <p>
                <strong className="text-primary">1. Dasbor Analitik:</strong> Pantau 4
                indikator strategis, rekap penanganan PKL, kapasitas lokasi binaan, kinerja
                regu, tren 30 hari, jam rawan (WIB), serta 5 ruas jalan paling rawan.
              </p>
              <p>
                <strong className="text-primary">2. Validasi Laporan:</strong> Periksa foto{' '}
                <em>Before</em> vs <em>After</em> pada tampilan <em>Split-View</em>, setujui
                atau minta revisi dengan alasan jelas, tetapkan Lokasi Binaan 1-klik, dan
                unduh Berita Acara PDF.
              </p>
              <p>
                <strong className="text-primary">3. Data Lokasi Binaan:</strong> Tambah atau
                perbarui selter/lokasi binaan dengan fitur <em>click-to-pin</em> peta.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setModalType(null);
                  startTour('dinas');
                }}
                className="rounded-xl border border-primary/25 bg-[#EEF4FD] px-4 py-2 text-sm font-semibold text-primary transition hover:bg-primary/15"
              >
                Mulai Panduan
              </button>
              <button
                type="button"
                onClick={() => setModalType(null)}
                className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

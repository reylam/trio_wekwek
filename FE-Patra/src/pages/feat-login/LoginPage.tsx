import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Building2,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  Shield,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { PatraMark } from '@/components/ui/PatraLogo';
import {
  filterDemoAccountsByRole,
  resolvePostLoginPath,
} from '@/lib/authRouting';
import { cn } from '@/lib/utils';
import { EXTRA_PUBLIC_CITY_ACCOUNTS } from '@/services/offlineMock';
import type { UserRole } from '@/types';
import loginBgUrl from '@/assets/images/Login BG.png';
import polisiLoginUrl from '@/assets/images/Polisi Login.png';
import polisiLoginMobileUrl from '@/assets/images/Polisi Login Mobile.png';
import sudinLoginUrl from '@/assets/images/Login - Sudin.png';
import sudinLoginMobileUrl from '@/assets/images/Login Mobile - Sudin.png';

const DEMO_ACCOUNTS = [
  {
    demoKey: 'satpol-jkp-tanah-abang',
    label: 'Satpol PP Alpha',
    city: 'Jakpus • Tanah Abang',
    role: 'SATPOL_PP' as const,
  },
  {
    demoKey: 'satpol-jkp-menteng-gambir',
    label: 'Satpol PP Bravo',
    city: 'Jakpus • Menteng & Gambir',
    role: 'SATPOL_PP' as const,
  },
  {
    demoKey: 'satpol-smg-tengah',
    label: 'Satpol PP Tengah',
    city: 'Semarang Tengah',
    role: 'SATPOL_PP' as const,
  },
  {
    demoKey: 'satpol-smg-selatan-barat',
    label: 'Satpol PP Sel-Bar',
    city: 'Semarang Sel & Barat',
    role: 'SATPOL_PP' as const,
  },
  {
    demoKey: 'dinas-jkt-pusat',
    label: 'Sudin PPKUKM',
    city: 'Jakarta Pusat (Kota)',
    role: 'DINAS_UMKM' as const,
  },
  {
    demoKey: 'dinas-semarang',
    label: 'Dinas UMKM',
    city: 'Kota Semarang (Kota)',
    role: 'DINAS_UMKM' as const,
  },
];

export default function LoginPage({
  portalRole = 'SATPOL_PP',
}: {
  portalRole?: UserRole;
}) {
  const { login, demoLogin } = useAuth();
  const navigate = useNavigate();
  const isSudin = portalRole === 'DINAS_UMKM';
  const roleDemoAccounts = filterDemoAccountsByRole(DEMO_ACCOUNTS, portalRole);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeDemoKey, setActiveDemoKey] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);
  const [cityDropdownOpen, setCityDropdownOpen] = useState(false);
  const cityDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!cityDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (cityDropdownRef.current && !cityDropdownRef.current.contains(e.target as Node)) {
        setCityDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCityDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [cityDropdownOpen]);

  const redirectByRole = (role: UserRole) => {
    navigate(resolvePostLoginPath(role), { replace: true });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoNote(null);

    if (!email.trim() || !password) {
      setErrorMsg('Email dan kata sandi wajib diisi.');
      return;
    }

    setIsSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      redirectByRole(user.role);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Email atau kata sandi tidak sesuai.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDemoLogin = async (demoKey: string) => {
    setErrorMsg(null);
    setInfoNote(null);
    setActiveDemoKey(demoKey);

    try {
      const user = await demoLogin(demoKey);
      redirectByRole(user.role);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal masuk dengan akun demo.',
      );
    } finally {
      setActiveDemoKey(null);
    }
  };

  return (
    <div className="min-h-screen bg-white md:flex md:items-center md:justify-center md:bg-[#F4F7FC] md:p-5">
      <div className="relative grid w-full bg-white md:max-w-[880px] md:grid-cols-12 md:overflow-hidden md:rounded-[1.75rem] md:shadow-[0_24px_70px_-20px_rgba(4,63,165,0.22)]">
        {/* Top Hero (Mobile) / Left Panel (Desktop) */}
        <div
          className={cn(
            'relative flex flex-col justify-between overflow-hidden rounded-b-[2rem] px-5 pt-4 text-white sm:px-7 md:col-span-5 md:overflow-visible md:rounded-b-none md:pt-6',
            isSudin
              ? 'bg-gradient-to-b from-[#18489C] via-[#3E6EC0] to-[#90B5E8] md:bg-gradient-to-br md:from-[#95B9EC] md:via-[#4C79C4] md:to-[#1F499B]'
              : 'bg-gradient-to-br from-[#001F6B] via-[#043FA5] to-[#1A58C8]',
          )}
        >
          {/* Lapisan Latar Jalan Perkotaan (Login BG.png) */}
          <div
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-0 h-[72%] overflow-hidden md:h-[62%]',
              isSudin ? 'opacity-70' : 'opacity-65',
            )}
          >
            <img
              src={loginBgUrl}
              alt=""
              aria-hidden="true"
              decoding="async"
              draggable={false}
              className="h-full w-full select-none object-cover object-bottom"
            />
            <div
              className={cn(
                'absolute inset-0 bg-gradient-to-b',
                isSudin
                  ? 'from-[#3B6ABA]/80 via-[#3563B4]/30 to-[#1A438E]/55'
                  : 'from-[#043FA5] via-[#043FA5]/35 to-[#001F6B]/60',
              )}
            />
          </div>

          {/* Potongan Kurva Putih Organik Sisi Kanan (Desktop) */}
          <svg
            viewBox="0 0 80 600"
            preserveAspectRatio="none"
            className="pointer-events-none absolute -right-1 bottom-0 top-0 z-10 hidden h-full w-14 md:block"
            aria-hidden="true"
          >
            <path d="M80 0C16 0 4 46 4 110V600H80V0Z" fill="#FFFFFF" />
          </svg>

          {/* Mobile Hero Header + Centered Logo + Stacked Headline + Officer */}
          <div className="relative z-20 flex flex-col md:hidden">
            <div className="flex items-center justify-between gap-2">
              <Link
                to="/login"
                aria-label="Kembali pilih peran Portal Petugas"
                className="group inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <ArrowLeft className="h-3.5 w-3.5 transition-transform duration-150 group-hover:-translate-x-0.5" />
                <span>Ganti Peran</span>
              </Link>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                {isSudin ? 'Indonesian' : 'Bahasa Indonesia (WIB)'}
                <ChevronDown className="h-3.5 w-3.5" />
              </span>
            </div>

            <div className="mt-1.5 flex flex-col items-center">
              <Link
                to="/"
                aria-label="Kembali ke Portal Publik PATRA"
                title="Kembali ke Portal Publik PATRA"
                className="group inline-flex rounded-xl transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <PatraMark
                  inverted
                  className="h-12 w-12 drop-shadow-sm transition duration-150 group-hover:scale-105 group-hover:opacity-90"
                />
              </Link>
            </div>

            <div className="mt-3">
              <h1 className="text-[30px] font-bold leading-[1.08] tracking-tight text-white">
                {isSudin ? (
                  <>
                    Selamat
                    <br />
                    Datang!
                  </>
                ) : (
                  <>
                    Welcome
                    <br />
                    Back!
                  </>
                )}
              </h1>
              <p className="mt-1 max-w-[260px] text-xs text-blue-100/90">
                {isSudin
                  ? 'Portal Suku Dinas / Dinas UMKM PATRA terkunci sesuai kota tugas Anda.'
                  : 'Portal Satpol PP PATRA terkunci sesuai kota dan tim tugas Anda.'}
              </p>
            </div>

            <div className="-mb-1 mt-1.5 flex justify-center">
              <img
                src={isSudin ? sudinLoginMobileUrl : polisiLoginMobileUrl}
                alt={
                  isSudin
                    ? 'Ilustrasi Petugas Suku Dinas PATRA'
                    : 'Ilustrasi Petugas Satpol PP PATRA'
                }
                decoding="async"
                draggable={false}
                className={cn(
                  'pointer-events-none select-none drop-shadow-[0_10px_20px_rgba(0,31,107,0.3)]',
                  isSudin
                    ? 'h-[195px] w-auto object-contain object-bottom'
                    : 'h-[180px] w-[190px] object-cover object-top',
                )}
              />
            </div>
          </div>

          {/* Desktop Header Brand (logogram putih dapat diklik kembali ke Portal Publik) */}
          <div className="relative z-20 hidden pt-3 md:flex md:pl-4">
            <Link
              to="/"
              aria-label="Kembali ke Portal Publik PATRA"
              title="Kembali ke Portal Publik PATRA"
              className="group inline-flex items-center rounded-xl transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <PatraMark
                inverted
                className="h-14 w-14 drop-shadow-sm transition duration-150 group-hover:scale-105 group-hover:opacity-90 lg:h-16 lg:w-16"
              />
            </Link>
          </div>

          {/* Desktop Officer overlap mulus di atas kurva putih */}
          <div className="relative z-20 mt-3 hidden items-end justify-center md:-mr-10 md:flex lg:-mr-12">
            <img
              src={isSudin ? sudinLoginUrl : polisiLoginUrl}
              alt={
                isSudin
                  ? 'Ilustrasi Petugas Suku Dinas PATRA'
                  : 'Ilustrasi Petugas Satpol PP PATRA'
              }
              decoding="async"
              draggable={false}
              className={cn(
                'pointer-events-none max-w-none select-none object-contain object-bottom drop-shadow-[0_12px_24px_rgba(0,31,107,0.28)]',
                isSudin
                  ? '-mb-7 w-[280px] lg:-mb-8 lg:w-[305px]'
                  : 'w-[245px] lg:w-[270px]',
              )}
            />
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="relative z-20 flex flex-col justify-between bg-white px-5 pb-6 pt-5 sm:px-8 sm:py-6 md:col-span-7 md:pl-10 lg:pl-12">
          {/* Top utility row (Desktop only; on mobile rendered inside hero) */}
          <div className="hidden items-center justify-between gap-3 text-xs font-medium text-secondary md:flex">
            <Link
              to="/login"
              aria-label="Kembali pilih peran Portal Petugas"
              className="group inline-flex items-center gap-1.5 rounded-full bg-canvas px-3 py-1 text-[11px] font-medium text-primary/80 transition hover:bg-[#E4EEFC] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <ArrowLeft className="h-3.5 w-3.5 transition-transform duration-150 group-hover:-translate-x-0.5" />
              <span>Ganti Peran</span>
            </Link>
            <span className="inline-flex items-center gap-1 rounded-full bg-canvas px-3 py-1 text-[11px] text-primary/80">
              {isSudin ? 'Indonesian' : 'Bahasa Indonesia (WIB)'}
              <ChevronDown className="h-3.5 w-3.5" />
            </span>
          </div>

          {/* Main Login Form */}
          <div className="mx-auto w-full max-w-sm md:my-3">
            <div className="hidden md:block">
              <h1 className="text-2xl font-bold tracking-tight text-primary sm:text-[28px]">
                {isSudin ? 'Selamat Datang!' : 'Welcome Back!'}
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                {isSudin
                  ? 'Masuk ke portal Suku Dinas / Dinas UMKM PATRA (Controlling & Relokasi).'
                  : 'Masuk ke portal Satpol PP PATRA yang terkunci sesuai kota dan tim tugas Anda.'}
              </p>
            </div>

            {errorMsg && (
              <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700 md:mb-0 md:mt-4">
                {errorMsg}
              </div>
            )}

            {infoNote && (
              <div className="mb-3 rounded-xl border border-accent bg-canvas px-3.5 py-2.5 text-xs text-primary md:mb-0 md:mt-4">
                {infoNote}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3 md:mt-4 md:space-y-4">
              <div>
                <label htmlFor="email" className="sr-only">
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  className="w-full rounded-full border border-slate-200/80 bg-white px-5 py-3 text-sm text-slate-800 shadow-[0_6px_20px_-6px_rgba(4,63,165,0.16)] placeholder:text-slate-400 focus:border-primary focus:outline-none md:rounded-none md:border-0 md:border-b md:border-accent md:bg-transparent md:px-0 md:py-2 md:shadow-none"
                />
              </div>

              <div className="relative">
                <label htmlFor="password" className="sr-only">
                  {isSudin ? 'Kata Sandi' : 'Password'}
                </label>
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSudin ? 'Kata Sandi' : 'Password'}
                  className="w-full rounded-full border border-slate-200/80 bg-white py-3 pl-5 pr-12 text-sm text-slate-800 shadow-[0_6px_20px_-6px_rgba(4,63,165,0.16)] placeholder:text-slate-400 focus:border-primary focus:outline-none md:rounded-none md:border-0 md:border-b md:border-accent md:bg-transparent md:py-2 md:pl-0 md:pr-10 md:shadow-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 p-1 text-primary/75 hover:text-primary md:right-0 md:top-1.5 md:translate-y-0"
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                >
                  {showPassword ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </button>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setInfoNote(
                      'Untuk akun instansi resmi, hubungi admin Pemda setempat. Untuk pengujian cepat juri, gunakan tombol Akses Demo 1-Klik di bawah.',
                    )
                  }
                  className="text-xs font-medium text-secondary underline underline-offset-2 hover:text-primary"
                >
                  {isSudin ? 'Lupa Kata Sandi?' : 'Forgot Password?'}
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting || Boolean(activeDemoKey)}
                  className="inline-flex min-w-[104px] items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#2D6EEB] to-[#043FA5] px-6 py-2 text-xs font-semibold text-white shadow-[0_10px_24px_-8px_rgba(4,63,165,0.6)] transition hover:brightness-105 disabled:opacity-60 sm:text-sm"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Masuk...</span>
                    </>
                  ) : isSudin ? (
                    'Masuk'
                  ) : (
                    'Log In'
                  )}
                </button>
              </div>
            </form>

            {/* LOCKED DECISION FEAT-PUB-02: Panel Akses Demo 1-Klik (Tersaring Sesuai Peran) */}
            <div className="mt-4 rounded-xl border border-accent/55 bg-canvas/80 p-2.5 sm:p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-primary">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {isSudin
                      ? 'Akses Demo 1-Klik (Suku Dinas)'
                      : 'Akses Demo 1-Klik (Satpol PP)'}
                  </span>
                </div>
                <span className="text-[10px] font-medium text-slate-500">Region-Locked</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {roleDemoAccounts.map((demo) => {
                  const loading = activeDemoKey === demo.demoKey;
                  const Icon = demo.role === 'SATPOL_PP' ? Shield : Building2;
                  return (
                    <button
                      key={demo.demoKey}
                      type="button"
                      disabled={isSubmitting || Boolean(activeDemoKey)}
                      onClick={() => void handleDemoLogin(demo.demoKey)}
                      className="flex items-center gap-2 rounded-lg border border-accent/50 bg-white px-2.5 py-1.5 text-left transition hover:border-primary hover:bg-[#E9F1FD] disabled:opacity-60"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                        {loading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Icon className="h-3 w-3" />
                        )}
                      </span>
                      <span className="min-w-0 leading-tight">
                        <span className="block truncate text-[11px] font-bold text-primary">
                          {demo.label}
                        </span>
                        <span className="block truncate text-[9.5px] text-slate-500">
                          {demo.city}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {!isSudin && (
                <div ref={cityDropdownRef} className="mt-2.5 border-t border-accent/40 pt-2.5">
                  <label
                    htmlFor="extra-city-select"
                    className="block text-[9.5px] font-semibold uppercase tracking-wide text-slate-500"
                  >
                    Atau jelajahi Satpol PP kota publik lainnya (874 CCTV, 20 Kota)
                  </label>
                  <div className="relative mt-1">
                    <button
                      id="extra-city-select"
                      type="button"
                      disabled={isSubmitting || Boolean(activeDemoKey)}
                      aria-expanded={cityDropdownOpen}
                      aria-haspopup="listbox"
                      onClick={() => setCityDropdownOpen((prev) => !prev)}
                      className="flex w-full items-center justify-between rounded-lg border border-accent/60 bg-white py-1.5 pl-2.5 pr-2.5 text-left text-[11px] font-medium text-primary transition hover:border-primary/70 focus:border-primary focus:outline-none disabled:opacity-60"
                    >
                      <span className="truncate">
                        {activeDemoKey &&
                        EXTRA_PUBLIC_CITY_ACCOUNTS.some((i) => i.demoKey === activeDemoKey)
                          ? `Masuk ke ${EXTRA_PUBLIC_CITY_ACCOUNTS.find((i) => i.demoKey === activeDemoKey)?.city}...`
                          : 'Pilih kota publik lainnya...'}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-primary/70 transition-transform duration-200 ${
                          cityDropdownOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {cityDropdownOpen && (
                      <div
                        role="listbox"
                        aria-label="Daftar kota publik PATRA"
                        className="patra-blue-scroll absolute inset-x-0 bottom-full z-50 mb-1.5 max-h-48 w-full overflow-y-auto overscroll-contain rounded-xl border border-accent/80 bg-white py-1 shadow-[0_-12px_32px_-8px_rgba(4,63,165,0.28)]"
                      >
                        {EXTRA_PUBLIC_CITY_ACCOUNTS.map((item) => {
                          const isItemLoading = activeDemoKey === item.demoKey;
                          return (
                            <button
                              key={item.demoKey}
                              type="button"
                              role="option"
                              aria-selected={false}
                              disabled={isSubmitting || Boolean(activeDemoKey)}
                              onClick={() => {
                                setCityDropdownOpen(false);
                                void handleDemoLogin(item.demoKey);
                              }}
                              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] text-primary transition hover:bg-[#E9F1FD] disabled:opacity-60"
                            >
                              <span className="min-w-0 truncate">
                                <span className="font-semibold">{item.city}</span>
                                <span className="text-slate-500">, {item.province}</span>
                              </span>
                              <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9.5px] font-bold text-primary">
                                {isItemLoading ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  `${item.cameraCount} CCTV`
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer support link */}
          <p className="mt-4 text-center text-[11px] text-slate-400 md:mt-2">
            {isSudin ? 'Mengalami Kendala Masuk?' : 'Having trouble signing in?'}{' '}
            <button
              type="button"
              onClick={() =>
                setInfoNote(
                  isSudin
                    ? 'Tim dukungan PATRA siap membantu. Gunakan Panel Akses Demo 1-Klik di atas untuk mencoba portal Suku Dinas / Dinas UMKM secara instan.'
                    : 'Tim dukungan PATRA siap membantu. Gunakan Panel Akses Demo 1-Klik di atas untuk mencoba portal Satpol PP secara instan.',
                )
              }
              className="font-semibold text-secondary underline underline-offset-2 hover:text-primary"
            >
              {isSudin ? 'Hubungi Bantuan.' : 'Get Support.'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}

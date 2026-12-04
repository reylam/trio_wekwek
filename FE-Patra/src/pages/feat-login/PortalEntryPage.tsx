import { Link } from 'react-router-dom';
import { ArrowLeft, X } from 'lucide-react';
import { resolvePortalLoginPath } from '@/lib/authRouting';
import { useImagesReady } from '@/lib/imagePreloader';
import polisiWaveUrl from '@/assets/images/Polisi Report.webp';

/**
 * Ilustrasi latar jalan perkotaan siang hari sesuai mockup Masuk Portal Petugas (Desktop & Mobile).
 */
function DaytimeStreetScene({ variant }: { variant: 'desktop' | 'mobile' }) {
  return (
    <svg
      viewBox={variant === 'desktop' ? '0 0 760 430' : '0 0 390 360'}
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full select-none"
    >
      <defs>
        <linearGradient id={`sky-${variant}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B4E0FF" />
          <stop offset="62%" stopColor="#DDF0FF" />
          <stop offset="100%" stopColor="#EDF7FF" />
        </linearGradient>
      </defs>

      {variant === 'desktop' ? (
        <>
          <rect width="760" height="430" fill={`url(#sky-desktop)`} />
          {/* Awan */}
          <path
            d="M420 90C435 66 472 62 496 76C514 54 558 56 574 82C598 84 612 104 606 122H405C400 106 408 94 420 90Z"
            fill="#FFFFFF"
            opacity="0.92"
          />
          <path
            d="M620 112C634 92 666 90 684 104C702 86 738 92 752 114H608C606 113 614 112 620 112Z"
            fill="#FFFFFF"
            opacity="0.85"
          />

          {/* Siluet Gedung */}
          <rect x="275" y="14" width="64" height="295" rx="4" fill="#DCE3EC" />
          <rect x="339" y="0" width="96" height="310" rx="4" fill="#CBD4E1" />
          <rect x="438" y="38" width="128" height="272" rx="4" fill="#BFC9D8" />
          <rect x="590" y="92" width="170" height="218" rx="4" fill="#C7D0DE" />

          {/* Jendela Gedung */}
          <g fill="#EBF1F8">
            <rect x="355" y="28" width="16" height="150" rx="2" />
            <rect x="382" y="28" width="16" height="150" rx="2" />
            <rect x="408" y="28" width="16" height="150" rx="2" />
            <rect x="454" y="64" width="14" height="165" rx="2" />
            <rect x="478" y="64" width="14" height="165" rx="2" />
            <rect x="502" y="64" width="14" height="165" rx="2" />
            <rect x="526" y="64" width="14" height="165" rx="2" />
            <rect x="615" y="114" width="22" height="18" rx="2" />
            <rect x="648" y="114" width="22" height="18" rx="2" />
            <rect x="681" y="114" width="22" height="18" rx="2" />
            <rect x="615" y="144" width="22" height="18" rx="2" />
            <rect x="648" y="144" width="22" height="18" rx="2" />
            <rect x="681" y="144" width="22" height="18" rx="2" />
          </g>

          {/* Lampu Jalan */}
          <rect x="444" y="112" width="5" height="196" fill="#5D6472" />
          <path d="M444 114L472 104L476 112L449 120Z" fill="#464C59" />
          <path d="M444 116L418 106L414 114L444 122Z" fill="#464C59" />

          {/* Trotoar & Jalan Raya */}
          <rect x="275" y="302" width="485" height="24" fill="#D4D9E2" />
          <rect x="275" y="324" width="485" height="106" fill="#7D8593" />
          <path d="M350 400H760" stroke="#A6AEBC" strokeWidth="6" strokeDasharray="24 18" />

          {/* Mobil Patroli Kuning */}
          <g transform="translate(362 288)">
            <rect x="54" y="-8" width="28" height="8" rx="3" fill="#4B6CB7" />
            <rect x="63" y="-8" width="10" height="8" fill="#EF4444" />
            <path d="M26 24L44 2H96L114 24H26Z" fill="#F2CB6B" />
            <path d="M34 22L48 6H92L106 22H34Z" fill="#A5B8D0" />
            <rect x="10" y="22" width="118" height="46" rx="12" fill="#EBBF58" />
            <rect x="20" y="32" width="22" height="14" rx="4" fill="#FFF2C2" />
            <rect x="92" y="32" width="22" height="14" rx="4" fill="#FFF2C2" />
            <rect x="48" y="36" width="38" height="16" rx="4" fill="#555C69" />
            <rect x="18" y="62" width="20" height="16" rx="5" fill="#2A303C" />
            <rect x="96" y="62" width="20" height="16" rx="5" fill="#2A303C" />
          </g>

          {/* Mobil Patroli Putih di Kanan */}
          <g transform="translate(625 278)">
            <rect x="42" y="-8" width="28" height="8" rx="3" fill="#3B82F6" />
            <rect x="51" y="-8" width="10" height="8" fill="#EF4444" />
            <path d="M18 22L32 2H82L98 22H18Z" fill="#FFFFFF" />
            <path d="M26 20L37 6H77L89 20H26Z" fill="#9EB0C7" />
            <rect x="6" y="20" width="104" height="44" rx="12" fill="#F4F6FA" />
            <rect x="14" y="32" width="18" height="12" rx="3" fill="#DDE5F0" />
            <rect x="82" y="32" width="18" height="12" rx="3" fill="#DDE5F0" />
            <rect x="38" y="36" width="38" height="14" rx="4" fill="#464D5B" />
            <rect x="14" y="58" width="18" height="16" rx="5" fill="#2A303C" />
            <rect x="82" y="58" width="18" height="16" rx="5" fill="#2A303C" />
          </g>
        </>
      ) : (
        <>
          <rect width="390" height="360" fill={`url(#sky-mobile)`} />
          {/* Awan */}
          <path
            d="M44 58C56 34 94 30 116 44C138 22 184 26 200 54C224 58 238 78 230 96H26C22 78 30 64 44 58Z"
            fill="#FFFFFF"
            opacity="0.94"
          />

          {/* Siluet Gedung */}
          <rect x="0" y="36" width="38" height="224" fill="#D8E0EC" />
          <rect x="42" y="48" width="104" height="212" rx="3" fill="#CBD4E2" />
          <rect x="166" y="88" width="136" height="172" rx="3" fill="#BFC9D8" />
          <rect x="316" y="108" width="74" height="152" rx="3" fill="#C9D3E1" />

          {/* Jendela Gedung */}
          <g fill="#EDF2F8">
            <rect x="56" y="68" width="12" height="130" rx="2" />
            <rect x="76" y="68" width="12" height="130" rx="2" />
            <rect x="96" y="68" width="12" height="130" rx="2" />
            <rect x="116" y="68" width="12" height="130" rx="2" />
            <rect x="182" y="106" width="18" height="16" rx="2" />
            <rect x="210" y="106" width="18" height="16" rx="2" />
            <rect x="238" y="106" width="18" height="16" rx="2" />
          </g>

          {/* Lampu Jalan */}
          <rect x="148" y="88" width="5" height="172" fill="#5B6270" />
          <path d="M148 90L178 78L182 86L153 96Z" fill="#464C59" />
          <path d="M148 92L120 80L116 88L148 98Z" fill="#464C59" />

          {/* Trotoar & Jalan Raya */}
          <rect x="0" y="256" width="390" height="20" fill="#D5DBE4" />
          <rect x="0" y="274" width="390" height="86" fill="#7D8593" />
          <path d="M0 338H390" stroke="#A6AEBC" strokeWidth="5" strokeDasharray="20 14" />

          {/* Mobil Patroli Kuning Kiri */}
          <g transform="translate(26 244)">
            <rect x="44" y="-7" width="24" height="7" rx="2.5" fill="#4B6CB7" />
            <rect x="52" y="-7" width="8" height="7" fill="#EF4444" />
            <path d="M22 20L38 2H82L98 20H22Z" fill="#F2CB6B" />
            <path d="M29 18L42 5H78L90 18H29Z" fill="#A5B8D0" />
            <rect x="8" y="18" width="102" height="40" rx="10" fill="#EBBF58" />
            <rect x="16" y="26" width="18" height="12" rx="3" fill="#FFF2C2" />
            <rect x="84" y="26" width="18" height="12" rx="3" fill="#FFF2C2" />
            <rect x="41" y="30" width="34" height="13" rx="3" fill="#555C69" />
            <rect x="14" y="54" width="18" height="14" rx="4" fill="#2A303C" />
            <rect x="86" y="54" width="18" height="14" rx="4" fill="#2A303C" />
          </g>

          {/* Mobil Patroli Putih Kanan */}
          <g transform="translate(310 238)">
            <rect x="26" y="-6" width="22" height="6" rx="2" fill="#3B82F6" />
            <rect x="33" y="-6" width="8" height="6" fill="#EF4444" />
            <path d="M12 18L24 2H66L78 18H12Z" fill="#FFFFFF" />
            <rect x="4" y="16" width="84" height="36" rx="10" fill="#F4F6FA" />
            <rect x="12" y="26" width="14" height="10" rx="3" fill="#DDE5F0" />
            <rect x="32" y="28" width="30" height="12" rx="3" fill="#464D5B" />
            <rect x="10" y="48" width="16" height="14" rx="4" fill="#2A303C" />
          </g>
        </>
      )}
    </svg>
  );
}

const ROLE_BUTTON_CLASS =
  'block w-full rounded-xl border border-[#2D67CE]/65 bg-gradient-to-b from-[#2965CB] via-[#4D82D8] to-[#77A2E8] px-5 py-3.5 text-left text-sm font-medium text-white shadow-[0_8px_20px_-8px_rgba(4,63,165,0.45)] transition duration-150 hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#043FA5]/40 active:scale-[0.99]';

export default function PortalEntryPage() {
  const imagesReady = useImagesReady([polisiWaveUrl]);
  return (
    <div
      className={
        imagesReady
          ? 'animate-patra-page min-h-screen bg-[#E5F4FF] md:flex md:items-center md:justify-center md:bg-[#F4F7FC] md:p-6'
          : 'min-h-screen bg-[#E5F4FF] opacity-0 md:flex md:items-center md:justify-center md:bg-[#F4F7FC] md:p-6'
      }
    >
      {/* DESKTOP VIEW (Masuk Portal Petugas.png) */}
      <div className="relative hidden min-h-[430px] w-full max-w-[780px] overflow-hidden rounded-[1.75rem] border border-slate-200/80 bg-white shadow-[0_24px_70px_-20px_rgba(4,63,165,0.18)] md:block">
        {/* Backdrop jalan perkotaan + efek pudar putih mulus dari kiri */}
        <DaytimeStreetScene variant="desktop" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-[64%] bg-gradient-to-r from-white via-white/95 via-55% to-transparent"
        />

        {/* Tombol Tutup X kanan atas menuju Portal Publik */}
        <Link
          to="/"
          aria-label="Kembali ke Portal Publik PATRA"
          title="Kembali ke Portal Publik"
          className="absolute right-6 top-6 z-30 inline-flex h-9 w-9 items-center justify-center rounded-full text-[#043FA5] transition hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#043FA5]/40"
        >
          <X className="h-6 w-6 stroke-[2]" />
        </Link>

        {/* Konten Kiri: Sapaan + Pilihan Peran */}
        <div className="relative z-20 flex min-h-[430px] max-w-[400px] flex-col justify-center px-11 py-12">
          <h1 className="text-[32px] font-extrabold leading-tight tracking-tight text-[#043FA5]">
            Halo, Petugas
          </h1>
          <p className="mt-1.5 text-sm font-medium text-[#043FA5]/85">
            Silakan pilih peran instansi Anda
          </p>

          <div className="mt-8 flex max-w-[295px] flex-col gap-3.5">
            <Link to={resolvePortalLoginPath('satpol')} className={ROLE_BUTTON_CLASS}>
              Masuk sebagai Satpol PP
            </Link>
            <Link to={resolvePortalLoginPath('sudin')} className={ROLE_BUTTON_CLASS}>
              Masuk sebagai Suku Dinas
            </Link>
          </div>
        </div>

        {/* Ilustrasi Petugas di sisi kanan bawah */}
        <img
          src={polisiWaveUrl}
          alt="Ilustrasi Petugas Portal PATRA"
          decoding="async"
          draggable={false}
          className="pointer-events-none absolute bottom-0 right-5 z-10 h-[355px] w-auto select-none object-contain object-bottom drop-shadow-[0_10px_24px_rgba(4,63,165,0.2)]"
        />
      </div>

      {/* MOBILE VIEW (Masuk Portal Petugas - Mobile.png) */}
      <div className="flex min-h-screen w-full flex-col justify-between overflow-hidden bg-gradient-to-b from-[#B3DFFF] via-[#CDEAFF] to-[#E5F4FF] md:hidden">
        <div className="relative z-20 px-6 pt-6">
          <Link
            to="/"
            aria-label="Kembali ke Portal Publik PATRA"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#043FA5] shadow-[0_8px_22px_-6px_rgba(4,63,165,0.3)] transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#043FA5]/40"
          >
            <ArrowLeft className="h-5 w-5 stroke-[2.25]" />
          </Link>

          <div className="mt-8 px-1">
            <h1 className="text-[32px] font-extrabold leading-tight tracking-tight text-[#043FA5]">
              Halo, Petugas
            </h1>
            <p className="mt-1.5 text-sm font-medium text-[#043FA5]/85">
              Silakan pilih peran instansi Anda
            </p>

            <div className="mt-6 flex flex-col gap-3.5">
              <Link to={resolvePortalLoginPath('satpol')} className={ROLE_BUTTON_CLASS}>
                Masuk sebagai Satpol PP
              </Link>
              <Link to={resolvePortalLoginPath('sudin')} className={ROLE_BUTTON_CLASS}>
                Masuk sebagai Suku Dinas
              </Link>
            </div>
          </div>
        </div>

        {/* Area Bawah Mobile: Latar Jalan Perkotaan + Ilustrasi Petugas */}
        <div className="relative mt-4 min-h-[340px] w-full overflow-hidden pt-4">
          <DaytimeStreetScene variant="mobile" />
          <img
            src={polisiWaveUrl}
            alt="Ilustrasi Petugas Portal PATRA"
            decoding="async"
            draggable={false}
            className="pointer-events-none relative z-10 mx-auto block h-[335px] w-auto select-none object-contain object-bottom drop-shadow-[0_10px_22px_rgba(4,63,165,0.24)]"
          />
        </div>
      </div>
    </div>
  );
}

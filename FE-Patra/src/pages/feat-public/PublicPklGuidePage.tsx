import { useState, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight } from 'lucide-react';
import CityscapeBackdrop from '@/components/public/CityscapeBackdrop';
import { cn } from '@/lib/utils';

const BASE = '/panduan-pkl';

const TOPICS = [
  {
    slug: 'langkah',
    title: 'Cara dapat tempat jualan resmi',
    desc: '3 langkah dari daftar sampai mulai berjualan.',
  },
  {
    slug: 'persiapan',
    title: 'Yang perlu disiapkan',
    desc: 'Daftar dokumen dan hal lain sebelum mendaftar.',
  },
  {
    slug: 'tanya-jawab',
    title: 'Pertanyaan umum',
    desc: 'Biaya, trotoar, dan keamanan data Anda.',
  },
] as const;

type Slug = (typeof TOPICS)[number]['slug'];

const STEPS = [
  {
    title: 'Daftar',
    text: 'Ikut pendataan saat petugas datang ke lokasi, atau datang ke kantor Sudin PPKUKM terdekat.',
  },
  {
    title: 'Dicarikan tempat',
    text: 'Petugas mencarikan Zona Hijau terdekat yang cocok dengan jenis dagangan Anda.',
  },
  {
    title: 'Mulai berjualan',
    text: 'Anda mendapat lapak resmi dengan listrik dan air bersih, dan tidak ditertibkan lagi.',
  },
] as const;

const CHECKLIST = [
  { id: 'ktp', label: 'KTP yang masih berlaku', detail: 'Untuk pencatatan identitas.' },
  {
    id: 'nib',
    label: 'NIB atau Surat Keterangan Usaha',
    detail: 'Bisa dibuat gratis di oss.go.id, atau minta dibantu petugas Dinas UMKM.',
  },
  {
    id: 'kategori',
    label: 'Jenis dagangan sesuai Zona Hijau',
    detail: 'Cek daftar kategori di halaman Zona Hijau.',
  },
  {
    id: 'kebersihan',
    label: 'Bersedia menjaga kebersihan lapak',
    detail: 'Sampah dibuang rapi dan jalur pejalan kaki tidak ditutup.',
  },
] as const;

const FAQ = [
  {
    q: 'Apakah mendaftar ke Zona Hijau bayar?',
    a: 'Tidak. Pendaftaran dan pendampingan gratis. Jika ada retribusi kebersihan, listrik, atau air, besarnya mengikuti Perda daerah dan Anda menerima bukti setor resmi.',
  },
  {
    q: 'Kenapa dilarang berjualan di trotoar?',
    a: 'Trotoar dipakai pejalan kaki, penyandang disabilitas, dan jalur evakuasi. Pedagang tetap mendapat tempat yang layak di Zona Hijau.',
  },
  {
    q: 'Apakah foto saya ditampilkan di PATRA?',
    a: 'Tidak. Publik hanya melihat angka statistik dan peta lokasi binaan. Tidak ada rekaman CCTV, foto, atau data pribadi pedagang.',
  },
  {
    q: 'Bagaimana mencari Zona Hijau terdekat?',
    a: 'Buka halaman Zona Hijau, pilih kota Anda, lalu saring menurut jenis dagangan. Tombol Rute membuka Google Maps.',
  },
] as const;

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="relative flex min-h-[calc(100vh-4rem-48px)] flex-col overflow-x-clip bg-white">
      <CityscapeBackdrop />
      <div className="relative z-10 mx-auto w-full max-w-2xl flex-1 px-4 pb-64 pt-6 sm:px-6 sm:pb-72 sm:pt-10">
        <Link
          to={BASE}
          aria-label="Kembali ke daftar panduan"
          className="inline-flex items-center gap-2 rounded-full py-1 pr-3 text-sm font-medium text-slate-600 transition hover:text-primary"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
            <ArrowLeft className="h-4 w-4" />
          </span>
          Kembali
        </Link>
        <h1 className="mt-5 text-2xl font-bold text-slate-950 sm:text-3xl">{title}</h1>
        <div className="animate-patra-enter mt-6">{children}</div>
      </div>
    </div>
  );
}

function NextLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="mt-8 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#002870]"
    >
      {label}
      <ArrowRight className="h-4 w-4" />
    </Link>
  );
}

function Hub() {
  return (
    <div className="relative flex min-h-[calc(100vh-4rem-48px)] flex-col overflow-x-clip bg-white">
      <CityscapeBackdrop />
      <div className="relative z-10 mx-auto w-full max-w-2xl flex-1 px-4 pb-64 pt-10 sm:px-6 sm:pb-72 sm:pt-16">
        <h1 className="text-3xl font-bold text-slate-950 sm:text-4xl">Panduan PKL</h1>
        <p className="mt-2 text-base text-slate-600">Pilih yang ingin Anda ketahui.</p>

        <ul data-tour="public-pkl-checklist" className="animate-patra-enter mt-7 space-y-3">
          {TOPICS.map((t, i) => (
            <li key={t.slug}>
              <Link
                to={`${BASE}/${t.slug}`}
                className="flex items-center gap-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 transition hover:ring-primary/50 sm:p-5"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-base font-bold text-white">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold text-slate-950">{t.title}</span>
                  <span className="mt-0.5 block text-sm text-slate-500">{t.desc}</span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" />
              </Link>
            </li>
          ))}
        </ul>

        <p className="mt-6 text-sm text-slate-600">
          Sudah siap?{' '}
          <Link to="/zona-hijau" className="font-semibold text-primary underline-offset-2 hover:underline">
            Cari Zona Hijau terdekat
          </Link>
        </p>
      </div>
    </div>
  );
}

function StepsPage() {
  return (
    <Shell title="Cara dapat tempat jualan resmi">
      <ol className="relative">
        <span aria-hidden="true" className="absolute bottom-4 left-[19px] top-4 w-0.5 bg-slate-300" />
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative flex gap-4 pb-8 last:pb-0">
            <span className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-base font-bold text-white ring-4 ring-white">
              {i + 1}
            </span>
            <div className="pt-1">
              <h2 className="text-lg font-semibold text-slate-950">{s.title}</h2>
              <p className="mt-1 text-base leading-relaxed text-slate-600">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <NextLink to={`${BASE}/persiapan`} label="Lihat yang perlu disiapkan" />
    </Shell>
  );
}

function ChecklistPage() {
  const [checked, setChecked] = useState<string[]>([]);
  const toggle = (id: string) =>
    setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <Shell title="Yang perlu disiapkan">
      <p className="text-base text-slate-600">
        Ketuk untuk mencentang yang sudah Anda punya.{' '}
        <span className="font-semibold text-slate-900">
          {checked.length} dari {CHECKLIST.length} siap.
        </span>
      </p>
      <ul className="mt-4 space-y-2">
        {CHECKLIST.map((item) => {
          const on = checked.includes(item.id);
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => toggle(item.id)}
                aria-pressed={on}
                className="flex w-full items-start gap-3 rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200 transition hover:ring-primary/50"
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors',
                    on ? 'border-primary bg-primary text-white' : 'border-slate-300',
                  )}
                >
                  {on && <Check className="h-4 w-4" />}
                </span>
                <span>
                  <span className="block text-base font-semibold text-slate-950">{item.label}</span>
                  <span className="mt-0.5 block text-sm text-slate-500">{item.detail}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm text-slate-500">
        Belum lengkap juga tidak apa-apa. Petugas akan membantu saat pendataan.
      </p>
      <NextLink to="/zona-hijau" label="Cari Zona Hijau" />
    </Shell>
  );
}

function FaqPage() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <Shell title="Pertanyaan umum">
      <ul className="space-y-2">
        {FAQ.map((f, i) => {
          const isOpen = open === i;
          return (
            <li key={f.q} className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-3 p-4 text-left"
              >
                <span className="text-base font-semibold text-slate-950">{f.q}</span>
                <ChevronDown
                  className={cn(
                    'h-5 w-5 shrink-0 text-slate-400 transition-transform duration-300',
                    isOpen && 'rotate-180',
                  )}
                />
              </button>
              <div
                className={cn(
                  'grid transition-[grid-template-rows] duration-300 ease-out',
                  isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                )}
              >
                <div className="overflow-hidden">
                  <p className="px-4 pb-4 text-base leading-relaxed text-slate-600">{f.a}</p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

export default function PublicPklGuidePage() {
  const { section } = useParams<{ section?: string }>();
  if (!section) return <Hub />;
  switch (section as Slug) {
    case 'langkah':
      return <StepsPage />;
    case 'persiapan':
      return <ChecklistPage />;
    case 'tanya-jawab':
      return <FaqPage />;
    default:
      return <Navigate to={BASE} replace />;
  }
}

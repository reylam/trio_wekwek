// Berita Acara Penertiban & Arahan Relokasi PKL | PDFKit streaming, TEPAT 1 halaman A4 (document.md §3.4).
// Prinsip anti-meluber: semua teks digambar di koordinat absolut DENGAN `height` + `ellipsis`,
// sehingga LineWrapper PDFKit tidak pernah memanggil continueOnNewPage().
import fs from 'node:fs';
import path from 'node:path';
import type { Writable } from 'node:stream';
import PDFDocument from 'pdfkit';
import type {
  AuditAction,
  EnforcementActionType,
  JwtUserPayload,
} from '../interface/index.js';
import { assertDistrictAccess, assertRegionAccess } from '../middlewares/auth.js';
import { AppError } from '../middlewares/errorHandler.js';
import ReportRepository, {
  type ReportPdfContextRecord,
  type ReportRepositoryPort,
} from '../repository/report.repository.js';
import { formatDistanceLabel, haversineDistanceMeters } from './geo.service.js';

// ---------------------------------------------------------------------------
// Konstanta desain (mengacu docs/pages/Report PDF.png)
// ---------------------------------------------------------------------------
const COBALT = '#1040A0';
const TABLE_LABEL_BG = '#5C85C6';
const LOGO_DOT = '#7FA3D8';
const LINK_BLUE = '#2563EB';
const CANVAS = '#F4F7FC';
const MUTED = '#5B6478';
const BORDER = '#D5DEEE';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 56; // margin kiri/kanan sesuai gaya Report PDF.png
const CONTENT_W = PAGE_W - M * 2;

export const PDF_IMAGE_TIMEOUT_MS = 6000;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_AUDIT_ROWS = 6;

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTHS_FULL_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const ACTION_TYPE_LABEL: Record<EnforcementActionType, string> = {
  EDUCATION_WARNING: 'Pindah Mandiri (Pasca Edukasi)',
  ADMINISTRATIVE_ACTION: 'Menolak / Penindakan Lanjutan',
  RELOCATION_ASSISTANCE: 'Direlokasi ke Lokasi Binaan',
};

const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  REPORT_CREATED: 'Laporan Dibuat',
  INCIDENT_ESCALATED: 'Eskalasi Insiden',
  MANUAL_EVIDENCE_UPDATED: 'Bukti Manual Ditambah',
  ACTION_SUBMITTED: 'Penindakan Dikirim',
  REVISION_REQUESTED: 'Revisi Diminta',
  REVISION_SUBMITTED: 'Revisi Dikirim',
  REPORT_VALIDATED: 'Laporan Divalidasi',
  RELOCATION_ASSIGNED: 'Relokasi Ditetapkan',
  RELOCATION_OVERRIDDEN: 'Alokasi Relokasi Diubah',
};

// ---------------------------------------------------------------------------
// Util waktu WIB (Asia/Jakarta = UTC+7 tetap, tanpa DST) | NFR-007
// ---------------------------------------------------------------------------
const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatWib(date: Date | null | undefined): string {
  if (!date) return '-';
  const d = new Date(date.getTime() + WIB_OFFSET_MS);
  return `${pad2(d.getUTCDate())} ${MONTHS_ID[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad2(
    d.getUTCHours(),
  )}:${pad2(d.getUTCMinutes())} WIB`;
}

function formatWibDateOnly(date: Date | null | undefined): string {
  if (!date) return '-';
  const d = new Date(date.getTime() + WIB_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS_FULL_ID[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function formatWibTimeOnly(date: Date | null | undefined): string {
  if (!date) return '-';
  const d = new Date(date.getTime() + WIB_OFFSET_MS);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())} WIB`;
}

export function formatSlaDuration(from: Date, to: Date | null): string {
  if (!to) return '-';
  const totalMin = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h} jam ${m} menit` : `${m} menit`;
}

// ---------------------------------------------------------------------------
// Fetch gambar bukti dengan timeout + fallback (tidak pernah melempar)
// ---------------------------------------------------------------------------
export interface PdfImageAsset {
  buffer: Buffer | null;
  error?: string;
}

export type ImageFetcher = (url: string | null, timeoutMs: number) => Promise<PdfImageAsset>;

export const fetchEvidenceImage: ImageFetcher = async (url, timeoutMs) => {
  if (!url || !/^https?:\/\//i.test(url)) {
    return { buffer: null, error: 'URL gambar tidak tersedia' };
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      return { buffer: null, error: `HTTP ${res.status}` };
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_IMAGE_BYTES) {
      return { buffer: null, error: 'Ukuran gambar tidak valid' };
    }
    return { buffer: Buffer.from(arrayBuf) };
  } catch (err) {
    const name = (err as { name?: string })?.name;
    return {
      buffer: null,
      error: name === 'TimeoutError' || name === 'AbortError' ? 'Batas waktu habis' : 'Gagal mengunduh',
    };
  }
};

// ---------------------------------------------------------------------------
// Konteks dokumen (independen dari Prisma agar mudah diuji)
// ---------------------------------------------------------------------------
export interface BeritaAcaraContext {
  reportCode: string;
  satpolAgencyName: string;
  umkmAgencyName: string;
  city: string;
  cameraName: string;
  address: string;
  lat: number;
  lng: number;
  zoneName: string | null;
  source: 'AUTO_AI' | 'MANUAL';
  isSimulationMode: boolean;
  maxConfidence: number;
  detectedCount: number;
  actualPklCount: number | null;
  educatedPklCount: number;
  relocatedPklCount: number;
  enforcedPklCount: number;
  actionType: EnforcementActionType | null;
  educationNotes: string | null;
  createdAt: Date;
  actionSubmittedAt: Date | null;
  validatedAt: Date | null;
  beforeImageUrl: string;
  afterImageUrl: string | null;
  relocationRequested: boolean;
  relocationSite: {
    name: string;
    address: string;
    tradeCategories: string[];
    facilities: string[];
    distanceMeters: number;
  } | null;
  relocationAllocations: Array<{
    relocationSiteName: string;
    allocatedCount: number;
    rankOrder: number;
  }>;
  relocationAssignedAt: Date | null;
  actionByUserName: string | null;
  validatedByUserName: string | null;
  auditLogs: Array<{
    createdAt: Date;
    action: AuditAction;
    actorName: string;
    actorRole: string;
    note: string | null;
  }>;
  printedAt: Date;
}

export function buildBeritaAcaraContext(
  record: ReportPdfContextRecord,
  printedAt: Date,
): BeritaAcaraContext {
  const site = record.relocationSite;
  return {
    reportCode: record.reportCode,
    satpolAgencyName: record.region.satpolAgencyName,
    umkmAgencyName: record.region.umkmAgencyName,
    city: record.region.city,
    cameraName: record.cameraName ?? record.cameraId,
    address: record.address,
    lat: record.lat,
    lng: record.lng,
    zoneName: record.zoneName ?? null,
    source: record.source,
    isSimulationMode: record.isSimulationMode,
    maxConfidence: record.maxConfidence ?? 0,
    detectedCount: record.detectedCount,
    actualPklCount: record.actualPklCount,
    educatedPklCount: record.educatedPklCount ?? 0,
    relocatedPklCount: record.relocatedPklCount ?? 0,
    enforcedPklCount: record.enforcedPklCount ?? 0,
    actionType: record.actionType,
    educationNotes: record.educationNotes,
    createdAt: record.createdAt,
    actionSubmittedAt: record.actionSubmittedAt,
    validatedAt: record.validatedAt,
    beforeImageUrl: record.beforeImageUrl,
    afterImageUrl: record.afterImageUrl,
    relocationRequested: record.relocationRequested,
    relocationSite: site
      ? {
          name: site.name,
          address: site.address,
          tradeCategories: site.tradeCategories,
          facilities: site.facilities,
          distanceMeters: haversineDistanceMeters(record.lat, record.lng, site.lat, site.lng),
        }
      : null,
    relocationAllocations: (record.relocationAllocations ?? []).map((alloc) => ({
      relocationSiteName: alloc.relocationSiteName,
      allocatedCount: alloc.allocatedCount,
      rankOrder: alloc.rankOrder,
    })),
    relocationAssignedAt: record.relocationAssignedAt,
    actionByUserName: record.actionByUserName,
    validatedByUserName: record.validatedByUserName,
    auditLogs: record.auditLogs.map((log) => ({
      createdAt: log.createdAt,
      action: log.action,
      actorName: log.actorName,
      actorRole: log.actorRole,
      note: log.note,
    })),
    printedAt,
  };
}

// ---------------------------------------------------------------------------
// Renderer PDF
// ---------------------------------------------------------------------------
function resolveLogoPath(): string | null {
  const candidates = [
    path.join(process.cwd(), 'src', 'assets', 'patra-logo.png'),
    path.join(process.cwd(), 'BE-Patra', 'src', 'assets', 'patra-logo.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // abaikan
    }
  }
  return null;
}

type Doc = PDFKit.PDFDocument;

interface TextBox {
  x: number;
  y: number;
  w: number;
  h: number;
  size?: number;
  bold?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
}

/** Teks terkunci di dalam kotak (tidak pernah memicu halaman baru). */
function boxText(doc: Doc, text: string, box: TextBox) {
  doc
    .font(box.bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(box.size ?? 9)
    .fillColor(box.color ?? COBALT)
    .text(sanitize(text), box.x, box.y, {
      width: box.w,
      height: box.h,
      ellipsis: true,
      align: box.align ?? 'left',
      lineGap: 1,
    });
}

/** Font standar Helvetica (WinAnsi): ganti karakter di luar Latin-1 agar tidak rusak. */
function sanitize(text: string): string {
  return text
    .replace(/[\u2192\u21D2]/g, '->')
    .replace(/[\u2264]/g, '<=')
    .replace(/[\u2265]/g, '>=')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, '');
}

function sectionTitle(doc: Doc, label: string, y: number) {
  boxText(doc, label, { x: M, y, w: CONTENT_W, h: 14, size: 11, bold: true, color: COBALT });
}

/** Logo PATRA vektor (identik dengan ikon di docs/pages/Report PDF.png & favicon.png). */
function drawLogo(doc: Doc, x: number, y: number, size: number) {
  const logoPath = resolveLogoPath();
  if (logoPath) {
    try {
      doc.image(logoPath, x, y, { fit: [size, size] });
      return;
    } catch {
      // jatuh ke logo vektor
    }
  }
  const s = size / 44;
  doc.save();
  // Batang kiri berbentuk J melengkung
  doc
    .lineCap('round')
    .lineJoin('round')
    .lineWidth(8.5 * s)
    .strokeColor(COBALT)
    .moveTo(x + 15 * s, y + 6 * s)
    .lineTo(x + 15 * s, y + 32 * s)
    .quadraticCurveTo(x + 15 * s, y + 39 * s, x + 7.5 * s, y + 39 * s)
    .stroke();
  // Siku kanan atas
  doc
    .lineCap('round')
    .lineJoin('round')
    .lineWidth(8.5 * s)
    .strokeColor(COBALT)
    .moveTo(x + 25.5 * s, y + 6 * s)
    .lineTo(x + 36.5 * s, y + 6 * s)
    .lineTo(x + 36.5 * s, y + 19.5 * s)
    .stroke();
  // Titik biru muda di tengah-kanan
  doc.circle(x + 26.5 * s, y + 23.5 * s, 4.4 * s).fill(LOGO_DOT);
  doc.restore();
}

/** Tabel 2 kolom bergaya Report PDF.png (kolom kiri #5C85C6 teks putih, kanan putih teks biru). */
function drawKeyValueTable(
  doc: Doc,
  y: number,
  rows: Array<{ label: string; value: string; boldValue?: boolean }>,
  rowH = 21,
  labelW = 152,
): number {
  const valW = CONTENT_W - labelW;
  rows.forEach((row, i) => {
    const ry = y + i * rowH;
    doc.rect(M, ry, labelW, rowH).fill(TABLE_LABEL_BG);
    doc.rect(M + labelW, ry, valW, rowH).fill('#FFFFFF');
    boxText(doc, row.label, {
      x: M + 12,
      y: ry + (rowH - 9.5) / 2,
      w: labelW - 20,
      h: 11,
      size: 9,
      color: '#FFFFFF',
    });
    boxText(doc, row.value, {
      x: M + labelW + 14,
      y: ry + (rowH - 9.5) / 2,
      w: valW - 22,
      h: 11,
      size: 9,
      bold: Boolean(row.boldValue),
      color: COBALT,
    });
  });

  const totalH = rows.length * rowH;
  doc.save().lineWidth(0.75).strokeColor(COBALT);
  doc.rect(M, y, CONTENT_W, totalH).stroke();
  doc.moveTo(M + labelW, y).lineTo(M + labelW, y + totalH).stroke();
  for (let i = 1; i < rows.length; i++) {
    const ly = y + i * rowH;
    doc.moveTo(M, ly).lineTo(M + CONTENT_W, ly).stroke();
  }
  doc.restore();
  return y + totalH;
}

function drawImageBox(
  doc: Doc,
  asset: PdfImageAsset,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  doc.rect(x, y, w, h).fill(CANVAS);
  if (asset.buffer) {
    try {
      // object-fit: contain (100% foto utuh tidak terpotong & tidak gepeng, dipusatkan di bingkai seragam)
      const pad = 4;
      doc.image(asset.buffer, x + pad, y + pad, {
        fit: [w - pad * 2, h - pad * 2],
        align: 'center',
        valign: 'center',
      });
      return;
    } catch {
      asset = { buffer: null, error: 'Format gambar tidak didukung' };
    }
  }
  boxText(doc, 'Gambar tidak tersedia', {
    x: x + 6,
    y: y + h / 2 - 6,
    w: w - 12,
    h: 11,
    size: 8,
    color: MUTED,
    align: 'center',
  });
}

function drawLinkButton(doc: Doc, label: string, url: string | null, x: number, y: number, w: number) {
  const h = 22;
  const valid = Boolean(url && /^https?:\/\//i.test(url));
  doc.save();
  doc
    .roundedRect(x, y, w, h, 4)
    .lineWidth(0.75)
    .fillAndStroke(valid ? '#EEF4FF' : CANVAS, valid ? COBALT : BORDER);
  doc
    .font('Helvetica-Bold')
    .fontSize(8.2)
    .fillColor(valid ? COBALT : MUTED)
    .text(valid ? label : 'Tautan foto tidak tersedia', x + 8, y + 6.5, {
      width: w - 16,
      height: 11,
      align: 'center',
      ellipsis: true,
      link: valid ? url! : undefined,
    });
  doc.restore();
}

function drawPageFooter(doc: Doc, ctx: BeritaAcaraContext, pageNum: number, totalPages: number) {
  boxText(
    doc,
    `PATRA | ${ctx.reportCode}  •  Dicetak: ${formatWib(ctx.printedAt)}  •  Halaman ${pageNum} dari ${totalPages}`,
    { x: M, y: PAGE_H - 32, w: CONTENT_W, h: 10, size: 7.5, color: MUTED, align: 'center' },
  );
}

/**
 * Menggambar Laporan Pelanggaran PKL lengkap (2 halaman A4) dengan gaya Report PDF.png:
 * - Halaman 1: Header + I. Identitas, II. Data Pelanggaran, III. Status Verifikasi & Penindakan, IV. Arahan Relokasi & Edukasi
 * - Halaman 2: V. Bukti Visual (Before & After + tombol tautan), VI. Jejak Audit, VII. Kolom Tanda Tangan Satpol PP & Suku Dinas
 */
export function renderBeritaAcaraPdf(
  ctx: BeritaAcaraContext,
  images: { before: PdfImageAsset; after: PdfImageAsset },
  out: Writable,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: M, bottom: 12, left: M, right: M },
      autoFirstPage: true,
      info: {
        Title: `Laporan Pelanggaran PKL ${ctx.reportCode}`,
        Author: 'PATRA - Pantauan Transparan Ruang Publik',
        Subject: 'Laporan Pelanggaran PKL & Berita Acara Penertiban',
      },
    });

    out.on('error', reject);
    out.on('finish', () => resolve());
    doc.on('error', reject);
    doc.pipe(out);

    // =========================================================================
    // HALAMAN 1: HEADER & DATA LENGKAP LAPORAN
    // =========================================================================
    boxText(doc, 'Laporan', { x: M, y: 46, w: 380, h: 32, size: 27, bold: true, color: COBALT });
    boxText(doc, 'Pelanggaran PKL', { x: M, y: 78, w: 380, h: 32, size: 27, bold: true, color: COBALT });
    drawLogo(doc, PAGE_W - M - 44, 50, 44);

    boxText(doc, `Dari: ${ctx.satpolAgencyName}`, { x: M, y: 122, w: CONTENT_W, h: 14, size: 10.5, color: COBALT });
    boxText(doc, `Kepada: ${ctx.umkmAgencyName}`, { x: M, y: 138, w: CONTENT_W, h: 14, size: 10.5, color: COBALT });

    doc
      .moveTo(M, 160)
      .lineTo(PAGE_W - M, 160)
      .lineWidth(1.1)
      .strokeColor(COBALT)
      .stroke();

    // ---------------- I. IDENTITAS LAPORAN ----------------
    let y = 178;
    sectionTitle(doc, 'I. Identitas Laporan', y);
    y = drawKeyValueTable(
      doc,
      y + 18,
      [
        { label: 'ID Pelanggaran', value: ctx.reportCode },
        { label: 'Wilayah / Kota', value: ctx.city },
        { label: 'Tanggal', value: formatWibDateOnly(ctx.createdAt) },
        { label: 'Waktu', value: formatWibTimeOnly(ctx.createdAt) },
      ],
      23,
      154,
    );

    // ---------------- II. DATA PELANGGARAN ----------------
    y += 16;
    sectionTitle(doc, 'II. Data Pelanggaran', y);
    const sourceLabel = `${ctx.source === 'AUTO_AI' ? 'Auto-Capture AI (1 FPS)' : 'Tangkapan Manual Petugas'}${
      ctx.isSimulationMode ? ' • Mode Simulasi' : ''
    }`;
    y = drawKeyValueTable(
      doc,
      y + 18,
      [
        { label: 'Lokasi (Alamat)', value: ctx.address },
        { label: 'Kamera CCTV', value: ctx.cameraName },
        { label: 'Zona Terlarang', value: ctx.zoneName ?? 'Di luar poligon zona terdaftar' },
        { label: 'Koordinat', value: `${ctx.lat.toFixed(6)}, ${ctx.lng.toFixed(6)}` },
        { label: 'Sumber Deteksi', value: sourceLabel },
      ],
      23,
      154,
    );

    // ---------------- III. STATUS VERIFIKASI & PENINDAKAN ----------------
    y += 16;
    sectionTitle(doc, 'III. Status Verifikasi & Penindakan', y);
    const aiConfidenceLabel =
      ctx.source === 'AUTO_AI' ? `${(ctx.maxConfidence * 100).toFixed(1)}%` : 'Tangkapan Manual';
    const responseBreakdown = `Pindah Mandiri: ${ctx.educatedPklCount}  |  Direlokasi: ${ctx.relocatedPklCount}  |  Penindakan: ${ctx.enforcedPklCount}`;
    y = drawKeyValueTable(
      doc,
      y + 18,
      [
        { label: 'Status', value: 'Tervalidasi (VALIDATED)', boldValue: true },
        { label: 'Keyakinan AI', value: aiConfidenceLabel },
        {
          label: 'Waktu Tindak & SLA',
          value: `${formatWib(ctx.actionSubmittedAt)}  (SLA: ${formatSlaDuration(ctx.createdAt, ctx.actionSubmittedAt)})`,
        },
        { label: 'Waktu Validasi', value: formatWib(ctx.validatedAt) },
        {
          label: 'Jumlah PKL (AI / Aktual)',
          value: `${ctx.detectedCount} (AI) / ${ctx.actualPklCount ?? '-'} Aktual`,
        },
        { label: 'Rincian Respons PKL', value: responseBreakdown },
        { label: 'Jenis Tindakan', value: ctx.actionType ? ACTION_TYPE_LABEL[ctx.actionType] : '-' },
      ],
      23,
      154,
    );

    // ---------------- IV. ARAHAN RELOKASI & CATATAN EDUKASI ----------------
    y += 16;
    sectionTitle(doc, 'IV. Arahan Relokasi & Catatan Edukasi', y);
    let relocationValue = ctx.relocationRequested
      ? 'Relokasi diajukan, menunggu penetapan Lokasi Binaan'
      : 'Tidak ada pengajuan relokasi pada laporan ini';
    let relocationAddress = '-';
    if (ctx.relocationAllocations.length > 1) {
      relocationValue = ctx.relocationAllocations
        .map((a) => `${a.relocationSiteName} (${a.allocatedCount} PKL)`)
        .join(', ');
      relocationAddress = ctx.relocationSite
        ? `${ctx.relocationSite.address} (${formatDistanceLabel(ctx.relocationSite.distanceMeters)})`
        : '-';
    } else if (ctx.relocationSite) {
      relocationValue = `${ctx.relocationSite.name} (${formatDistanceLabel(ctx.relocationSite.distanceMeters)})`;
      relocationAddress = `${ctx.relocationSite.address}${
        ctx.relocationSite.facilities.length ? `  |  Fasilitas: ${ctx.relocationSite.facilities.join(', ')}` : ''
      }`;
    }
    const relocRows = [
      { label: 'Lokasi Binaan', value: relocationValue },
      ...(ctx.relocationSite ? [{ label: 'Alamat & Fasilitas', value: relocationAddress }] : []),
      { label: 'Catatan Edukasi', value: ctx.educationNotes?.trim() || '-' },
    ];
    drawKeyValueTable(doc, y + 18, relocRows, 23, 154);

    drawPageFooter(doc, ctx, 1, 2);

    // =========================================================================
    // HALAMAN 2: BUKTI VISUAL, JEJAK AUDIT & PENGESAHAN TANDA TANGAN
    // =========================================================================
    doc.addPage({ size: 'A4', margins: { top: M, bottom: 12, left: M, right: M } });

    boxText(doc, `Laporan Pelanggaran PKL  •  ${ctx.reportCode}`, {
      x: M,
      y: 44,
      w: CONTENT_W - 60,
      h: 13,
      size: 9.5,
      bold: true,
      color: COBALT,
    });
    drawLogo(doc, PAGE_W - M - 24, 38, 24);
    doc
      .moveTo(M, 66)
      .lineTo(PAGE_W - M, 66)
      .lineWidth(1.0)
      .strokeColor(COBALT)
      .stroke();

    // ---------------- V. BUKTI VISUAL (BEFORE & AFTER) ----------------
    let y2 = 84;
    sectionTitle(doc, 'V. Bukti Visual (Before & After)', y2);
    y2 += 20;

    const gap = 19;
    const imgW = (CONTENT_W - gap) / 2;
    const imgH = 148;
    const leftX = M;
    const rightX = M + imgW + gap;

    // Label Before & After di atas masing-masing foto
    boxText(doc, 'BEFORE (Deteksi CCTV)', {
      x: leftX,
      y: y2,
      w: imgW,
      h: 12,
      size: 9,
      bold: true,
      color: COBALT,
    });
    boxText(doc, formatWib(ctx.createdAt), {
      x: leftX,
      y: y2 + 12,
      w: imgW,
      h: 10,
      size: 7.5,
      color: MUTED,
    });

    boxText(doc, 'AFTER (Penindakan Satpol PP)', {
      x: rightX,
      y: y2,
      w: imgW,
      h: 12,
      size: 9,
      bold: true,
      color: COBALT,
    });
    boxText(doc, formatWib(ctx.actionSubmittedAt), {
      x: rightX,
      y: y2 + 12,
      w: imgW,
      h: 10,
      size: 7.5,
      color: MUTED,
    });

    const photoY = y2 + 26;
    drawImageBox(doc, images.before, leftX, photoY, imgW, imgH);
    drawImageBox(doc, images.after, rightX, photoY, imgW, imgH);
    // Border tipis biru kobalt agar kedua foto tampak seragam & rapi
    doc.save().lineWidth(0.75).strokeColor(COBALT);
    doc.rect(leftX, photoY, imgW, imgH).stroke();
    doc.rect(rightX, photoY, imgW, imgH).stroke();
    doc.restore();

    const btnY = photoY + imgH + 7;
    drawLinkButton(doc, 'Buka Foto Before (Resolusi Asli) ->', ctx.beforeImageUrl, leftX, btnY, imgW);
    drawLinkButton(doc, 'Buka Foto After (Resolusi Asli) ->', ctx.afterImageUrl, rightX, btnY, imgW);

    // ---------------- VI. JEJAK AUDIT (AUDITLOG) ----------------
    y2 = btnY + 42;
    sectionTitle(doc, `VI. Jejak Audit (maks. ${MAX_AUDIT_ROWS} entri terbaru)`, y2);
    y2 += 18;

    const auditCols = [
      { label: 'Waktu (WIB)', w: 100 },
      { label: 'Aksi', w: 96 },
      { label: 'Pelaku', w: 118 },
      { label: 'Keterangan', w: CONTENT_W - 314 },
    ];
    const headH = 21;
    const rowH = 21;
    doc.rect(M, y2, CONTENT_W, headH).fill(TABLE_LABEL_BG);
    let cx = M;
    for (const col of auditCols) {
      boxText(doc, col.label, {
        x: cx + 7,
        y: y2 + 6,
        w: col.w - 12,
        h: 10,
        size: 8,
        bold: true,
        color: '#FFFFFF',
      });
      cx += col.w;
    }

    const auditRows = [...ctx.auditLogs]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(-MAX_AUDIT_ROWS);
    const bodyStartY = y2 + headH;
    if (auditRows.length === 0) {
      doc.rect(M, bodyStartY, CONTENT_W, rowH).fill('#FFFFFF');
      boxText(doc, 'Belum ada entri jejak audit.', {
        x: M + 8,
        y: bodyStartY + 6,
        w: CONTENT_W - 16,
        h: 10,
        size: 8,
        color: MUTED,
      });
    } else {
      auditRows.forEach((log, i) => {
        const ry = bodyStartY + i * rowH;
        doc.rect(M, ry, CONTENT_W, rowH).fill('#FFFFFF');
        const cells = [
          formatWib(log.createdAt),
          AUDIT_ACTION_LABEL[log.action] ?? log.action,
          log.actorName,
          log.note ?? '-',
        ];
        let x = M;
        cells.forEach((cell, ci) => {
          boxText(doc, cell, {
            x: x + 7,
            y: ry + 6,
            w: auditCols[ci]!.w - 12,
            h: 10,
            size: 7.8,
            color: COBALT,
          });
          x += auditCols[ci]!.w;
        });
      });
    }

    const auditCount = Math.max(auditRows.length, 1);
    const auditTotalH = headH + auditCount * rowH;
    doc.save().lineWidth(0.75).strokeColor(COBALT);
    doc.rect(M, y2, CONTENT_W, auditTotalH).stroke();
    let vx = M;
    const vLineBottom = auditRows.length > 0 ? y2 + auditTotalH : bodyStartY;
    for (let i = 0; i < auditCols.length - 1; i++) {
      vx += auditCols[i]!.w;
      doc.moveTo(vx, y2).lineTo(vx, vLineBottom).stroke();
    }
    for (let i = 0; i < auditCount; i++) {
      const ly = bodyStartY + i * rowH;
      doc.moveTo(M, ly).lineTo(M + CONTENT_W, ly).stroke();
    }
    doc.restore();

    // ---------------- VII. PENGESAHAN / TANDA TANGAN ----------------
    const sigY = 648;
    const sigW = 210;
    const sigCols: Array<{ title: string; agency: string; name: string; x: number }> = [
      {
        title: 'SATPOL PP',
        agency: ctx.satpolAgencyName,
        name: ctx.actionByUserName ?? '( .................................. )',
        x: M,
      },
      {
        title: 'Suku Dinas / Dinas PPKUKM',
        agency: ctx.umkmAgencyName,
        name: ctx.validatedByUserName ?? '( .................................. )',
        x: PAGE_W - M - sigW,
      },
    ];

    for (const col of sigCols) {
      boxText(doc, col.title, {
        x: col.x,
        y: sigY,
        w: sigW,
        h: 13,
        size: 10,
        bold: true,
        color: COBALT,
        align: 'center',
      });
      boxText(doc, col.agency, {
        x: col.x,
        y: sigY + 14,
        w: sigW,
        h: 11,
        size: 8,
        color: MUTED,
        align: 'center',
      });
      doc
        .moveTo(col.x + 14, sigY + 84)
        .lineTo(col.x + sigW - 14, sigY + 84)
        .lineWidth(0.8)
        .strokeColor(COBALT)
        .stroke();
      boxText(doc, col.name, {
        x: col.x,
        y: sigY + 90,
        w: sigW,
        h: 13,
        size: 9,
        bold: true,
        color: COBALT,
        align: 'center',
      });
    }

    drawPageFooter(doc, ctx, 2, 2);

    doc.end();
  });
}

// ---------------------------------------------------------------------------
// Service: kontrol akses + persiapan konteks SEBELUM header response dikirim
// ---------------------------------------------------------------------------
export interface PdfServiceDeps {
  repo?: Pick<ReportRepositoryPort, 'findPdfContextById'>;
  fetchImage?: ImageFetcher;
  now?: () => Date;
  imageTimeoutMs?: number;
}

export function createPdfBeritaAcaraService(deps: PdfServiceDeps = {}) {
  const repo = deps.repo ?? ReportRepository;
  const fetchImage = deps.fetchImage ?? fetchEvidenceImage;
  const getNow = deps.now ?? (() => new Date());
  const timeoutMs = deps.imageTimeoutMs ?? PDF_IMAGE_TIMEOUT_MS;

  return {
    /**
     * Memvalidasi akses & status, lalu mengembalikan fungsi `render(out)`.
     * Error (404/403/409) dilempar di sini agar errorHandler tetap mengirim JSON standar.
     */
    async prepare(
      user: JwtUserPayload,
      id: string,
    ): Promise<{ filename: string; render: (out: Writable) => Promise<void> }> {
      const record = await repo.findPdfContextById(id);
      if (!record) {
        throw new AppError(404, 'REPORT_NOT_FOUND', 'Laporan pelanggaran tidak ditemukan.');
      }
      assertRegionAccess(user, record.regionId);
      assertDistrictAccess(user, record.cameraDistrict, 'laporan pelanggaran');
      if (record.status !== 'VALIDATED') {
        throw new AppError(
          409,
          'REPORT_NOT_VALIDATED',
          'Berita Acara PDF hanya tersedia untuk laporan yang sudah tervalidasi.',
        );
      }

      const ctx = buildBeritaAcaraContext(record, getNow());
      // Promise.allSettled + timeout: kegagalan gambar TIDAK menggagalkan PDF (tetap 200).
      const [beforeRes, afterRes] = await Promise.allSettled([
        fetchImage(ctx.beforeImageUrl, timeoutMs),
        fetchImage(ctx.afterImageUrl, timeoutMs),
      ]);
      const toAsset = (r: PromiseSettledResult<PdfImageAsset>): PdfImageAsset =>
        r.status === 'fulfilled' ? r.value : { buffer: null, error: 'Gagal mengunduh' };
      const images = { before: toAsset(beforeRes), after: toAsset(afterRes) };

      return {
        filename: `Berita-Acara-${ctx.reportCode}.pdf`,
        render: (out) => renderBeritaAcaraPdf(ctx, images, out),
      };
    },
  };
}

export const PdfBeritaAcaraService = createPdfBeritaAcaraService();
export default PdfBeritaAcaraService;

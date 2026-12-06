import { jsPDF } from 'jspdf';
import type { DinasAnalyticsData } from '@/types/dinas';

// Gaya mengikuti Laporan Pelanggaran PKL (BE-Patra pdfBeritaAcara.service.ts):
// judul + logo cobalt, tabel kolom label biru, bagian bernomor romawi, footer halaman.
const COBALT = '#1040A0';
const TABLE_LABEL_BG = '#5C85C6';
const LOGO_DOT = '#7FA3D8';
const CANVAS = '#F4F7FC';
const MUTED = '#5B6478';
const BORDER = '#D5DEEE';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 56;
const CONTENT_W = PAGE_W - M * 2;
const BOTTOM = PAGE_H - 56;

const MONTHS_FULL = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export interface AnalyticsPdfOptions {
  agencyName: string;
  city: string;
  printedAt?: Date;
}

function wib(date: Date) {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000);
}
const pad2 = (n: number) => String(n).padStart(2, '0');

function fmtDate(date: Date): string {
  const d = wib(date);
  return `${d.getUTCDate()} ${MONTHS_FULL[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
function fmtDateTime(date: Date): string {
  const d = wib(date);
  return `${fmtDate(date)}, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} WIB`;
}
function fmtIsoShort(iso: string): string {
  const [y, m, d] = iso.split('-').map((v) => Number.parseInt(v, 10));
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS_FULL[m - 1].slice(0, 3)} ${y}`;
}
function fmtSla(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return '-';
  const r = Math.round(minutes);
  if (r < 60) return `${r} menit`;
  const h = Math.floor(r / 60);
  const mm = r % 60;
  return mm === 0 ? `${h} jam` : `${h} jam ${mm} menit`;
}
function fmtPct(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '-' : `${v.toFixed(1)}%`;
}

/** Font standar Helvetica (WinAnsi): buang karakter di luar Latin-1. */
function clean(text: string): string {
  return text
    .replace(/[\u2192\u21D2]/g, '->')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, '');
}

export function buildAnalyticsPdf(data: DinasAnalyticsData, opts: AnalyticsPdfOptions): jsPDF {
  const printedAt = opts.printedAt ?? new Date();
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  doc.setProperties({
    title: `Laporan Dasbor Analitik ${opts.agencyName}`,
    author: 'PATRA - Pantauan Transparan Ruang Publik',
    subject: 'Ringkasan Dasbor Analitik Dinas',
  });

  const setColor = (hex: string, kind: 'text' | 'fill' | 'draw') => {
    if (kind === 'text') doc.setTextColor(hex);
    else if (kind === 'fill') doc.setFillColor(hex);
    else doc.setDrawColor(hex);
  };

  const text = (
    value: string,
    x: number,
    y: number,
    o: { size?: number; bold?: boolean; color?: string; align?: 'left' | 'center' | 'right'; maxW?: number } = {},
  ) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size ?? 9);
    setColor(o.color ?? COBALT, 'text');
    let out = clean(value);
    if (o.maxW) {
      const lines = doc.splitTextToSize(out, o.maxW) as string[];
      if (lines.length > 1) out = `${lines[0].trimEnd().slice(0, -2)}...`;
    }
    doc.text(out, x, y, { align: o.align ?? 'left', baseline: 'alphabetic' });
  };

  const drawLogo = (x: number, y: number, size: number) => {
    const s = size / 44;
    doc.setLineCap('round');
    doc.setLineJoin('round');
    doc.setLineWidth(8.5 * s);
    setColor(COBALT, 'draw');
    doc.lines(
      [[0, 26 * s], [0, 4.67 * s, -2.5 * s, 7 * s, -7.5 * s, 7 * s]],
      x + 15 * s,
      y + 6 * s,
      [1, 1],
      'S',
      false,
    );
    doc.lines([[11 * s, 0], [0, 13.5 * s]], x + 25.5 * s, y + 6 * s, [1, 1], 'S', false);
    setColor(LOGO_DOT, 'fill');
    doc.circle(x + 26.5 * s, y + 23.5 * s, 4.4 * s, 'F');
    doc.setLineWidth(1);
    doc.setLineCap('butt');
  };

  let y = 0;

  const ensure = (h: number) => {
    if (y + h > BOTTOM) {
      doc.addPage();
      y = M;
    }
  };

  const sectionTitle = (label: string) => {
    ensure(60);
    text(label, M, y + 10, { size: 11, bold: true });
    y += 18;
  };

  const keyValueTable = (rows: Array<{ label: string; value: string; bold?: boolean }>, rowH = 23, labelW = 170) => {
    ensure(rows.length * rowH + 8);
    const valW = CONTENT_W - labelW;
    rows.forEach((row, i) => {
      const ry = y + i * rowH;
      setColor(TABLE_LABEL_BG, 'fill');
      doc.rect(M, ry, labelW, rowH, 'F');
      setColor('#FFFFFF', 'fill');
      doc.rect(M + labelW, ry, valW, rowH, 'F');
      text(row.label, M + 12, ry + rowH / 2 + 3, { color: '#FFFFFF', maxW: labelW - 20 });
      text(row.value, M + labelW + 14, ry + rowH / 2 + 3, { bold: row.bold, maxW: valW - 22 });
    });
    const totalH = rows.length * rowH;
    doc.setLineWidth(0.75);
    setColor(COBALT, 'draw');
    doc.rect(M, y, CONTENT_W, totalH, 'S');
    doc.line(M + labelW, y, M + labelW, y + totalH);
    for (let i = 1; i < rows.length; i++) doc.line(M, y + i * rowH, M + CONTENT_W, y + i * rowH);
    y += totalH + 16;
  };

  /** Tabel multi-kolom: header cobalt, baris selang-seling. colW dalam bobot relatif. */
  const gridTable = (
    headers: string[],
    rows: string[][],
    weights: number[],
    aligns: Array<'left' | 'center' | 'right'>,
    rowH = 20,
  ) => {
    const sum = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / sum) * CONTENT_W);
    const drawHeader = () => {
      setColor(COBALT, 'fill');
      doc.rect(M, y, CONTENT_W, rowH + 4, 'F');
      let x = M;
      headers.forEach((h, i) => {
        const tx = aligns[i] === 'left' ? x + 8 : aligns[i] === 'center' ? x + widths[i] / 2 : x + widths[i] - 8;
        text(h, tx, y + (rowH + 4) / 2 + 3, { size: 8, bold: true, color: '#FFFFFF', align: aligns[i], maxW: widths[i] - 12 });
        x += widths[i];
      });
      y += rowH + 4;
    };
    ensure(rowH * 3);
    drawHeader();
    rows.forEach((row, r) => {
      if (y + rowH > BOTTOM) {
        doc.addPage();
        y = M;
        drawHeader();
      }
      if (r % 2 === 0) {
        setColor(CANVAS, 'fill');
        doc.rect(M, y, CONTENT_W, rowH, 'F');
      }
      let x = M;
      row.forEach((cell, i) => {
        const tx = aligns[i] === 'left' ? x + 8 : aligns[i] === 'center' ? x + widths[i] / 2 : x + widths[i] - 8;
        text(cell, tx, y + rowH / 2 + 3, { size: 8.5, align: aligns[i], maxW: widths[i] - 14 });
        x += widths[i];
      });
      setColor(BORDER, 'draw');
      doc.setLineWidth(0.5);
      doc.line(M, y + rowH, M + CONTENT_W, y + rowH);
      y += rowH;
    });
    y += 16;
  };

  const barChart = (
    items: Array<{ label: string; value: number }>,
    height = 90,
    labelEvery = 1,
  ) => {
    ensure(height + 36);
    const max = Math.max(1, ...items.map((i) => i.value));
    setColor(CANVAS, 'fill');
    doc.rect(M, y, CONTENT_W, height + 28, 'F');
    const innerX = M + 12;
    const innerW = CONTENT_W - 24;
    const gap = 3;
    const bw = (innerW - gap * (items.length - 1)) / items.length;
    const base = y + height + 4;
    items.forEach((it, i) => {
      const bh = it.value > 0 ? Math.max(2, (it.value / max) * (height - 18)) : 1;
      const bx = innerX + i * (bw + gap);
      setColor(it.value === max && max > 0 ? COBALT : '#9DB9E6', 'fill');
      doc.rect(bx, base - bh, bw, bh, 'F');
      if (it.value > 0 && items.length <= 24) {
        text(String(it.value), bx + bw / 2, base - bh - 3, { size: 6.5, align: 'center', color: COBALT });
      }
      if (i % labelEvery === 0) {
        text(it.label, bx + bw / 2, base + 11, { size: 6.5, align: 'center', color: MUTED });
      }
    });
    y += height + 28 + 16;
  };

  // ======================= HEADER =======================
  y = 46;
  text('Laporan', M, y + 22, { size: 27, bold: true });
  text('Dasbor Analitik', M, y + 54, { size: 27, bold: true });
  drawLogo(PAGE_W - M - 44, 50, 44);
  text(`Instansi: ${opts.agencyName}`, M, 134, { size: 10.5 });
  text(`Wilayah: ${opts.city}  |  Periode: 30 hari terakhir`, M, 150, { size: 10.5 });
  setColor(COBALT, 'draw');
  doc.setLineWidth(1.1);
  doc.line(M, 162, PAGE_W - M, 162);
  y = 182;

  // ======================= I. IDENTITAS DOKUMEN =======================
  sectionTitle('I. Identitas Dokumen');
  keyValueTable([
    { label: 'Nomor Dokumen', value: `ANL/${pad2(wib(printedAt).getUTCMonth() + 1)}/${wib(printedAt).getUTCFullYear()}/${opts.city.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}` },
    { label: 'Tanggal Cetak', value: fmtDateTime(printedAt) },
    { label: 'Sumber Data', value: 'Sistem PATRA (laporan CCTV & petugas lapangan)' },
    { label: 'Cakupan', value: `${opts.agencyName} - ${opts.city}` },
  ]);

  // ======================= II. INDIKATOR KINERJA UTAMA =======================
  sectionTitle('II. Indikator Kinerja Utama');
  keyValueTable([
    { label: 'Total Laporan Masuk', value: `${data.kpi.totalIncomingReports} laporan`, bold: true },
    { label: 'Tingkat Validasi', value: fmtPct(data.kpi.validatedPercent), bold: true },
    { label: 'Rata-rata SLA Respons', value: fmtSla(data.kpi.avgResponseSlaMinutes), bold: true },
    { label: 'Arahan Relokasi', value: `${data.kpi.totalRelocationDirected} penetapan`, bold: true },
  ]);

  // ======================= III. REKAP PENANGANAN PKL =======================
  sectionTitle('III. Rekap Hasil Penanganan PKL (Laporan Tervalidasi)');
  keyValueTable([
    { label: 'Total PKL Aktual', value: `${data.actionSummary.totalActualPkl} pedagang` },
    { label: 'Pindah Mandiri', value: `${data.actionSummary.educatedPklTotal} pedagang` },
    { label: 'Direlokasikan', value: `${data.actionSummary.relocatedPklTotal} pedagang` },
    { label: 'Penindakan Lanjutan', value: `${data.actionSummary.enforcedPklTotal} pedagang` },
  ]);

  // ======================= IV. KAPASITAS LOKASI BINAAN =======================
  const cap = data.capacityOverview;
  sectionTitle('IV. Kapasitas Lokasi Binaan');
  keyValueTable([
    { label: 'Jumlah Lokasi Binaan', value: `${cap.totalSites} lokasi` },
    { label: 'Kapasitas Maksimum', value: `${cap.totalMaxCapacity} lapak` },
    { label: 'Terisi / Menunggu', value: `${cap.totalOccupiedCapacity} terisi  |  ${cap.totalPendingCapacity} menunggu` },
    { label: 'Tersedia', value: `${cap.totalAvailableCapacity} lapak`, bold: true },
    { label: 'Hampir Penuh / Penuh', value: `${cap.nearFullSitesCount} lokasi  /  ${cap.fullSitesCount} lokasi` },
    { label: 'PKL Belum Tertampung', value: `${cap.unaccommodatedPklTotal} pedagang` },
  ]);

  // ======================= V. TREN 30 HARI =======================
  sectionTitle('V. Tren Laporan 30 Hari');
  const trend = data.dailyTrend;
  if (trend.length > 0) {
    const total = trend.reduce((s, d) => s + d.count, 0);
    const top = trend.reduce((a, b) => (b.count > a.count ? b : a), trend[0]);
    keyValueTable([
      { label: 'Total Laporan Periode', value: `${total} laporan` },
      { label: 'Rata-rata per Hari', value: `${(total / trend.length).toFixed(1)} laporan` },
      { label: 'Hari Tertinggi', value: `${fmtIsoShort(top.date)} (${top.count} laporan)` },
    ]);
    barChart(
      trend.map((d) => ({ label: d.date.slice(8, 10), value: d.count })),
      90,
      trend.length > 16 ? 2 : 1,
    );
  } else {
    text('Belum ada data tren pada periode ini.', M, y + 10, { color: MUTED });
    y += 28;
  }

  // ======================= VI. DISTRIBUSI JAM RAWAN =======================
  sectionTitle('VI. Distribusi Jam Rawan (WIB)');
  const peak = data.peakHoursWib;
  if (peak.length > 0 && peak.some((p) => p.count > 0)) {
    const top = peak.reduce((a, b) => (b.count > a.count ? b : a), peak[0]);
    keyValueTable([{ label: 'Jam Puncak', value: `Pukul ${top.label} WIB (${top.count} kejadian)`, bold: true }]);
    barChart(peak.map((p) => ({ label: p.label.slice(0, 2), value: p.count })), 90, 1);
  } else {
    text('Belum ada data jam rawan pada periode ini.', M, y + 10, { color: MUTED });
    y += 28;
  }

  // ======================= VII. RUAS JALAN PALING RAWAN =======================
  sectionTitle(`VII. ${data.topHotspotStreets.length || 5} Ruas Jalan Paling Rawan`);
  if (data.topHotspotStreets.length > 0) {
    gridTable(
      ['No', 'Ruas Jalan', 'Laporan', 'Tervalidasi'],
      data.topHotspotStreets.map((s, i) => [String(i + 1), s.address, String(s.count), String(s.validatedCount)]),
      [0.6, 7, 1.4, 1.6],
      ['center', 'left', 'center', 'center'],
      22,
    );
  } else {
    text('Belum ada data agregasi ruas jalan.', M, y + 10, { color: MUTED });
    y += 28;
  }

  // ======================= VIII. KINERJA REGU =======================
  sectionTitle('VIII. Kinerja Regu Lapangan');
  if (data.teamPerformance.length > 0) {
    gridTable(
      ['Regu', 'Total', 'Perlu Tindak', 'Menunggu', 'Revisi', 'Valid', 'SLA', 'Rev. %'],
      data.teamPerformance.map((t) => [
        t.teamName,
        String(t.totalReports),
        String(t.needActionCount),
        String(t.pendingValidationCount),
        String(t.needsRevisionCount),
        String(t.validatedCount),
        fmtSla(t.avgResponseSlaMinutes),
        fmtPct(t.revisionRatePercent),
      ]),
      [3, 1, 1.5, 1.4, 1.1, 1.1, 2, 1.3],
      ['left', 'center', 'center', 'center', 'center', 'center', 'center', 'center'],
      22,
    );
  } else {
    text('Belum ada data kinerja regu.', M, y + 10, { color: MUTED });
    y += 28;
  }

  // ======================= IX. PENGESAHAN =======================
  ensure(150);
  sectionTitle('IX. Pengesahan');
  const sigW = 210;
  text(`${opts.city}, ${fmtDate(printedAt)}`, M, y + 8, { size: 9 });
  text('Mengetahui,', M, y + 22, { size: 9 });
  text(`Kepala ${opts.agencyName}`, M, y + 35, { size: 9, bold: true, maxW: CONTENT_W });
  setColor(COBALT, 'draw');
  doc.setLineWidth(0.75);
  doc.line(M, y + 100, M + sigW, y + 100);
  text('Nama & NIP', M, y + 112, { size: 8, color: MUTED });
  y += 125;

  // ======================= FOOTER =======================
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    text(
      `PATRA | Dasbor Analitik ${opts.city}  •  Dicetak: ${fmtDateTime(printedAt)}  •  Halaman ${p} dari ${total}`,
      PAGE_W / 2,
      PAGE_H - 32,
      { size: 7.5, color: MUTED, align: 'center' },
    );
  }

  return doc;
}

export function downloadAnalyticsPdf(
  data: DinasAnalyticsData,
  opts: AnalyticsPdfOptions & { filename: string },
): void {
  buildAnalyticsPdf(data, opts).save(opts.filename);
}

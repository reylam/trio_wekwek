import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { reportApi } from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import {
  SatpolConcernedOfficerSvg,
  SatpolHappyOfficerSvg,
} from '@/components/reports/SatpolIllustrations';
import PhotoLightboxModal from '@/components/ui/PhotoLightboxModal';
import { useToast } from '@/components/ui/Toast';
import { compressImageToJpeg } from '@/lib/imageCompress';
import { ApiError } from '@/lib/apiClient';
import { getUserScopeKey } from '@/lib/capacityHelpers';
import {
  AUDIT_ACTION_LABELS,
  ENFORCEMENT_ACTION_LABELS,
  formatWibDateTime,
  RELOCATION_MATCH_META,
  REPORT_STATUS_META,
} from '@/lib/formatters';
import {
  buildAutoRelocationAllocations,
  buildGoogleMapsRouteUrl,
  computePklResponseSummary,
  validateRelocationAllocationSelection,
} from '@/lib/reportHelpers';
import type {
  AiDetectedBoxDto,
  AiVerificationSummaryDto,
  NearestRelocationSiteDto,
  ViolationReportDetailDto,
} from '@/types';
import { cn } from '@/lib/utils';

type SubmissionView = 'form' | 'success' | 'error';

export default function ReportDetailPage() {
  const { reportId } = useParams<{ reportId: string }>();
  const { user } = useAuth();
  const scopeKey = getUserScopeKey(user);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [afterPreviewUrl, setAfterPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [educatedPklCount, setEducatedPklCount] = useState<string>('1');
  const [relocatedPklCount, setRelocatedPklCount] = useState<string>('0');
  const [enforcedPklCount, setEnforcedPklCount] = useState<string>('0');
  const [educationNotes, setEducationNotes] = useState('');
  const [siteAllocations, setSiteAllocations] = useState<Record<string, number>>({});
  const [hasManualSiteSelection, setHasManualSiteSelection] = useState(false);
  const sitesRailRef = useRef<HTMLDivElement | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);

  const [submissionView, setSubmissionView] = useState<SubmissionView>('form');
  const [lastSubmittedReport, setLastSubmittedReport] =
    useState<ViolationReportDetailDto | null>(null);
  const [lastErrorMessage, setLastErrorMessage] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    title: string;
  } | null>(null);

  const reportQuery = useQuery({
    queryKey: ['reports', 'detail', scopeKey, reportId],
    queryFn: () => reportApi.getById(reportId!),
    enabled: Boolean(reportId),
  });

  const report = reportQuery.data;

  const candidateSites: NearestRelocationSiteDto[] = useMemo(() => {
    if (!report) return [];
    if (report.availableRelocationSites && report.availableRelocationSites.length > 0) {
      return report.availableRelocationSites;
    }
    return report.nearestRelocationSites ?? [];
  }, [report]);

  // Prefill form dari data laporan (hanya saat report.id berubah agar input tidak tertimpa)
  useEffect(() => {
    if (!report) return;
    const savedEdu = report.educatedPklCount ?? 0;
    const savedRel = report.relocatedPklCount ?? 0;
    const savedEnf = report.enforcedPklCount ?? 0;
    let initialRel = 0;

    if (savedEdu + savedRel + savedEnf > 0) {
      setEducatedPklCount(String(savedEdu));
      setRelocatedPklCount(String(savedRel));
      setEnforcedPklCount(String(savedEnf));
      initialRel = savedRel;
    } else {
      const baseTotal = Math.max(0, report.actualPklCount ?? report.detectedCount);
      if (report.actionType === 'RELOCATION_ASSISTANCE' || report.relocationRequested) {
        setEducatedPklCount('0');
        setRelocatedPklCount(String(baseTotal));
        setEnforcedPklCount('0');
        initialRel = baseTotal;
      } else if (report.actionType === 'ADMINISTRATIVE_ACTION') {
        setEducatedPklCount('0');
        setRelocatedPklCount('0');
        setEnforcedPklCount(String(baseTotal));
      } else {
        setEducatedPklCount(String(baseTotal));
        setRelocatedPklCount('0');
        setEnforcedPklCount('0');
      }
    }

    const allSites =
      report.availableRelocationSites && report.availableRelocationSites.length > 0
        ? report.availableRelocationSites
        : report.nearestRelocationSites;

    if (initialRel > 0) {
      if (report.relocationAllocations.length > 0) {
        const prefilled: Record<string, number> = {};
        for (const alloc of report.relocationAllocations) {
          prefilled[alloc.relocationSiteId] = alloc.allocatedCount;
        }
        setSiteAllocations(prefilled);
        setHasManualSiteSelection(report.relocationAllocations.some((a) => !a.isRecommended));
      } else {
        setSiteAllocations(buildAutoRelocationAllocations(initialRel, allSites));
        setHasManualSiteSelection(false);
      }
    } else {
      setSiteAllocations({});
      setHasManualSiteSelection(false);
    }

    if (report.educationNotes) setEducationNotes(report.educationNotes);
  }, [report?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (afterPreviewUrl) URL.revokeObjectURL(afterPreviewUrl);
    };
  }, [afterPreviewUrl]);

  const parseCountField = (raw: string): number => {
    if (raw.trim() === '') return 0;
    if (!/^-?\d+$/.test(raw.trim())) return Number.NaN;
    return Number.parseInt(raw.trim(), 10);
  };

  const responseSummary = computePklResponseSummary({
    educated: parseCountField(educatedPklCount),
    relocated: parseCountField(relocatedPklCount),
    enforced: parseCountField(enforcedPklCount),
  });

  type PklResponseCategory = 'educated' | 'relocated' | 'enforced';

  const getCategoryValue = (category: PklResponseCategory): number => {
    const raw =
      category === 'educated'
        ? educatedPklCount
        : category === 'relocated'
          ? relocatedPklCount
          : enforcedPklCount;
    const parsed = parseCountField(raw);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  };

  const handleStepResponseCount = (category: PklResponseCategory, delta: number) => {
    setFormError(null);
    const next = Math.max(0, Math.min(200, getCategoryValue(category) + delta));
    if (category === 'educated') setEducatedPklCount(String(next));
    else if (category === 'relocated') setRelocatedPklCount(String(next));
    else setEnforcedPklCount(String(next));
  };

  const handleSetSingleResponseCategory = (category: PklResponseCategory) => {
    setFormError(null);
    const base = Math.max(
      1,
      responseSummary.totalActual > 0
        ? responseSummary.totalActual
        : (report?.detectedCount ?? 1),
    );
    setEducatedPklCount(category === 'educated' ? String(base) : '0');
    setRelocatedPklCount(category === 'relocated' ? String(base) : '0');
    setEnforcedPklCount(category === 'enforced' ? String(base) : '0');
  };

  // Sinkronkan rekomendasi otomatis lokasi binaan saat jumlah PKL direlokasi berubah
  useEffect(() => {
    if (responseSummary.relocated <= 0) {
      setSiteAllocations({});
      setHasManualSiteSelection(false);
      return;
    }
    if (!hasManualSiteSelection) {
      setSiteAllocations(
        buildAutoRelocationAllocations(responseSummary.relocated, candidateSites),
      );
      return;
    }
    setSiteAllocations((prev) => {
      const currentTotal = Object.values(prev).reduce((sum, n) => sum + (n || 0), 0);
      if (currentTotal <= responseSummary.relocated) return prev;
      return buildAutoRelocationAllocations(responseSummary.relocated, candidateSites);
    });
  }, [responseSummary.relocated, candidateSites, hasManualSiteSelection]);

  const relocationValidation = useMemo(
    () =>
      validateRelocationAllocationSelection(
        responseSummary.relocated,
        siteAllocations,
        candidateSites,
      ),
    [responseSummary.relocated, siteAllocations, candidateSites],
  );

  const handleQuickSelectSite = (site: NearestRelocationSiteDto) => {
    const maxSlot = Math.max(0, site.availableCapacity);
    if (maxSlot <= 0) return;

    setFormError(null);
    setHasManualSiteSelection(true);

    let targetRel = responseSummary.relocated;
    if (targetRel <= 0) {
      const fallbackTotal = Math.max(
        1,
        responseSummary.totalActual > 0
          ? responseSummary.totalActual
          : (report?.detectedCount ?? 1),
      );
      if (responseSummary.educated > 0 && responseSummary.enforced === 0) {
        setEducatedPklCount('0');
        setRelocatedPklCount(String(fallbackTotal));
        targetRel = fallbackTotal;
      } else {
        setRelocatedPklCount('1');
        targetRel = 1;
      }
    }

    const primaryTake = Math.min(targetRel, maxSlot);
    const next: Record<string, number> = { [site.id]: primaryTake };
    let remaining = targetRel - primaryTake;

    if (remaining > 0) {
      for (const other of candidateSites) {
        if (other.id === site.id || remaining <= 0) continue;
        const otherCap = Math.max(0, other.effectiveAvailableCapacity);
        if (otherCap <= 0) continue;
        const take = Math.min(remaining, otherCap);
        next[other.id] = take;
        remaining -= take;
      }
    }

    setSiteAllocations(next);
  };

  const handleAdjustSiteSlot = (site: NearestRelocationSiteDto, rawNext: number) => {
    setFormError(null);
    setHasManualSiteSelection(true);
    const maxSlot = Math.max(0, Math.min(site.availableCapacity, responseSummary.relocated));
    const clamped = Math.max(0, Math.min(maxSlot, Math.trunc(rawNext || 0)));
    setSiteAllocations((prev) => {
      const next = { ...prev };
      if (clamped <= 0) {
        delete next[site.id];
      } else {
        next[site.id] = clamped;
      }
      return next;
    });
  };

  const handleResetRecommendedSites = () => {
    setFormError(null);
    setHasManualSiteSelection(false);
    setSiteAllocations(
      buildAutoRelocationAllocations(responseSummary.relocated, candidateSites),
    );
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!reportId || !afterFile) {
        throw new Error('Foto bukti After wajib diunggah.');
      }
      if (responseSummary.hasInvalidInput) {
        throw new Error('Jumlah PKL pada tiap respons harus berupa bilangan bulat 0 atau lebih.');
      }
      if (responseSummary.relocated > 0 && relocationValidation.error) {
        throw new Error(relocationValidation.error);
      }
      return reportApi.submitAction(
        reportId,
        {
          educatedPklCount: responseSummary.educated,
          relocatedPklCount: responseSummary.relocated,
          enforcedPklCount: responseSummary.enforced,
          actionType: responseSummary.primaryActionType,
          actualPklCount: responseSummary.totalActual,
          educationNotes: educationNotes.trim(),
          relocationRequested: responseSummary.relocationRequested,
          ...(responseSummary.relocated > 0 && relocationValidation.allocations.length > 0
            ? { allocations: relocationValidation.allocations }
            : {}),
        },
        afterFile,
      );
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['reports', 'detail', scopeKey, reportId], updated);
      void queryClient.invalidateQueries({ queryKey: ['reports'] });
      void queryClient.invalidateQueries({ queryKey: ['cctv'] });
      void queryClient.invalidateQueries({ queryKey: ['dinas'] });
      void queryClient.invalidateQueries({ queryKey: ['relocation-sites'] });
      setFormError(null);
      setLastErrorMessage(null);
      setLastSubmittedReport(updated);
      setAfterFile(null);
      setSubmissionView('success');
      pushToast({
        variant: 'success',
        title: 'Hasil penindakan berhasil dikirim',
        description: 'Laporan kini menunggu validasi dari Dinas UMKM.',
      });
    },
    onError: (err) => {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mengirim laporan tindak lanjut. Periksa koneksi Anda dan coba lagi.';
      setLastErrorMessage(msg);
      if (err instanceof ApiError && err.status === 409) {
        void reportQuery.refetch();
      }
      setSubmissionView('error');
    },
  });

  const processSelectedFile = async (raw: File | undefined) => {
    if (!raw) return;
    setFormError(null);
    setIsCompressing(true);
    try {
      const compressed = await compressImageToJpeg(raw, {
        maxBytes: 1.5 * 1024 * 1024,
        filename: `after-${report?.reportCode ?? Date.now()}.jpg`,
      });
      if (compressed.size > 4 * 1024 * 1024) {
        setFormError('Ukuran foto setelah kompresi masih melebihi 4 MB.');
        return;
      }
      if (afterPreviewUrl) URL.revokeObjectURL(afterPreviewUrl);
      setAfterFile(compressed);
      setAfterPreviewUrl(URL.createObjectURL(compressed));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal memproses foto.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    await processSelectedFile(e.target.files?.[0]);
  };

  const handleDrop = async (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    await processSelectedFile(e.dataTransfer.files?.[0]);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!afterFile) {
      setFormError('Mohon ambil atau pilih Foto Bukti After terlebih dahulu.');
      return;
    }
    if (responseSummary.hasInvalidInput) {
      setFormError('Jumlah PKL pada setiap kategori respons harus berupa bilangan bulat ≥ 0.');
      return;
    }
    if (responseSummary.relocated > 0 && relocationValidation.error) {
      setFormError(relocationValidation.error);
      return;
    }
    if (educationNotes.trim().length < 5) {
      setFormError('Catatan edukasi/lapangan wajib diisi minimal 5 karakter.');
      return;
    }

    submitMutation.mutate();
  };

  // ============================================================================
  // TAMPILAN HASIL: SUBMISSION SUCCESS (Sesuai Sumbit Form (Berhasil).png)
  // ============================================================================
  if (submissionView === 'success' && lastSubmittedReport) {
    const evidenceUrl = lastSubmittedReport.afterImageUrl ?? afterPreviewUrl;
    return (
      <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center bg-[#EEF4FC] px-4 py-8 lg:min-h-screen">
        <div className="relative flex w-full max-w-4xl items-end justify-center">
          <SatpolHappyOfficerSvg className="pointer-events-none z-10 -mr-16 hidden h-[340px] w-[280px] shrink-0 lg:block" />

          <div className="relative z-0 w-full max-w-xl rounded-3xl bg-white px-6 py-8 text-center shadow-[0_18px_48px_-14px_rgba(4,63,165,0.2)] sm:px-10">
            {/* Ikon Centang + Konfeti */}
            <div className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#DCE8F8]">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-white shadow">
                <Check className="h-6 w-6 stroke-[3]" />
              </span>
              <span className="absolute -left-5 -top-2 h-2.5 w-2.5 rotate-12 rounded-sm bg-rose-500" />
              <span className="absolute -right-4 top-0 h-2.5 w-2.5 rounded-full bg-amber-400" />
              <span className="absolute -right-7 top-6 h-2 w-3 -rotate-45 rounded-sm bg-primary" />
              <span className="absolute -left-6 top-6 h-2 w-2 rounded-full bg-amber-400" />
            </div>

            <h1 className="mt-5 text-lg font-extrabold text-primary sm:text-xl">
              Success! Your action report and evidence have been submitted.
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Please check the summary below to review
            </p>

            {/* Ringkasan Pengiriman */}
            <div className="mt-5 max-h-60 overflow-y-auto rounded-2xl bg-[#E9F1FD] p-5 text-left text-xs">
              <dl className="grid grid-cols-1 gap-y-2.5 sm:grid-cols-12 sm:gap-x-3">
                <dt className="text-slate-400 sm:col-span-5">Report ID &amp; Status</dt>
                <dd className="font-semibold text-primary sm:col-span-7">
                  {lastSubmittedReport.reportCode} •{' '}
                  {REPORT_STATUS_META[lastSubmittedReport.status].shortLabel}
                </dd>

                <dt className="text-slate-400 sm:col-span-5">Ringkasan Tindak Lanjut</dt>
                <dd className="font-semibold text-primary sm:col-span-7">
                  {lastSubmittedReport.actionType
                    ? ENFORCEMENT_ACTION_LABELS[lastSubmittedReport.actionType]
                    : '-'}
                </dd>

                <dt className="text-slate-400 sm:col-span-5">Total PKL Aktual</dt>
                <dd className="font-semibold text-primary sm:col-span-7">
                  <div>{lastSubmittedReport.actualPklCount ?? 0} PKL</div>
                  <div className="mt-1 text-[11px] font-medium text-slate-500">
                    Mandiri: {lastSubmittedReport.educatedPklCount ?? 0} • Relokasi:{' '}
                    {lastSubmittedReport.relocatedPklCount ?? 0} • Penindakan:{' '}
                    {lastSubmittedReport.enforcedPklCount ?? 0}
                  </div>
                </dd>

                <dt className="text-slate-400 sm:col-span-5">Field Education Notes</dt>
                <dd className="leading-relaxed font-medium text-primary sm:col-span-7">
                  {lastSubmittedReport.educationNotes ?? '-'}
                </dd>

                <dt className="text-slate-400 sm:col-span-5">
                  Koordinasi Lokasi Binaan
                </dt>
                <dd className="font-semibold text-primary sm:col-span-7">
                  {lastSubmittedReport.relocationRequested ? (
                    <div>
                      <div>
                        Otomatis diteruskan ke Sudin PPKUKM (
                        {lastSubmittedReport.relocatedPklCount ?? 0} slot)
                      </div>
                      {lastSubmittedReport.relocationAllocations.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[11px] font-medium text-slate-600">
                          {lastSubmittedReport.relocationAllocations.map((alloc) => (
                            <li key={alloc.id}>
                              • {alloc.relocationSiteName} ({alloc.allocatedCount} PKL)
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                    'Tidak perlu alokasi lapak (0 relokasi)'
                  )}
                </dd>

                <dt className="text-slate-400 sm:col-span-5">Evidence</dt>
                <dd className="sm:col-span-7">
                  {evidenceUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxImage({
                          url: evidenceUrl,
                          title: `After Evidence • ${lastSubmittedReport.reportCode}`,
                        })
                      }
                      className="font-semibold text-primary underline underline-offset-2 hover:text-secondary"
                    >
                      Photo
                    </button>
                  ) : (
                    '-'
                  )}
                </dd>
              </dl>
            </div>

            <div className="mt-6 flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={() => navigate('/satpol/laporan')}
                className="inline-flex w-full max-w-xs items-center justify-center rounded-full bg-gradient-to-r from-[#043FA5] via-[#2B68C9] to-[#043FA5] px-6 py-2.5 text-xs font-bold text-white shadow-md transition hover:opacity-95"
              >
                Back to Laporan &amp; Tindakan
              </button>
              <button
                type="button"
                onClick={() => setSubmissionView('form')}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Lihat Laporan Details
              </button>
            </div>
          </div>
        </div>

        {lightboxImage && (
          <PhotoLightboxModal
            url={lightboxImage.url}
            title={lightboxImage.title}
            onClose={() => setLightboxImage(null)}
          />
        )}
      </div>
    );
  }

  // ============================================================================
  // TAMPILAN HASIL: SUBMISSION FAILED (Sesuai Sumbit Form (Gagal).png)
  // ============================================================================
  if (submissionView === 'error') {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] bg-[#EEF4FC] px-4 py-6 sm:px-8 lg:min-h-screen">
        <button
          type="button"
          onClick={() => navigate('/satpol/laporan')}
          className="inline-flex items-center gap-2 rounded-full bg-[#C7DDF7] px-4 py-2 text-xs font-bold text-primary transition hover:bg-primary hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Kembali ke Laporan & Tindakan</span>
        </button>

        <div className="mx-auto mt-10 flex max-w-4xl items-end justify-center">
          <div className="relative z-0 w-full max-w-lg rounded-3xl bg-white px-6 py-10 text-center shadow-[0_18px_48px_-14px_rgba(4,63,165,0.18)] sm:px-10">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-red-100">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#B91C1C] text-white">
                <X className="h-6 w-6 stroke-[3]" />
              </span>
            </div>

            <h1 className="mt-5 text-xl font-extrabold text-primary">
              Submission Failed
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Could not send your follow-up report. Your filled details and photo are{' '}
              <strong className="text-slate-700">still saved</strong>. Please check your
              connection and try again.
            </p>
            {lastErrorMessage && (
              <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 font-mono text-[11px] text-red-700">
                {lastErrorMessage}
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={submitMutation.isPending}
                onClick={() => submitMutation.mutate()}
                className="inline-flex items-center gap-2 rounded-full bg-[#B91C1C] px-7 py-2.5 text-xs font-bold text-white shadow transition hover:bg-red-800 disabled:opacity-60"
              >
                {submitMutation.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Try Again</span>
              </button>
              <button
                type="button"
                onClick={() => setSubmissionView('form')}
                className="rounded-full border border-slate-200 px-5 py-2.5 text-xs font-semibold text-primary hover:bg-canvas"
              >
                Review Form
              </button>
            </div>
          </div>

          <SatpolConcernedOfficerSvg className="pointer-events-none z-10 -ml-10 hidden h-[370px] w-[185px] shrink-0 lg:block" />
        </div>
      </div>
    );
  }

  // ============================================================================
  // LOADING / ERROR STATE
  // ============================================================================
  if (reportQuery.isLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-[520px] animate-pulse rounded-3xl bg-[#E9F1FD] lg:col-span-6" />
          <div className="h-[520px] animate-pulse rounded-3xl bg-white lg:col-span-6" />
        </div>
      </div>
    );
  }

  if (reportQuery.isError || !report) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8">
        <button
          type="button"
          onClick={() => navigate('/satpol/laporan')}
          className="mb-4 inline-flex items-center gap-2 rounded-full bg-[#DCE8F8] px-4 py-2 text-xs font-bold text-primary"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Laporan &amp; Tindakan</span>
        </button>
        <div className="rounded-3xl border border-red-200 bg-white p-8 text-center text-sm text-red-700 shadow-sm">
          {reportQuery.error instanceof Error
            ? reportQuery.error.message
            : 'Laporan tidak ditemukan.'}
        </div>
      </div>
    );
  }

  const canSubmitAction =
    report.status === 'NEED_ACTION' || report.status === 'NEEDS_REVISION';
  const isRevisionMode = report.status === 'NEEDS_REVISION';
  const pageTitle = isRevisionMode
    ? 'Revise Form'
    : canSubmitAction
      ? 'Formulir Tindak Lanjut'
      : 'Report Details';
  const routeUrl = buildGoogleMapsRouteUrl(report.lat, report.lng);
  const statusMeta = REPORT_STATUS_META[report.status];

  return (
    <div className="min-h-[calc(100vh-3.5rem)] bg-white lg:h-screen lg:overflow-hidden">
      <div className="grid min-h-[calc(100vh-3.5rem)] grid-cols-1 lg:h-full lg:grid-cols-12">
        {/* LEFT PANEL (#EEF4FC: Before Evidence, Detail, Riwayat Aktivitas, Lokasi Binaan Terdekat) */}
        <section className="patra-blue-scroll flex flex-col justify-between gap-4 bg-[#EEF4FC] p-4 sm:p-4 lg:col-span-6 lg:h-full lg:overflow-y-auto lg:rounded-r-3xl lg:p-4 lg:shadow-[6px_0_24px_-12px_rgba(4,63,165,0.16)] xl:p-5">
          <div className="space-y-3">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => navigate('/satpol/laporan')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#C7DDF7] text-primary transition hover:bg-primary hover:text-white xl:h-9 xl:w-9"
                aria-label="Kembali ke Laporan & Tindakan"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <h1 className="text-lg font-extrabold tracking-tight text-primary sm:text-xl xl:text-2xl">
                {pageTitle}
              </h1>
              {!canSubmitAction && (
                <span
                  className={cn(
                    'rounded-full border px-3 py-0.5 text-xs font-bold',
                    statusMeta.badgeClass,
                  )}
                >
                  {report.status === 'VALIDATED' ? 'Validated' : statusMeta.shortLabel}
                </span>
              )}
            </div>

            {/* Before Snapshot + Detail Box */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div
                onClick={() =>
                  setLightboxImage({
                    url: report.beforeImageUrl,
                    title: `Before Evidence • ${report.reportCode}`,
                  })
                }
                className="relative max-h-[185px] cursor-pointer overflow-hidden rounded-2xl bg-video-frame shadow-sm sm:col-span-7 sm:max-h-[195px]"
                title="Klik untuk memperbesar foto Before (tanpa sensor wajah)"
              >
                {/* STRICT: NO face blur on internal government view */}
                <img
                  src={report.beforeImageUrl}
                  alt={`Bukti Before ${report.reportCode}`}
                  className="aspect-video h-full w-full object-fill"
                />
                {(() => {
                  const latestAi = [...(report.auditLogs ?? [])]
                    .reverse()
                    .map(
                      (l) =>
                        (l.metadata as { aiVerification?: AiVerificationSummaryDto } | null)
                          ?.aiVerification,
                    )
                    .find((v) => v?.detectedBoxes && v.detectedBoxes.length > 0);
                  const boxes: AiDetectedBoxDto[] = latestAi?.detectedBoxes ?? [];
                  return boxes.map((box, idx) => (
                    <div
                      key={`gemini-box-${idx}`}
                      className={cn(
                        'pointer-events-none absolute rounded-sm border-2',
                        box.missedByYolo
                          ? 'border-dashed border-amber-400 bg-amber-400/10'
                          : 'border-emerald-400 bg-emerald-400/10',
                      )}
                      style={{
                        left: `${box.x1 * 100}%`,
                        top: `${box.y1 * 100}%`,
                        width: `${(box.x2 - box.x1) * 100}%`,
                        height: `${(box.y2 - box.y1) * 100}%`,
                      }}
                    >
                      <span
                        className={cn(
                          'absolute -top-4 left-0 whitespace-nowrap rounded px-1 py-0.5 font-mono text-[8px] font-bold text-white shadow',
                          box.missedByYolo ? 'bg-amber-500' : 'bg-emerald-600',
                        )}
                      >
                        {box.missedByYolo ? 'Gemini +PKL' : 'Gemini ✓'}
                      </span>
                    </div>
                  ));
                })()}
                <span className="absolute left-2.5 top-2.5 rounded border border-accent/60 bg-slate-900/75 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                  PKL • {Math.round(report.maxConfidence * 100)}%
                </span>
              </div>

              <div className="flex flex-col justify-between rounded-2xl bg-[#DCE8F8] p-3 text-xs sm:col-span-5 xl:p-3.5">
                <div>
                  <h2 className="text-sm font-extrabold text-primary xl:text-base">Detail</h2>
                  <dl className="mt-1.5 space-y-0.5 text-[10.5px] leading-snug text-primary/90 xl:text-[11px]">
                    <div>
                      <span className="font-semibold">ID Tiket:</span>{' '}
                      <span className="font-mono font-bold">{report.reportCode}</span>
                    </div>
                    <div>
                      <span className="font-semibold">Waktu Kejadian:</span>{' '}
                      <span>{formatWibDateTime(report.createdAt)}</span>
                    </div>
                    <div>
                      <span className="font-semibold">Alamat:</span>{' '}
                      <span className="line-clamp-2" title={report.address}>
                        {report.address}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold">Koordinat:</span>{' '}
                      <span className="font-mono">
                        {report.lat.toFixed(5)}, {report.lng.toFixed(5)}
                      </span>
                    </div>
                    {report.assignedTeam && (
                      <div>
                        <span className="font-semibold">Tim Patroli:</span>{' '}
                        <span>{report.assignedTeam.name}</span>
                      </div>
                    )}
                  </dl>
                </div>

                {routeUrl && (
                  <a
                    href={routeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-[10.5px] font-bold text-white shadow-sm transition hover:bg-primary/90 xl:text-[11px]"
                  >
                    <span>Lihat Rute ke Lokasi</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                )}
              </div>
            </div>

            {/* Riwayat Aktivitas (Immutable Audit Log Card) */}
            <div className="rounded-2xl bg-[#DCE8F8] p-3 shadow-sm xl:p-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-primary xl:text-base">
                  Riwayat Aktivitas
                </h2>
                <span className="font-mono text-[10px] font-semibold text-primary/70">
                  Append-Only • SDG 16
                </span>
              </div>
              <ol className="patra-blue-scroll mt-2 max-h-24 space-y-2 overflow-y-auto border-l-2 border-primary/60 pl-4 pr-2 xl:max-h-28">
                {report.auditLogs.map((log) => (
                  <li key={log.id} className="relative text-[10.5px] text-primary xl:text-[11px]">
                    <span className="absolute -left-[22px] top-1 h-2.5 w-2.5 rounded-full bg-primary" />
                    <p className="leading-snug">
                      <span className="font-mono font-semibold">
                        {formatWibDateTime(log.createdAt)}:
                      </span>{' '}
                      <span className="font-bold">
                        {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      </span>{' '}
                      - {log.actorName}
                    </p>
                    {log.note && (
                      <p className="mt-0.5 text-[10px] text-primary/80">{log.note}</p>
                    )}
                  </li>
                ))}
              </ol>
            </div>

            {/* Lokasi Binaan Terdekat (Single Source Horizontal Rail di Panel Kiri) */}
            <div className="rounded-2xl bg-[#DCE8F8] p-3 shadow-sm xl:p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="text-base font-extrabold text-primary">
                    Lokasi Binaan Terdekat
                  </h2>
                  {canSubmitAction && responseSummary.relocated > 0 && (
                    <span
                      className={cn(
                        'rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums',
                        relocationValidation.totalAllocated === responseSummary.relocated
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800',
                      )}
                    >
                      {relocationValidation.totalAllocated}/{responseSummary.relocated} PKL
                    </span>
                  )}
                  {!canSubmitAction && report.relocationMatchStatus && (
                    <span
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10px] font-bold',
                        RELOCATION_MATCH_META[report.relocationMatchStatus].badgeClass,
                      )}
                    >
                      {RELOCATION_MATCH_META[report.relocationMatchStatus].label}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {canSubmitAction &&
                    responseSummary.relocated > 0 &&
                    hasManualSiteSelection && (
                      <button
                        type="button"
                        onClick={handleResetRecommendedSites}
                        className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-primary transition hover:bg-[#E9F1FD]"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        <span>Reset</span>
                      </button>
                    )}
                  {candidateSites.length > 2 && (
                    <div className="hidden items-center gap-1 sm:flex">
                      <button
                        type="button"
                        onClick={() =>
                          sitesRailRef.current?.scrollBy({
                            left: -260,
                            behavior: 'smooth',
                          })
                        }
                        aria-label="Geser daftar lokasi ke kiri"
                        className="flex h-6 w-6 items-center justify-center rounded-full border border-primary/20 bg-white text-primary transition hover:bg-primary hover:text-white"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          sitesRailRef.current?.scrollBy({
                            left: 260,
                            behavior: 'smooth',
                          })
                        }
                        aria-label="Geser daftar lokasi ke kanan"
                        className="flex h-6 w-6 items-center justify-center rounded-full border border-primary/20 bg-white text-primary transition hover:bg-primary hover:text-white"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {candidateSites.length === 0 ? (
                <p className="mt-2.5 rounded-xl bg-white/80 px-3 py-3 text-center text-[11px] text-primary/75">
                  Belum ada data Lokasi Binaan aktif terdaftar di kota ini.
                </p>
              ) : (
                <div
                  ref={sitesRailRef}
                  className="patra-blue-scroll mt-2.5 flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-2"
                >
                  {candidateSites.map((site) => {
                    const allocated = canSubmitAction
                      ? (siteAllocations[site.id] ?? 0)
                      : (report.relocationAllocations.find(
                          (a) => a.relocationSiteId === site.id,
                        )?.allocatedCount ?? 0);
                    const isSelected = allocated > 0;
                    const siteRoute = buildGoogleMapsRouteUrl(site.lat, site.lng);
                    const isFull = site.availableCapacity <= 0;
                    const effectiveBarPct = Math.min(
                      100,
                      Math.round(
                        ((site.occupiedCapacity + site.pendingCapacity) /
                          Math.max(1, site.maxCapacity)) *
                          100,
                      ),
                    );

                    return (
                      <div
                        key={site.id}
                        className={cn(
                          'flex w-[216px] shrink-0 snap-start flex-col justify-between rounded-xl border bg-white p-2.5 shadow-sm transition sm:w-[228px] xl:p-3',
                          isSelected
                            ? 'border-primary ring-1 ring-primary/35'
                            : 'border-transparent hover:border-primary/30',
                          isFull && !isSelected && 'opacity-80',
                        )}
                      >
                        <div>
                          <h3
                            title={site.name}
                            className="line-clamp-2 text-[11.5px] font-extrabold leading-snug text-[#002870] xl:text-xs"
                          >
                            {site.name}
                          </h3>
                          <p
                            title={site.address}
                            className="mt-0.5 line-clamp-1 text-[10px] leading-snug text-slate-400"
                          >
                            {site.address}
                          </p>

                          <div className="mt-1.5">
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#DCE8F8] px-2 py-0.5 font-mono text-[10px] font-bold text-primary">
                              <MapPin className="h-3 w-3 shrink-0" />
                              <span>±{site.distanceLabel}</span>
                            </span>
                          </div>

                          <div className="mt-2">
                            <div className="flex items-center justify-between gap-1 text-[10px] text-primary/85">
                              <span>
                                Kapasitas Terisi:{' '}
                                <strong className="font-mono font-bold text-primary">
                                  {site.occupiedCapacity}/{site.maxCapacity}
                                </strong>
                              </span>
                              <span className="font-mono text-[9.5px] font-semibold text-slate-500">
                                {site.pendingCapacity > 0
                                  ? `Sisa ${site.effectiveAvailableCapacity} (+${site.pendingCapacity})`
                                  : `Sisa ${site.effectiveAvailableCapacity}`}
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                              <div
                                className={cn(
                                  'h-full rounded-full transition-all',
                                  site.effectiveAvailableCapacity <= 0
                                    ? 'bg-red-500'
                                    : site.capacityStatus === 'NEAR_FULL'
                                      ? 'bg-amber-500'
                                      : 'bg-emerald-500',
                                )}
                                style={{ width: `${effectiveBarPct}%` }}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2 pt-0.5">
                          {siteRoute ? (
                            <a
                              href={siteRoute}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10.5px] font-bold text-primary underline underline-offset-2 hover:text-secondary"
                            >
                              Panduan Rute
                            </a>
                          ) : (
                            <span />
                          )}

                          {!canSubmitAction ? (
                            allocated > 0 ? (
                              <span className="rounded-full bg-[#DCE8F8] px-2.5 py-1 font-mono text-[10px] font-bold text-primary">
                                {allocated} PKL
                              </span>
                            ) : null
                          ) : isFull ? (
                            <span className="rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-[10px] font-bold text-red-700">
                              Penuh
                            </span>
                          ) : responseSummary.relocated > 0 && allocated > 0 ? (
                            <div className="inline-flex items-center gap-0.5 rounded-full border border-primary/40 bg-[#EEF4FC] px-1 py-0.5">
                              <button
                                type="button"
                                onClick={() => handleAdjustSiteSlot(site, allocated - 1)}
                                aria-label={`Kurangi slot ${site.name}`}
                                className="flex h-5 w-5 items-center justify-center rounded-full text-primary transition hover:bg-white"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={Math.min(
                                  site.availableCapacity,
                                  responseSummary.relocated,
                                )}
                                value={allocated}
                                onChange={(e) =>
                                  handleAdjustSiteSlot(
                                    site,
                                    Number.parseInt(e.target.value, 10) || 0,
                                  )
                                }
                                aria-label={`Jumlah PKL untuk ${site.name}`}
                                className="w-7 bg-transparent text-center font-mono text-[11px] font-bold text-primary focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                              <button
                                type="button"
                                disabled={
                                  allocated >=
                                    Math.min(
                                      site.availableCapacity,
                                      responseSummary.relocated,
                                    ) ||
                                  relocationValidation.totalAllocated >=
                                    responseSummary.relocated
                                }
                                onClick={() => handleAdjustSiteSlot(site, allocated + 1)}
                                aria-label={`Tambah slot ${site.name}`}
                                className="flex h-5 w-5 items-center justify-center rounded-full text-primary transition hover:bg-white disabled:opacity-40"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleQuickSelectSite(site)}
                              className="rounded-full bg-[#C7DDF7] px-3 py-1 text-[10px] font-bold text-primary transition hover:bg-primary hover:text-white"
                            >
                              Pilih Lokasi Ini
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT PANEL (Putih: Form Follow-Up / Revise Form / Read-Only Lihat Detail - Scroll Kanan Warna Biru) */}
        <section className="patra-blue-scroll flex flex-col bg-white lg:col-span-6 lg:h-full lg:overflow-y-auto">
          {/* Revision Banner Penuh di Atas Kanan (Sesuai Revised Form.png) */}
          {isRevisionMode && (
            <div className="flex items-start gap-3 bg-[#C80000] px-5 py-3.5 text-white">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
              <p className="text-xs font-semibold leading-relaxed">
                Revision Required:{' '}
                {report.revisionReason ??
                  'Evidence photo is unclear. Please upload a brighter After photo and review your submitted details.'}
              </p>
            </div>
          )}

          <div className="flex flex-1 flex-col p-4 sm:p-5 lg:px-6 lg:py-5 xl:px-8 xl:py-6">
            {canSubmitAction ? (
              <form
                onSubmit={handleSubmit}
                className="mx-auto my-auto w-full max-w-2xl space-y-4 xl:space-y-5"
              >
                {formError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">
                    {formError}
                  </div>
                )}

                {/* Unggah Bukti Foto (Single Compressed Image, Mobile Capture Ready) */}
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => void handleDrop(e)}
                  className={cn(
                    'flex min-h-[128px] cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed border-primary bg-[#E3EEFB] px-4 py-4 text-center transition xl:min-h-[144px]',
                    isDragging && 'bg-[#DCE8F8] ring-2 ring-primary/30',
                  )}
                >
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => void handleFileChange(e)}
                    className="sr-only"
                  />

                  {isCompressing ? (
                    <div className="flex items-center gap-2 text-xs font-bold text-primary">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span>Mengompresi foto bukti...</span>
                    </div>
                  ) : afterPreviewUrl ? (
                    <div className="w-full space-y-2">
                      <img
                        src={afterPreviewUrl}
                        alt="Preview Foto After"
                        className="mx-auto max-h-40 rounded-2xl object-cover shadow-sm"
                      />
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#043FA5] to-[#2B68C9] px-4 py-1.5 text-[11px] font-bold text-white shadow">
                        Ganti Foto ({Math.round((afterFile?.size ?? 0) / 1024)} KB)
                      </span>
                    </div>
                  ) : (
                    <>
                      <p className="text-sm font-extrabold text-primary xl:text-base">
                        Unggah Bukti Foto
                      </p>
                      <p className="mt-0.5 text-[11px] text-primary/70">
                        *Format didukung: JPG, PNG (Dikompresi otomatis)
                      </p>
                      <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#043FA5] to-[#2B68C9] px-4 py-1.5 text-xs font-bold text-white shadow xl:px-5 xl:py-2">
                        <Plus className="h-3.5 w-3.5" />
                        <span>Tambah File</span>
                      </span>
                    </>
                  )}
                </label>

                {/* Hasil Respons Pedagang (3-Outcome Breakdown dengan Stepper & Maks.) */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-extrabold text-primary xl:text-base">
                      Hasil Respons Pedagang
                    </h2>
                    <div className="flex items-center gap-1.5 text-[10.5px] font-bold tabular-nums xl:text-[11px]">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                        AI: {report.detectedCount} PKL
                      </span>
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                        Aktual: {responseSummary.totalActual} PKL
                      </span>
                    </div>
                  </div>

                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {(
                      [
                        {
                          key: 'educated',
                          id: 'educatedPklCount',
                          title: 'Pindah Mandiri',
                          subtitle: 'Mengosongkan tempat sendiri',
                          rawValue: educatedPklCount,
                          onChange: setEducatedPklCount,
                          cardBorder: 'border-emerald-300',
                          titleColor: 'text-emerald-900',
                          innerBorder: 'border-emerald-200',
                          maxBtnClass:
                            'bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
                        },
                        {
                          key: 'relocated',
                          id: 'relocatedPklCount',
                          title: 'Direlokasi',
                          subtitle: 'Bersedia pindah ke lokasi binaan',
                          rawValue: relocatedPklCount,
                          onChange: setRelocatedPklCount,
                          cardBorder: 'border-blue-300',
                          titleColor: 'text-primary',
                          innerBorder: 'border-blue-200',
                          maxBtnClass: 'bg-blue-50 text-primary hover:bg-blue-100',
                        },
                        {
                          key: 'enforced',
                          id: 'enforcedPklCount',
                          title: 'Menolak / Penindakan',
                          subtitle: 'Penindakan & pantauan lanjutan',
                          rawValue: enforcedPklCount,
                          onChange: setEnforcedPklCount,
                          cardBorder: 'border-rose-300',
                          titleColor: 'text-rose-900',
                          innerBorder: 'border-rose-200',
                          maxBtnClass: 'bg-rose-50 text-rose-700 hover:bg-rose-100',
                        },
                      ] as const
                    ).map((item) => {
                      const currentVal = getCategoryValue(item.key);
                      return (
                        <div
                          key={item.key}
                          className={cn(
                            'flex min-w-0 flex-col justify-between rounded-2xl border bg-white p-2.5 shadow-sm xl:p-3',
                            item.cardBorder,
                          )}
                        >
                          <div>
                            <label
                              htmlFor={item.id}
                              className={cn(
                                'block text-[11.5px] font-extrabold leading-tight xl:text-xs',
                                item.titleColor,
                              )}
                            >
                              {item.title}
                            </label>
                            <p className="mt-0.5 text-[10px] leading-snug text-slate-400">
                              {item.subtitle}
                            </p>
                          </div>

                          <div className="mt-2.5 space-y-1.5">
                            <div
                              className={cn(
                                'flex w-full items-center justify-between rounded-lg border bg-white px-1 py-0.5',
                                item.innerBorder,
                              )}
                            >
                              <button
                                type="button"
                                disabled={currentVal <= 0}
                                onClick={() => handleStepResponseCount(item.key, -1)}
                                aria-label={`Kurangi jumlah ${item.title}`}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-primary transition hover:bg-slate-100 disabled:opacity-35"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <input
                                id={item.id}
                                type="number"
                                min={0}
                                max={200}
                                value={item.rawValue}
                                onChange={(e) => {
                                  setFormError(null);
                                  item.onChange(e.target.value);
                                }}
                                className="min-w-0 flex-1 bg-transparent text-center font-mono text-xs font-bold text-primary focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                              <button
                                type="button"
                                disabled={currentVal >= 200}
                                onClick={() => handleStepResponseCount(item.key, 1)}
                                aria-label={`Tambah jumlah ${item.title}`}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-primary transition hover:bg-slate-100 disabled:opacity-35"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleSetSingleResponseCategory(item.key)}
                              title={`Set seluruh PKL ke ${item.title}`}
                              className={cn(
                                'w-full rounded-lg border py-1 text-center text-[10px] font-bold transition',
                                item.innerBorder,
                                item.maxBtnClass,
                              )}
                            >
                              Maks.
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Catatan Lapangan + Jumlah Pedagang & Ringkasan Pengajuan */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 xl:gap-4">
                  <div className="flex flex-col sm:col-span-7">
                    <label
                      htmlFor="educationNotes"
                      className="block text-sm font-extrabold text-primary xl:text-base"
                    >
                      Catatan Lapangan
                    </label>
                    <textarea
                      id="educationNotes"
                      rows={4}
                      value={educationNotes}
                      onChange={(e) => setEducationNotes(e.target.value)}
                      placeholder="Uraikan respon pedagang, nama pemilik lapak (jika ada), atau situasi akhir trotoar."
                      className="mt-1.5 min-h-[98px] w-full flex-1 rounded-2xl border border-primary/55 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-primary placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15"
                    />
                  </div>

                  <div className="flex flex-col justify-between space-y-2 sm:col-span-5">
                    <div>
                      <label
                        htmlFor="vendorTotalSummary"
                        className="block text-sm font-extrabold text-primary xl:text-base"
                      >
                        Jumlah Pedagang
                      </label>
                      <div
                        id="vendorTotalSummary"
                        className="mt-1.5 flex items-center justify-between rounded-2xl border border-primary/55 bg-white px-3.5 py-2.5 font-mono text-sm font-bold tabular-nums text-primary"
                      >
                        <span>{responseSummary.totalActual} PKL</span>
                        <span className="font-sans text-[10px] font-medium tabular-nums text-slate-400">
                          {responseSummary.educated}/{responseSummary.relocated}/
                          {responseSummary.enforced}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-xs leading-snug">
                      {responseSummary.relocationRequested ? (
                        <>
                          <p className="font-bold text-primary">
                            Pengajuan {responseSummary.relocated} slot kepada Sudin UMKM
                          </p>
                          {relocationValidation.allocations.length > 0 && (
                            <p className="text-[11px] font-medium text-primary/85">
                              Lokasi:{' '}
                              {relocationValidation.allocations
                                .map((a) => {
                                  const s = candidateSites.find(
                                    (item) => item.id === a.relocationSiteId,
                                  );
                                  return `${s?.name ?? a.relocationSiteId} (${a.allocatedCount})`;
                                })
                                .join(', ')}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-[11px] font-medium text-slate-500">
                          0 PKL direlokasi (tidak memakai slot Lokasi Binaan). Kasus tetap dikirim ke Sudin untuk verifikasi.
                        </p>
                      )}

                      {responseSummary.relocated > 0 && relocationValidation.error && (
                        <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[10.5px] font-semibold text-red-700">
                          {relocationValidation.error}
                        </p>
                      )}

                      {responseSummary.relocated > 0 &&
                        !relocationValidation.error &&
                        relocationValidation.unaccommodated > 0 && (
                          <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10.5px] font-semibold text-amber-800">
                            {relocationValidation.unaccommodated} PKL belum teralokasi. Pilih lokasi di panel kiri atau lanjutkan koordinasi Sudin UMKM.
                          </p>
                        )}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitMutation.isPending || isCompressing}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#043FA5] via-[#2B68C9] to-[#043FA5] px-6 py-3 text-sm font-bold text-white shadow-md transition hover:opacity-95 disabled:opacity-60"
                >
                  {submitMutation.isPending && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  <span>{isRevisionMode ? 'Kirim Ulang Bukti' : 'Kirim Formulir'}</span>
                </button>
              </form>
            ) : (
              /* READ-ONLY VIEW DETAILS (Sesuai Laporan & Tindakan - Lihat Detail.png) */
              <div className="mx-auto my-auto w-full max-w-2xl space-y-4">
                <div>
                  <h2 className="text-base font-extrabold text-primary">
                    After Photo Evidence
                  </h2>
                  <div className="mt-2 overflow-hidden rounded-2xl border border-primary/50 bg-white">
                    {report.afterImageUrl ? (
                      <div
                        onClick={() =>
                          setLightboxImage({
                            url: report.afterImageUrl!,
                            title: `After Evidence • ${report.reportCode}`,
                          })
                        }
                        className="cursor-pointer bg-video-frame"
                      >
                        <img
                          src={report.afterImageUrl}
                          alt={`Bukti After ${report.reportCode}`}
                          className="max-h-56 w-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="flex h-40 items-center justify-center bg-canvas text-xs text-slate-400">
                        Belum ada foto After
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2 text-xs text-primary">
                      <span>
                        Uploaded at {formatWibDateTime(report.actionSubmittedAt)}
                      </span>
                      {report.afterImageUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              url: report.afterImageUrl!,
                              title: `After Evidence • ${report.reportCode}`,
                            })
                          }
                          className="font-semibold underline underline-offset-2 hover:text-secondary"
                        >
                          Link Photo
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <h2 className="text-base font-extrabold text-primary">
                    Ringkasan Tindak Lanjut
                  </h2>
                  <div className="mt-1.5 rounded-xl border border-primary/50 px-4 py-2.5 text-xs font-medium text-primary">
                    {report.actionType
                      ? ENFORCEMENT_ACTION_LABELS[report.actionType]
                      : '-'}
                  </div>
                </div>

                <div>
                  <h2 className="text-base font-extrabold text-primary">
                    Total PKL Aktual &amp; Rincian Respons
                  </h2>
                  <div className="mt-1.5 rounded-xl border border-primary/50 px-4 py-2.5 text-xs text-primary">
                    <div className="font-bold">{report.actualPklCount ?? '-'} PKL</div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-emerald-800">
                        Pindah Mandiri: {report.educatedPklCount ?? 0}
                      </span>
                      <span className="rounded-md bg-blue-50 px-2 py-0.5 text-primary">
                        Direlokasi: {report.relocatedPklCount ?? 0}
                      </span>
                      <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">
                        Penindakan: {report.enforcedPklCount ?? 0}
                      </span>
                    </div>
                  </div>
                </div>

                <div>
                  <h2 className="text-base font-extrabold text-primary">
                    Field Education Notes
                  </h2>
                  <div className="mt-1.5 min-h-[96px] rounded-xl border border-primary/50 px-4 py-3 text-xs leading-relaxed text-primary">
                    {report.educationNotes ?? '-'}
                  </div>
                </div>

                <div
                  className={cn(
                    'rounded-xl border px-4 py-2.5 text-xs font-medium',
                    report.relocationRequested
                      ? 'border-blue-200 bg-blue-50 text-primary'
                      : 'border-slate-200 bg-slate-50 text-slate-600',
                  )}
                >
                  {report.relocationRequested
                    ? `Otomatis diteruskan ke Sudin PPKUKM untuk alokasi ${report.relocatedPklCount ?? 0} slot Lokasi Binaan.`
                    : 'Tidak memerlukan slot Lokasi Binaan (0 PKL direlokasi).'}
                </div>

                {(report.relocationSiteName || report.relocationAllocations.length > 0) && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
                    {report.relocationSiteName ? (
                      <p className="font-semibold">
                        Arahan Relokasi Ditetapkan: {report.relocationSiteName}
                      </p>
                    ) : (
                      <p className="font-semibold">
                        Usulan Lokasi Binaan (Menunggu Validasi Sudin):
                      </p>
                    )}
                    {report.relocationAllocations.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-[11px]">
                        {report.relocationAllocations.map((alloc) => (
                          <li key={alloc.id}>
                            • #{alloc.rankOrder} {alloc.relocationSiteName}:{' '}
                            <strong className="font-mono">{alloc.allocatedCount} PKL</strong>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {lightboxImage && (
        <PhotoLightboxModal
          url={lightboxImage.url}
          title={lightboxImage.title}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  );
}

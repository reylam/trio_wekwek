import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  Camera,
  Check,
  Cpu,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Pencil,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { compressCanvasToJpegBlob } from '@/lib/imageCompress';
import {
  computeInferenceDelayMs,
  decideBufferStallRecovery,
  decideHlsErrorRecovery,
  sanitizeStreamTimeoutMs,
} from '@/lib/cctvPlaybackHelpers';
import {
  buildHlsProxyFallbackUrl,
  extractHlsErrorHttpStatus,
  isFatalHttpStatus,
  markCameraUnavailable,
  resolveHlsPlaybackUrl,
} from '@/lib/cameraThumbnailHelpers';
import { cctvApi } from '@/services/api';
import {
  getCameraTracker,
  toRoiPolygons,
  type RawDetection,
} from '@/services/yolo/roiAndTracker';
import {
  ensureYoloSession,
  runYoloInference,
  type YoloBackend,
} from '@/services/yolo/yoloInference';
import type {
  AiDetectedBoxDto,
  CctvLiveTelemetry,
  CctvPlayerWithAIProps,
  CctvStreamStatus,
  NormalizedPolygon,
  NormalizedSinglePolygon,
  TrackedObjectOverlay,
} from '@/types';
import { cn } from '@/lib/utils';

const DEFAULT_THRESHOLD_SEC = Number(
  import.meta.env.VITE_VIOLATION_THRESHOLD_SEC || 15,
);
/** Ambang deteksi mentah: lebih rendah agar track yang sudah ada tidak putus saat conf turun sesaat */
const INFERENCE_CONF_THRESH = 0.25;
/**
 * Ambang untuk MEMBUAT track baru (hysteresis). Model m5_y26_tightbox_full (yolo26n 544x960,
 * 7 kelas confuser, 0% camera leakage, unseen test mAP50 0.4597 / mAP50-95 0.2302):
 * conf 0.40 menjaga Precision 70.4% dengan recall lebih baik daripada 0.50 (tetap disaring Gemini Layer 2).
 */
const TRACKER_BIRTH_CONF = 0.4;
/** Inferensi hanya pada area ROI trotoar (+margin) agar PKL kecil tampil lebih besar */
const ROI_CROP_INFERENCE = true;

export interface ExtendedCctvPlayerProps extends CctvPlayerWithAIProps {
  onViewOnMap?: () => void;
}

export default function CctvPlayerWithAI({
  camera,
  violationThresholdSec = DEFAULT_THRESHOLD_SEC,
  occlusionGraceSec = 45,
  hlsTimeoutMs = 8000,
  onViolationCaptured,
  onTelemetryChange,
  onViewOnMap,
}: ExtendedCctvPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [streamStatus, setStreamStatus] = useState<CctvStreamStatus>('INITIALIZING');
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [aiEnabled, setAiEnabled] = useState(true);
  const [showRoi, setShowRoi] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [aiBackend, setAiBackend] = useState<YoloBackend | null>(null);

  // State ROI aktif (mendukung edit interaktif langsung di atas video CCTV)
  const [activeRoi, setActiveRoi] = useState<NormalizedPolygon | null>(
    camera.roiPolygon ?? null,
  );
  const [isEditingRoi, setIsEditingRoi] = useState(false);
  const [editZones, setEditZones] = useState<NormalizedSinglePolygon[]>([]);
  const [selectedZoneIdx, setSelectedZoneIdx] = useState(0);
  const [isSavingRoi, setIsSavingRoi] = useState(false);
  const [roiError, setRoiError] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<CctvLiveTelemetry>({
    streamStatus: 'INITIALIZING',
    aiBackend: null,
    inferenceMs: null,
    inRoiCount: 0,
    maxDwellSeconds: 0,
    activeViolatorsCount: 0,
    tracks: [],
  });

  const aiEnabledRef = useRef(aiEnabled);
  const showRoiRef = useRef(showRoi);
  const activeRoiRef = useRef<NormalizedPolygon | null>(activeRoi);
  const isEditingRoiRef = useRef(isEditingRoi);
  const editZonesRef = useRef<NormalizedSinglePolygon[]>(editZones);
  const selectedZoneIdxRef = useRef(selectedZoneIdx);
  const draggingVertexRef = useRef<{ zoneIdx: number; ptIdx: number } | null>(null);
  const didDragRef = useRef(false);
  const tracksRef = useRef<TrackedObjectOverlay[]>([]);
  const geminiBoxesRef = useRef<AiDetectedBoxDto[]>([]);
  const geminiBoxesTimerRef = useRef<number | null>(null);
  const streamStatusRef = useRef<CctvStreamStatus>(streamStatus);
  const aiBackendRef = useRef<YoloBackend | null>(aiBackend);
  const inferenceInFlightRef = useRef(false);
  const autoCaptureInFlightRef = useRef(false);
  const onViolationCapturedRef = useRef(onViolationCaptured);
  const onTelemetryChangeRef = useRef(onTelemetryChange);

  useEffect(() => {
    setActiveRoi(camera.roiPolygon ?? null);
    setIsEditingRoi(false);
    setEditZones([]);
    setSelectedZoneIdx(0);
    setRoiError(null);
    tracksRef.current = [];
    geminiBoxesRef.current = [];
    if (geminiBoxesTimerRef.current !== null) {
      window.clearTimeout(geminiBoxesTimerRef.current);
      geminiBoxesTimerRef.current = null;
    }
  }, [camera.id, camera.roiPolygon]);

  useEffect(() => {
    aiEnabledRef.current = aiEnabled;
  }, [aiEnabled]);

  useEffect(() => {
    showRoiRef.current = showRoi;
  }, [showRoi]);

  useEffect(() => {
    activeRoiRef.current = activeRoi;
  }, [activeRoi]);

  useEffect(() => {
    isEditingRoiRef.current = isEditingRoi;
    editZonesRef.current = editZones;
    selectedZoneIdxRef.current = selectedZoneIdx;
  }, [isEditingRoi, editZones, selectedZoneIdx]);

  useEffect(() => {
    streamStatusRef.current = streamStatus;
  }, [streamStatus]);

  useEffect(() => {
    aiBackendRef.current = aiBackend;
  }, [aiBackend]);

  useEffect(() => {
    onViolationCapturedRef.current = onViolationCaptured;
    onTelemetryChangeRef.current = onTelemetryChange;
  }, [onViolationCaptured, onTelemetryChange]);

  // Preload model ONNX (/models/best.onnx) saat komponen dibuka
  useEffect(() => {
    let active = true;
    setModelStatus('loading');
    ensureYoloSession()
      .then((loaded) => {
        if (!active) return;
        aiBackendRef.current = loaded.backend;
        setAiBackend(loaded.backend);
        setModelStatus('ready');
      })
      .catch(() => {
        if (!active) return;
        setModelStatus('error');
      });
    return () => {
      active = false;
    };
  }, []);

  // 1. Setup Live HLS Direct/Proxied Playback (selalu dengan CORS agar AI YOLO & Capture aktif penuh)
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    let cancelled = false;
    let timeoutId: number | null = null;
    let recoveryTimerId: number | null = null;

    setStreamStatus('INITIALIZING');
    setOfflineReason(null);

    const rawSourceUrl = camera.playbackUrl || camera.streamUrl;
    const resolvedStream = resolveHlsPlaybackUrl(rawSourceUrl);
    const proxyFallbackUrl = buildHlsProxyFallbackUrl(rawSourceUrl);
    const isMixedContent =
      !resolvedStream.proxied &&
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      resolvedStream.url.startsWith('http://');
    const initialSourceUrl = isMixedContent && proxyFallbackUrl ? proxyFallbackUrl : resolvedStream.url;
    const initialUsingProxy = resolvedStream.proxied || (isMixedContent && Boolean(proxyFallbackUrl));

    if (!initialSourceUrl) {
      setStreamStatus('ERROR');
      setOfflineReason('URL stream kamera tidak tersedia.');
      return;
    }

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (recoveryTimerId !== null) {
        window.clearTimeout(recoveryTimerId);
        recoveryTimerId = null;
      }
      if (hls) {
        hls.destroy();
        hls = null;
      }
    };

    const markOffline = (reason: string) => {
      cleanup();
      if (!cancelled) {
        setStreamStatus('ERROR');
        setOfflineReason(reason);
      }
    };

    const connectStream = (activeUrl: string, usingProxy: boolean) => {
      if (cancelled) return;
      cleanup();

      let settled = false;
      let stallRecoveryCount = 0;
      let lastStallRecoveryAt = 0;
      let mediaRecoveryCount = 0;
      let networkRecoveryCount = 0;
      const attemptTimeoutMs = sanitizeStreamTimeoutMs(hlsTimeoutMs);

      const tryProxyFallback = (): boolean => {
        if (usingProxy || !proxyFallbackUrl || cancelled) return false;
        settled = true;
        connectStream(proxyFallbackUrl, true);
        return true;
      };

      const armInitialTimeout = () => {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
        timeoutId = window.setTimeout(() => {
          if (settled || cancelled) return;
          if (tryProxyFallback()) return;
          markOffline('Stream CCTV tidak merespons (timeout). Server Pemda mungkin sedang offline.');
        }, attemptTimeoutMs);
      };

      const scheduleRecovery = (delayMs: number, fn: () => void) => {
        if (recoveryTimerId !== null) {
          window.clearTimeout(recoveryTimerId);
        }
        recoveryTimerId = window.setTimeout(() => {
          recoveryTimerId = null;
          if (!cancelled) fn();
        }, delayMs);
      };

      video.muted = true;
      video.playsInline = true;
      video.crossOrigin = 'anonymous';
      armInitialTimeout();

      if (Hls.isSupported() && camera.streamType === 'hls') {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          backBufferLength: 30,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          maxBufferHole: 0.5,
          manifestLoadingTimeOut: attemptTimeoutMs,
          manifestLoadingMaxRetry: 2,
          manifestLoadingRetryDelay: 1000,
          levelLoadingTimeOut: attemptTimeoutMs,
          levelLoadingMaxRetry: 2,
          fragLoadingTimeOut: Math.max(attemptTimeoutMs, 10_000),
          fragLoadingMaxRetry: 3,
        });

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (settled || cancelled) return;
          settled = true;
          if (timeoutId !== null) {
            window.clearTimeout(timeoutId);
            timeoutId = null;
          }
          setStreamStatus('LIVE_HLS');
          video.play().catch(() => {
            // Biarkan status LIVE_HLS bila autoplay dibatasi browser
          });
        });

        hls.on(Hls.Events.FRAG_LOADED, () => {
          networkRecoveryCount = 0;
        });

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled) return;
          const httpStatus = extractHlsErrorHttpStatus(data);

          if (!data.fatal) {
            if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
              const decision = decideBufferStallRecovery({
                nowMs: Date.now(),
                lastRecoveryAtMs: lastStallRecoveryAt,
                recoveryCount: stallRecoveryCount,
              });
              stallRecoveryCount = decision.nextRecoveryCount;
              lastStallRecoveryAt = decision.nextLastRecoveryAtMs;

              if (decision.action === 'nudge') {
                const nowTime = video.currentTime;
                for (let i = 0; i < video.buffered.length; i++) {
                  const start = video.buffered.start(i);
                  const end = video.buffered.end(i);
                  if (nowTime < start && end - start > 0.1) {
                    video.currentTime = start + 0.05;
                    break;
                  }
                  if (nowTime >= start && nowTime < end - 0.25) {
                    video.currentTime = Math.min(end - 0.1, nowTime + 0.15);
                    break;
                  }
                }
                video.play().catch(() => undefined);
              } else if (decision.action === 'recover_media') {
                hls?.recoverMediaError();
                video.play().catch(() => undefined);
              }
            }
            return;
          }

          const action = decideHlsErrorRecovery({
            fatal: data.fatal,
            type: data.type,
            httpStatus,
            hasPlayed: settled,
            networkRecoveryCount,
            mediaRecoveryCount,
          });

          if (action === 'recover_media') {
            mediaRecoveryCount += 1;
            hls?.recoverMediaError();
            video.play().catch(() => undefined);
            return;
          }

          if (action === 'reload_live') {
            networkRecoveryCount += 1;
            scheduleRecovery(900, () => {
              hls?.startLoad();
            });
            return;
          }

          // Error jaringan tanpa HTTP status (mis. diblokir CORS di browser): otomatis pindah ke same-origin proxy
          if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            !isFatalHttpStatus(httpStatus) &&
            tryProxyFallback()
          ) {
            return;
          }

          if (action === 'reload_source') {
            networkRecoveryCount += 1;
            armInitialTimeout();
            scheduleRecovery(1200, () => {
              hls?.loadSource(activeUrl);
            });
            return;
          }

          settled = true;
          markCameraUnavailable(camera.id, rawSourceUrl);
          markOffline(
            isFatalHttpStatus(httpStatus)
              ? `Stream CCTV tidak tersedia (HTTP ${httpStatus}/offline).`
              : 'Gagal memuat stream HLS dari server CCTV Pemda.',
          );
        });

        hls.loadSource(activeUrl);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = activeUrl;
        video.onloadedmetadata = () => {
          if (settled || cancelled) return;
          settled = true;
          if (timeoutId !== null) {
            window.clearTimeout(timeoutId);
            timeoutId = null;
          }
          setStreamStatus('LIVE_HLS');
          video.play().catch(() => undefined);
        };
        video.onerror = () => {
          if (tryProxyFallback()) return;
          settled = true;
          markOffline('Stream kamera tidak dapat diputar oleh browser ini.');
        };
      } else {
        markOffline('Browser tidak mendukung pemutaran HLS.');
      }
    };

    connectStream(initialSourceUrl, initialUsingProxy);

    return () => {
      cancelled = true;
      cleanup();
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    camera.id,
    camera.playbackUrl,
    camera.streamUrl,
    camera.streamType,
    hlsTimeoutMs,
    retryNonce,
  ]);

  // 2. Overlay Canvas untuk ROI Trotoar (Poligon / Full-Frame / Mode Edit) + Bounding Box Deteksi AI
  const drawOverlay = useCallback((tracks: TrackedObjectOverlay[]) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const drawRoiLabel = (x: number, y: number, text: string, bgColor: string) => {
      ctx.save();
      ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(text).width;
      const lx = Math.max(12, Math.min(w - tw - 24, x));
      const ly = Math.max(24, Math.min(h - 12, y));
      ctx.fillStyle = bgColor;
      ctx.fillRect(lx, ly - 18, tw + 16, 22);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(text, lx + 8, ly - 3);
      ctx.restore();
    };

    // A. Mode Edit ROI interaktif (memuat ROI yang sudah ada; bisa pilih zona & geser titik langsung)
    if (isEditingRoiRef.current) {
      const zones = editZonesRef.current;
      const selIdx = Math.min(selectedZoneIdxRef.current, Math.max(0, zones.length - 1));

      zones.forEach((pts, zIdx) => {
        if (pts.length === 0) return;
        const isSelected = zIdx === selIdx;
        const isSecond = zIdx % 2 === 1;
        ctx.save();
        ctx.beginPath();
        pts.forEach(([nx, ny], idx) => {
          const px = nx * w;
          const py = ny * h;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        if (pts.length >= 3) {
          ctx.closePath();
          ctx.fillStyle = isSelected
            ? isSecond
              ? 'rgba(249, 115, 22, 0.24)'
              : 'rgba(239, 68, 68, 0.22)'
            : 'rgba(148, 163, 184, 0.14)';
          ctx.fill();
        }
        ctx.strokeStyle = isSelected ? (isSecond ? '#FB923C' : '#F87171') : '#CBD5E1';
        ctx.lineWidth = isSelected ? 3 : 2;
        ctx.setLineDash(isSelected ? [8, 5] : [6, 6]);
        ctx.stroke();
        ctx.setLineDash([]);

        pts.forEach(([nx, ny], idx) => {
          const px = nx * w;
          const py = ny * h;
          ctx.beginPath();
          ctx.arc(px, py, isSelected ? 8 : 5, 0, Math.PI * 2);
          ctx.fillStyle = isSelected ? (isSecond ? '#EA580C' : '#DC2626') : '#64748B';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#FFFFFF';
          ctx.stroke();

          if (isSelected) {
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.fillText(String(idx + 1), px - 3, py + 3.5);
          }
        });
        ctx.restore();

        const topPt = pts.reduce((acc, p) => (p[1] < acc[1] ? p : acc), pts[0]!);
        drawRoiLabel(
          topPt[0] * w,
          topPt[1] * h - 8,
          isSelected ? `ROI ${zIdx + 1}` : `ROI ${zIdx + 1}`,
          isSelected
            ? isSecond
              ? 'rgba(234, 88, 12, 0.94)'
              : 'rgba(220, 38, 38, 0.94)'
            : 'rgba(51, 65, 85, 0.85)',
        );
      });
    } else if (showRoiRef.current) {
      // B. Visual ROI Trotoar (1 atau multi poligon / full-frame)
      const polys = toRoiPolygons(activeRoiRef.current);
      if (polys.length > 0) {
        polys.forEach((poly, zIdx) => {
          const isSecond = zIdx % 2 === 1;
          ctx.save();
          ctx.beginPath();
          poly.forEach(([nx, ny], idx) => {
            const x = nx * w;
            const y = ny * h;
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
          ctx.fillStyle = isSecond ? 'rgba(249, 115, 22, 0.14)' : 'rgba(239, 68, 68, 0.14)';
          ctx.fill();
          ctx.strokeStyle = isSecond ? '#F97316' : '#EF4444';
          ctx.lineWidth = 3;
          ctx.setLineDash([10, 7]);
          ctx.stroke();
          ctx.setLineDash([]);

          for (const [nx, ny] of poly) {
            ctx.beginPath();
            ctx.arc(nx * w, ny * h, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = isSecond ? '#F97316' : '#EF4444';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#FFFFFF';
            ctx.stroke();
          }
          ctx.restore();

          const topPt = poly.reduce((acc, p) => (p[1] < acc[1] ? p : acc), poly[0]!);
          const lbl = polys.length > 1 ? `ROI TROTOAR ${zIdx + 1}` : 'ROI TROTOAR';
          drawRoiLabel(
            topPt[0] * w,
            topPt[1] * h - 6,
            lbl,
            isSecond ? 'rgba(234, 88, 12, 0.9)' : 'rgba(220, 38, 38, 0.9)',
          );
        });
      } else {
        const pad = 18;
        ctx.save();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.05)';
        ctx.fillRect(pad, pad, w - pad * 2, h - pad * 2);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([12, 8]);
        ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
        ctx.restore();

        drawRoiLabel(
          pad + 8,
          h - pad - 10,
          'ROI TROTOAR • AREA PENUH (FULL-FRAME)',
          'rgba(185, 28, 28, 0.85)',
        );
      }
    }

    // C. Bounding Box deteksi PKL nyata dari YOLO ONNX (khusus di dalam ROI aktif)
    if (aiEnabledRef.current) {
      for (const tr of tracks) {
        if (!tr.inRoi) continue;
        const x = tr.bboxNorm.x1 * w;
        const y = tr.bboxNorm.y1 * h;
        const bw = (tr.bboxNorm.x2 - tr.bboxNorm.x1) * w;
        const bh = (tr.bboxNorm.y2 - tr.bboxNorm.y1) * h;

        ctx.save();
        ctx.strokeStyle = tr.inRoi ? '#38BDF8' : '#94A3B8';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x, y, bw, bh);

        ctx.beginPath();
        ctx.arc(x + bw / 2, y + bh, 4, 0, Math.PI * 2);
        ctx.fillStyle = tr.inRoi ? '#EF4444' : '#94A3B8';
        ctx.fill();

        const pct = Math.round(tr.confidence * 100);
        const dwellLabel = tr.inRoi && tr.dwellSeconds > 0 ? ` • ${tr.dwellSeconds}s` : '';
        const label = `${tr.className} ${pct}%${dwellLabel}`;
        ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
        const textW = ctx.measureText(label).width;
        const badgeH = 24;
        const badgeY = Math.max(4, y - badgeH);

        ctx.fillStyle = tr.inRoi ? '#043FA5' : '#475569';
        ctx.fillRect(x, badgeY, textW + 16, badgeH);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, x + 8, badgeY + 16);
        ctx.restore();
      }
    }

    // D. Bounding Box hasil evaluasi & pemindaian sekitar dari Gemini Layer 2 (termasuk PKL yang terlewat YOLO)
    if (geminiBoxesRef.current.length > 0 && !isEditingRoiRef.current) {
      for (const box of geminiBoxesRef.current) {
        const x = box.x1 * w;
        const y = box.y1 * h;
        const bw = (box.x2 - box.x1) * w;
        const bh = (box.y2 - box.y1) * h;
        const color = box.missedByYolo ? '#F59E0B' : '#10B981';

        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        if (box.missedByYolo) ctx.setLineDash([8, 4]);
        ctx.strokeRect(x, y, bw, bh);
        ctx.setLineDash([]);

        const label = box.missedByYolo
          ? `Gemini +PKL • ${box.label}`
          : `Gemini ✓ • ${box.label}`;
        ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
        const textW = ctx.measureText(label).width;
        const badgeH = 22;
        const badgeY = Math.max(4, y - badgeH);
        ctx.fillStyle = color;
        ctx.fillRect(x, badgeY, textW + 14, badgeH);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, x + 7, badgeY + 15);
        ctx.restore();
      }
    }
  }, []);

  const showGeminiDetectedBoxes = useCallback(
    (boxes?: AiDetectedBoxDto[]) => {
      if (geminiBoxesTimerRef.current !== null) {
        window.clearTimeout(geminiBoxesTimerRef.current);
        geminiBoxesTimerRef.current = null;
      }
      if (!boxes || boxes.length === 0) return;
      geminiBoxesRef.current = boxes;
      drawOverlay(tracksRef.current);
      geminiBoxesTimerRef.current = window.setTimeout(() => {
        geminiBoxesRef.current = [];
        geminiBoxesTimerRef.current = null;
        drawOverlay(tracksRef.current);
      }, 12_000);
    },
    [drawOverlay],
  );

  // Helper ambil snapshot frame live (terkompresi <= 1.5 MB JPEG)
  const captureSnapshotBlob = useCallback(async (): Promise<Blob> => {
    const temp = document.createElement('canvas');
    temp.width = 960;
    temp.height = 540;
    const ctx = temp.getContext('2d');
    if (!ctx) throw new Error('Canvas snapshot tidak tersedia.');

    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) {
      throw new Error('Frame video kamera belum siap untuk ditangkap.');
    }

    try {
      ctx.drawImage(video, 0, 0, temp.width, temp.height);
      ctx.getImageData(0, 0, 1, 1);
    } catch {
      throw new Error('Frame video belum dapat dibaca dari kanvas saat ini.');
    }

    if (overlayCanvasRef.current) {
      ctx.drawImage(overlayCanvasRef.current, 0, 0, temp.width, temp.height);
    }

    return compressCanvasToJpegBlob(temp);
  }, []);

  // 3. Loop Inferensi adaptif (webgpu 1 FPS / wasm adaptif via Web Worker) via ONNX Runtime Web
  useEffect(() => {
    const tracker = getCameraTracker(camera.id);
    let active = true;
    let timerId: number | null = null;

    const runStep = async (): Promise<number | null> => {
      if (inferenceInFlightRef.current) return null;
      inferenceInFlightRef.current = true;

      try {
        if (!aiEnabledRef.current || streamStatusRef.current !== 'LIVE_HLS') {
          tracksRef.current = [];
          drawOverlay([]);
          const idleTelemetry: CctvLiveTelemetry = {
            streamStatus: streamStatusRef.current,
            aiBackend: aiBackendRef.current,
            inferenceMs: null,
            inRoiCount: 0,
            maxDwellSeconds: 0,
            activeViolatorsCount: 0,
            tracks: [],
          };
          setTelemetry(idleTelemetry);
          onTelemetryChangeRef.current?.(idleTelemetry);
          return null;
        }

        let detections: RawDetection[] = [];
        let elapsedMs: number | null = null;
        let usedBackend: YoloBackend | null = aiBackendRef.current;

        const videoEl = videoRef.current;
        const canRunOnRealVideo = Boolean(
          videoEl &&
            videoEl.readyState >= 2 &&
            videoEl.videoWidth > 0 &&
            videoEl.videoHeight > 0,
        );

        if (canRunOnRealVideo && videoEl) {
          try {
            // conf rendah (0.2) hanya untuk memperpanjang track yang sudah ada; track baru tetap
            // butuh >= TRACKER_BIRTH_CONF (hysteresis di CameraTracker). ROI-crop memperbesar PKL kecil.
            const out = await runYoloInference(videoEl, {
              confThresh: INFERENCE_CONF_THRESH,
              iouNms: 0.45,
              maxBoxArea: 0.15,
              roiPolygon: activeRoiRef.current,
              roiCrop: ROI_CROP_INFERENCE,
            });
            usedBackend = out.backend;
            if (aiBackendRef.current !== out.backend) {
              aiBackendRef.current = out.backend;
              setAiBackend(out.backend);
            }
            setModelStatus('ready');

            if (out.tainted) {
              detections = [];
              elapsedMs = null;
            } else {
              detections = out.detections;
              elapsedMs = out.inferenceMs;
            }
          } catch {
            detections = [];
            elapsedMs = null;
          }
        }

        if (!active) return elapsedMs;

        const step = tracker.update(detections, activeRoiRef.current, {
          violationThresholdSec,
          occlusionGraceSec,
          birthConf: TRACKER_BIRTH_CONF,
          confirmHits: 3,
          confirmWindow: 5,
        });

        tracksRef.current = step.tracks;
        drawOverlay(step.tracks);

        const nextTelemetry: CctvLiveTelemetry = {
          streamStatus: streamStatusRef.current,
          aiBackend: usedBackend,
          inferenceMs: elapsedMs,
          inRoiCount: step.inRoiCount,
          maxDwellSeconds: step.maxDwellSeconds,
          activeViolatorsCount: step.activeViolatorsCount,
          tracks: step.tracks,
        };
        setTelemetry(nextTelemetry);
        onTelemetryChangeRef.current?.(nextTelemetry);

        // Auto-Capture 1x ketika objek nyata mencapai state REPORTED
        if (step.newlyReportedCount > 0 && !autoCaptureInFlightRef.current) {
          autoCaptureInFlightRef.current = true;
          try {
            const snapshotBlob = await captureSnapshotBlob();
            const captureRes = await onViolationCapturedRef.current({
              cameraId: camera.id,
              source: 'AUTO_AI',
              currentActiveViolators: Math.max(1, step.activeViolatorsCount),
              maxConfidence: step.maxConfidence || 0.85,
              isSimulationMode: false,
              snapshotBlob,
              capturedAtIso: new Date().toISOString(),
            });
            showGeminiDetectedBoxes(captureRes.aiVerification?.detectedBoxes);
            tracker.markReportedAsSuppressed();
          } catch {
            // Biarkan tracker mencoba lagi / petugas tetap dapat manual capture
          } finally {
            autoCaptureInFlightRef.current = false;
          }
        }

        return elapsedMs;
      } finally {
        inferenceInFlightRef.current = false;
      }
    };

    const tick = async () => {
      if (!active) return;
      const lastElapsedMs = await runStep();
      if (!active) return;
      const isActive =
        aiEnabledRef.current && streamStatusRef.current === 'LIVE_HLS';
      const nextDelay = computeInferenceDelayMs(
        aiBackendRef.current,
        lastElapsedMs,
        isActive,
      );
      timerId = window.setTimeout(() => {
        void tick();
      }, nextDelay);
    };

    timerId = window.setTimeout(() => {
      void tick();
    }, 1000);

    return () => {
      active = false;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    camera.id,
    violationThresholdSec,
    occlusionGraceSec,
    drawOverlay,
    showGeminiDetectedBoxes,
    captureSnapshotBlob,
  ]);

  // Redraw overlay langsung ketika toggle visual AI/ROI atau draft titik ROI berubah
  useEffect(() => {
    drawOverlay(tracksRef.current);
  }, [aiEnabled, showRoi, activeRoi, isEditingRoi, editZones, selectedZoneIdx, drawOverlay]);

  // Sync status fullscreen
  useEffect(() => {
    const handler = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const getCanvasNormCoords = (clientX: number, clientY: number, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const nx = Number(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)).toFixed(4));
    const ny = Number(Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)).toFixed(4));
    return { nx, ny, rect };
  };

  const findNearbyVertex = (
    clientX: number,
    clientY: number,
    rect: DOMRect,
  ): { zoneIdx: number; ptIdx: number } | null => {
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const hitRadius = 16;
    const zones = editZonesRef.current;
    // Prioritaskan titik pada zona yang sedang dipilih terlebih dahulu
    const order = [
      selectedZoneIdxRef.current,
      ...zones.map((_, i) => i).filter((i) => i !== selectedZoneIdxRef.current),
    ];
    for (const zIdx of order) {
      const pts = zones[zIdx];
      if (!pts) continue;
      for (let ptIdx = 0; ptIdx < pts.length; ptIdx++) {
        const [nx, ny] = pts[ptIdx]!;
        if (Math.hypot(nx * rect.width - px, ny * rect.height - py) <= hitRadius) {
          return { zoneIdx: zIdx, ptIdx };
        }
      }
    }
    return null;
  };

  const handleOverlayPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!isEditingRoi || e.button !== 0) return;
    const coords = getCanvasNormCoords(e.clientX, e.clientY, e.currentTarget);
    if (!coords) return;
    const hit = findNearbyVertex(e.clientX, e.clientY, coords.rect);
    if (hit) {
      draggingVertexRef.current = hit;
      didDragRef.current = false;
      setSelectedZoneIdx(hit.zoneIdx);
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      draggingVertexRef.current = null;
      didDragRef.current = false;
    }
  };

  const handleOverlayPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!isEditingRoi || !draggingVertexRef.current) return;
    const coords = getCanvasNormCoords(e.clientX, e.clientY, e.currentTarget);
    if (!coords) return;
    const { zoneIdx, ptIdx } = draggingVertexRef.current;
    didDragRef.current = true;
    setEditZones((prev) =>
      prev.map((pts, zi) =>
        zi === zoneIdx
          ? pts.map((pt, pi) => (pi === ptIdx ? ([coords.nx, coords.ny] as [number, number]) : pt))
          : pts,
      ),
    );
  };

  const handleOverlayPointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!isEditingRoi || e.button !== 0) return;
    if (draggingVertexRef.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      draggingVertexRef.current = null;
      return;
    }
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    const coords = getCanvasNormCoords(e.clientX, e.clientY, e.currentTarget);
    if (!coords) return;
    setEditZones((prev) => {
      const next = prev.length > 0 ? [...prev] : [[]];
      const idx = Math.min(selectedZoneIdxRef.current, next.length - 1);
      next[idx] = [...(next[idx] ?? []), [coords.nx, coords.ny]];
      return next;
    });
  };

  const handleOverlayContextMenu = (e: MouseEvent<HTMLCanvasElement>) => {
    if (!isEditingRoi) return;
    e.preventDefault();
    const coords = getCanvasNormCoords(e.clientX, e.clientY, e.currentTarget);
    if (!coords) return;
    const hit = findNearbyVertex(e.clientX, e.clientY, coords.rect);
    if (!hit) return;
    setEditZones((prev) =>
      prev.map((pts, zi) => (zi === hit.zoneIdx ? pts.filter((_, pi) => pi !== hit.ptIdx) : pts)),
    );
  };

  const toggleEditRoi = () => {
    setRoiError(null);
    if (isEditingRoi) {
      setIsEditingRoi(false);
      setEditZones([]);
      setSelectedZoneIdx(0);
    } else {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      const existing = toRoiPolygons(activeRoi).map((poly) =>
        poly.map(([x, y]) => [x, y] as [number, number]),
      );
      setShowRoi(true);
      setEditZones(existing.length > 0 ? existing : [[]]);
      setSelectedZoneIdx(0);
      setIsEditingRoi(true);
    }
  };

  const handleSaveRoi = async (polygon: NormalizedPolygon | null) => {
    setIsSavingRoi(true);
    setRoiError(null);
    try {
      await cctvApi.updateRoi(camera.id, polygon);
      activeRoiRef.current = polygon;
      setActiveRoi(polygon);
      getCameraTracker(camera.id).reset();
      tracksRef.current = [];
      drawOverlay([]);
      setIsEditingRoi(false);
      setEditZones([]);
      setSelectedZoneIdx(0);
      setShowRoi(true);
    } catch (err) {
      setRoiError(err instanceof Error ? err.message : 'Gagal menyimpan ROI ke server.');
    } finally {
      setIsSavingRoi(false);
    }
  };

  const buildDraftRoiPayload = (): NormalizedPolygon | null => {
    const valid = editZones.filter((pts) => pts.length >= 3);
    if (valid.length === 0) return null;
    return valid.length === 1 ? valid[0]! : valid;
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await containerRef.current.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Abaikan jika browser membatasi fullscreen
    }
  };

  const handleManualCapture = async () => {
    if (isCapturing || streamStatus !== 'LIVE_HLS') return;
    setIsCapturing(true);
    try {
      const snapshotBlob = await captureSnapshotBlob();
      const maxConf =
        telemetry.tracks.reduce((acc, t) => Math.max(acc, t.confidence), 0) || 0.85;
      const captureRes = await onViolationCaptured({
        cameraId: camera.id,
        source: 'MANUAL',
        currentActiveViolators: Math.max(1, telemetry.inRoiCount || telemetry.activeViolatorsCount),
        maxConfidence: maxConf,
        isSimulationMode: false,
        snapshotBlob,
        capturedAtIso: new Date().toISOString(),
      });
      showGeminiDetectedBoxes(captureRes.aiVerification?.detectedBoxes);
    } finally {
      setIsCapturing(false);
    }
  };

  const activeRoiPolygons = toRoiPolygons(activeRoi);
  const hasRoi = activeRoiPolygons.length > 0;
  const safeSelectedZoneIdx = Math.min(selectedZoneIdx, Math.max(0, editZones.length - 1));
  const selectedZonePts = editZones[safeSelectedZoneIdx] ?? [];
  const draftReadyZones = editZones.filter((pts) => pts.length >= 3).length;
  const canCapture = streamStatus === 'LIVE_HLS';

  return (
    <div className="animate-patra-enter space-y-3.5 sm:space-y-4">
      {/* Unified Video Card (+ Integrated Mobile Bottom Toggle Bar matching Inspect Mobile mockup) */}
      <div className="overflow-hidden rounded-2xl shadow-lg ring-1 ring-primary/15">
        {/* Full-width 16:9 Live CCTV Video Frame */}
        <div
          ref={containerRef}
          className={cn(
            'relative w-full overflow-hidden bg-video-frame',
            isFullscreen
              ? 'flex h-screen w-screen items-center justify-center bg-black'
              : 'aspect-video',
          )}
        >
          {/* Dedicated 16:9 Stage (preserves exact proportion & AI/ROI alignment in fullscreen) */}
          <div
            className={cn(
              'relative overflow-hidden bg-video-frame',
              isFullscreen
                ? 'aspect-video w-[min(100vw,calc(100vh*16/9))] max-h-full max-w-full'
                : 'h-full w-full',
            )}
          >
            <video
              ref={videoRef}
              className={cn(
                'h-full w-full object-fill transition-opacity duration-500',
                streamStatus === 'LIVE_HLS' ? 'opacity-100' : 'opacity-20',
              )}
              muted
              playsInline
            />

            {/* Subtle AI Vision Scanline Sweep Animation saat LIVE + AI aktif */}
            {streamStatus === 'LIVE_HLS' && aiEnabled && !isEditingRoi && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="animate-patra-scan h-16 w-full bg-gradient-to-b from-transparent via-sky-400/15 to-transparent" />
              </div>
            )}

            {/* Transparent AI & ROI Canvas Overlay */}
            <canvas
              ref={overlayCanvasRef}
              width={960}
              height={540}
              onPointerDown={handleOverlayPointerDown}
              onPointerMove={handleOverlayPointerMove}
              onPointerUp={handleOverlayPointerUp}
              onContextMenu={handleOverlayContextMenu}
              className={cn(
                'absolute inset-0 h-full w-full touch-none',
                isEditingRoi ? 'z-10 cursor-crosshair' : 'pointer-events-none',
              )}
            />
          </div>

          {/* Loading Overlay saat menghubungkan stream */}
          {streamStatus === 'INITIALIZING' && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-950/55 px-4 text-center text-white backdrop-blur-[2px]">
              <div className="animate-patra-glow flex h-10 w-10 items-center justify-center rounded-full bg-primary/30 ring-1 ring-accent/50 sm:h-14 sm:w-14">
                <Loader2 className="h-5 w-5 animate-spin text-accent sm:h-7 sm:w-7" />
              </div>
              <p className="mt-2 text-xs font-semibold tracking-tight sm:mt-3 sm:text-sm">
                Menghubungkan Live CCTV {camera.city}...
              </p>
              <p className="mt-0.5 truncate text-[11px] text-blue-100/75 sm:mt-1 sm:text-xs">
                {camera.name}
              </p>
            </div>
          )}

          {/* Offline / Error Overlay (tanpa mode simulasi palsu) */}
          {streamStatus === 'ERROR' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-gradient-to-br from-[#0F1B36] via-[#0B132B] to-[#070C1C] px-4 py-3 text-center text-white sm:px-6">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-red-500/15 text-red-300 ring-1 ring-red-400/30 sm:h-14 sm:w-14">
                <WifiOff className="h-5 w-5 sm:h-7 sm:w-7" />
              </div>
              <h3 className="mt-2 text-sm font-bold text-white sm:mt-4 sm:text-base">
                Kamera CCTV Sedang Offline
              </h3>
              <p className="mt-1 line-clamp-2 max-w-md text-[11px] leading-snug text-slate-300 sm:mt-1.5 sm:line-clamp-none sm:text-xs sm:leading-relaxed">
                {offlineReason ??
                  'Feed langsung dari server Pemda belum merespons. Silakan coba muat ulang atau pilih kamera rekomendasi di bawah.'}
              </p>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-1.5 text-[11px] font-semibold text-white shadow transition hover:scale-[1.02] hover:bg-primary/90 active:scale-[0.98] sm:mt-4 sm:gap-2 sm:px-4 sm:py-2 sm:text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Coba Hubungkan Ulang</span>
              </button>
            </div>
          )}

          {/* Top-Left Stream & AI Model Status Pill (disembunyikan saat Edit ROI agar 100% video bebas hambatan) */}
          {!isEditingRoi && (
            <div className="absolute left-2.5 top-2.5 z-20 flex flex-wrap items-center gap-1.5 sm:left-4 sm:top-4 sm:gap-2">
            {streamStatus === 'INITIALIZING' && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm sm:px-3 sm:py-1 sm:text-xs">
                <Loader2 className="h-3 w-3 animate-spin text-accent sm:h-3.5 sm:w-3.5" />
                Menghubungkan Live HLS...
              </span>
            )}
            {streamStatus === 'LIVE_HLS' && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/85 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 backdrop-blur-sm sm:px-3 sm:py-1 sm:text-xs">
                <Radio className="h-3 w-3 animate-pulse text-emerald-400 sm:h-3.5 sm:w-3.5" />
                LIVE HLS • {camera.city}
              </span>
            )}
            {streamStatus === 'ERROR' && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-red-950/85 px-2 py-0.5 text-[10px] font-semibold text-red-200 backdrop-blur-sm sm:px-3 sm:py-1 sm:text-xs">
                <WifiOff className="h-3 w-3 text-red-400 sm:h-3.5 sm:w-3.5" />
                Kamera Offline
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/80 px-2 py-0.5 font-mono text-[10px] font-medium text-blue-100 backdrop-blur-sm sm:gap-1.5 sm:px-2.5 sm:py-1 sm:text-[11px]">
              <Cpu className="h-3 w-3 text-accent" />
              {modelStatus === 'loading'
                ? 'Memuat best.onnx...'
                : modelStatus === 'ready'
                  ? `YOLO ONNX (${(aiBackend ?? 'wasm').toUpperCase()})${telemetry.inferenceMs ? ` • ${telemetry.inferenceMs}ms` : ''}`
                  : 'Model ONNX Error'}
            </span>
            <span className="hidden rounded-full bg-slate-900/75 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-sm sm:inline-flex">
              {hasRoi
                ? activeRoiPolygons.length > 1
                  ? `ROI Trotoar (${activeRoiPolygons.length} zona)`
                  : `ROI Trotoar (${activeRoiPolygons[0]!.length} titik)`
                : 'Area Penuh (Full-Frame)'}
            </span>
          </div>
          )}

          {/* Mobile Compact Fullscreen Corner Button (disembunyikan saat Edit ROI) */}
          {!isEditingRoi && (
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
              className="absolute bottom-2.5 right-2.5 z-20 flex h-8 w-8 items-center justify-center rounded-lg bg-[#9EC1EB]/85 text-primary shadow backdrop-blur-sm transition hover:bg-[#9EC1EB] md:hidden"
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </button>
          )}

          {/* Desktop Bottom-Right Floating Controls (disembunyikan saat Edit ROI agar sudut bawah video bebas diklik) */}
          {!isEditingRoi && (
            <div className="absolute bottom-4 right-4 z-20 hidden flex-wrap items-center gap-2 md:flex">
            {/* Edit ROI Trotoar Button */}
            <button
              type="button"
              onClick={toggleEditRoi}
              className={cn(
                'flex h-[52px] min-w-[76px] flex-col items-center justify-center rounded-xl px-3 shadow-md backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 active:translate-y-0',
                isEditingRoi
                  ? 'bg-red-600 text-white hover:bg-red-500'
                  : 'bg-[#9EC1EB]/90 text-primary hover:bg-[#9EC1EB]',
              )}
            >
              <Pencil className="h-4 w-4" />
              <span className="mt-1 text-[11px] font-semibold leading-none">
                {isEditingRoi ? 'Editing...' : 'Atur ROI'}
              </span>
            </button>

            {/* AI Detection Toggle */}
            <button
              type="button"
              onClick={() => setAiEnabled((prev) => !prev)}
              className="flex flex-col items-center rounded-xl bg-[#9EC1EB]/90 px-3.5 py-2 text-primary shadow-md backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#9EC1EB] active:translate-y-0"
            >
              <span className="text-[11px] font-semibold leading-none">AI Detection</span>
              <span className="mt-1.5 flex items-center gap-2">
                <span
                  className={cn(
                    'relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-200',
                    aiEnabled ? 'bg-primary' : 'bg-white/90',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-3.5 w-3.5 transform rounded-full transition-transform duration-200',
                      aiEnabled
                        ? 'translate-x-[18px] bg-white'
                        : 'translate-x-1 bg-slate-300',
                    )}
                  />
                </span>
                <span className="w-6 text-left text-[11px] font-bold">
                  {aiEnabled ? 'ON' : 'OFF'}
                </span>
              </span>
            </button>

            {/* Show ROI Trotoar Toggle */}
            <button
              type="button"
              onClick={() => setShowRoi((prev) => !prev)}
              title={
                hasRoi
                  ? 'Menyembunyikan/menampilkan garis visual ROI tanpa mematikan pengecekan zona'
                  : 'Menampilkan batas area pantau Full-Frame (klik Atur ROI untuk menggambar poligon trotoar)'
              }
              className="flex flex-col items-center rounded-xl bg-[#9EC1EB]/90 px-3.5 py-2 text-primary shadow-md backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#9EC1EB] active:translate-y-0"
            >
              <span className="text-[11px] font-semibold leading-none">Show ROI Trotoar</span>
              <span className="mt-1.5 flex items-center gap-2">
                <span
                  className={cn(
                    'relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-200',
                    showRoi ? 'bg-primary' : 'bg-white/90',
                  )}
                >
                  <span
                    className={cn(
                      'inline-block h-3.5 w-3.5 transform rounded-full transition-transform duration-200',
                      showRoi
                        ? 'translate-x-[18px] bg-white'
                        : 'translate-x-1 bg-slate-300',
                    )}
                  />
                </span>
                <span className="w-6 text-left text-[11px] font-bold">
                  {showRoi ? 'ON' : 'OFF'}
                </span>
              </span>
            </button>

            {/* Fullscreen Button */}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="flex h-[52px] min-w-[76px] flex-col items-center justify-center rounded-xl bg-[#9EC1EB]/90 px-3 text-primary shadow-md backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#9EC1EB] active:translate-y-0"
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
              <span className="mt-1 text-[11px] font-semibold leading-none">
                {isFullscreen ? 'Exit' : 'Fullscreen'}
              </span>
            </button>
          </div>
          )}
        </div>

        {/* Docked Edit ROI Bar tepat di bawah video (0% menutupi frame CCTV, selaras palet PATRA) */}
        {isEditingRoi && (
          <div className="animate-patra-enter border-t border-primary/15 bg-[#EAF2FC] px-3.5 py-2.5 text-primary sm:px-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {editZones.map((pts, idx) => {
                  const active = idx === safeSelectedZoneIdx;
                  return (
                    <button
                      key={`roi-zone-${idx}`}
                      type="button"
                      disabled={isSavingRoi}
                      onClick={() => setSelectedZoneIdx(idx)}
                      title={`Pilih & edit ROI ${idx + 1} (${pts.length} titik)`}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-50',
                        active
                          ? 'bg-primary text-white shadow-sm'
                          : 'bg-white text-primary ring-1 ring-primary/20 hover:bg-primary/5',
                      )}
                    >
                      <span
                        className={cn(
                          'h-2 w-2 rounded-full',
                          idx % 2 === 1 ? 'bg-orange-400' : 'bg-red-500',
                          active && 'ring-2 ring-white/80',
                        )}
                      />
                      ROI {idx + 1} ({pts.length})
                    </button>
                  );
                })}
                {editZones.length < 4 && (
                  <button
                    type="button"
                    disabled={isSavingRoi}
                    onClick={() => {
                      const nextIdx = editZones.length;
                      setEditZones((prev) => [...prev, []]);
                      setSelectedZoneIdx(nextIdx);
                    }}
                    title="Tambah zona ROI trotoar terpisah (maks 4 zona)"
                    className="inline-flex items-center rounded-full border border-dashed border-primary/40 bg-white/80 px-3 py-1 text-xs font-semibold text-primary transition hover:bg-white disabled:opacity-50"
                  >
                    + ROI {editZones.length + 1}
                  </button>
                )}
                {(editZones.length > 1 || selectedZonePts.length > 0) && (
                  <button
                    type="button"
                    disabled={isSavingRoi}
                    onClick={() => {
                      if (editZones.length > 1) {
                        setEditZones((prev) => prev.filter((_, i) => i !== safeSelectedZoneIdx));
                        setSelectedZoneIdx((prev) => Math.max(0, prev - 1));
                      } else {
                        setEditZones([[]]);
                      }
                    }}
                    className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-red-600 ring-1 ring-red-200 transition hover:bg-red-50 disabled:opacity-50"
                  >
                    {editZones.length > 1 ? `Hapus ROI ${safeSelectedZoneIdx + 1}` : 'Reset'}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={selectedZonePts.length === 0 || isSavingRoi}
                  onClick={() => {
                    setEditZones((prev) =>
                      prev.map((pts, i) => (i === safeSelectedZoneIdx ? pts.slice(0, -1) : pts)),
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-primary ring-1 ring-primary/20 transition hover:bg-primary/5 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Undo
                </button>
                {hasRoi && (
                  <button
                    type="button"
                    disabled={isSavingRoi}
                    onClick={() => void handleSaveRoi(null)}
                    className="inline-flex items-center rounded-xl bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-700 ring-1 ring-amber-300 transition hover:bg-amber-50 disabled:opacity-50"
                  >
                    Full-Frame
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingRoi}
                  onClick={toggleEditRoi}
                  className="inline-flex items-center gap-1 rounded-xl bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200 transition hover:bg-white"
                >
                  <X className="h-3.5 w-3.5" />
                  Batal
                </button>
                <button
                  type="button"
                  disabled={draftReadyZones === 0 || isSavingRoi}
                  onClick={() => void handleSaveRoi(buildDraftRoiPayload())}
                  className="inline-flex items-center gap-1 rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-primary/90 disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  Simpan ROI{draftReadyZones > 1 ? ` (${draftReadyZones})` : ''}
                </button>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-primary/75">
              <span>
                {selectedZonePts.length < 3
                  ? `Edit ROI ${safeSelectedZoneIdx + 1}: klik minimal 3 titik di atas video (${selectedZonePts.length}/3).`
                  : `Edit ROI ${safeSelectedZoneIdx + 1}: geser titik untuk ubah • klik area kosong tambah titik • klik kanan titik untuk hapus.`}
              </span>
              {roiError && (
                <span className="rounded-lg bg-red-100 px-2 py-0.5 font-semibold text-red-700 ring-1 ring-red-200">
                  {roiError}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Integrated Mobile Bottom Toggle Bar (disembunyikan saat Edit ROI agar tidak dobel bar) */}
        {!isEditingRoi && (
        <div className="flex items-center justify-between gap-2 bg-[#9EC1EB] px-3 py-2.5 text-primary md:hidden">
          <button
            type="button"
            onClick={() => setAiEnabled((prev) => !prev)}
            className="flex min-w-0 items-center gap-2"
          >
            <span className="whitespace-nowrap text-[11px] font-semibold">AI Detection</span>
            <span
              className={cn(
                'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200',
                aiEnabled ? 'bg-primary' : 'bg-white/90',
              )}
            >
              <span
                className={cn(
                  'inline-block h-3.5 w-3.5 transform rounded-full transition-transform duration-200',
                  aiEnabled ? 'translate-x-[18px] bg-white' : 'translate-x-1 bg-slate-300',
                )}
              />
            </span>
          </button>

          <span className="h-5 w-px shrink-0 bg-primary/20" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setShowRoi((prev) => !prev)}
            className="flex min-w-0 items-center gap-2"
          >
            <span className="whitespace-nowrap text-[11px] font-semibold">Show ROI Trotoar</span>
            <span
              className={cn(
                'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200',
                showRoi ? 'bg-primary' : 'bg-white/90',
              )}
            >
              <span
                className={cn(
                  'inline-block h-3.5 w-3.5 transform rounded-full transition-transform duration-200',
                  showRoi ? 'translate-x-[18px] bg-white' : 'translate-x-1 bg-slate-300',
                )}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={toggleEditRoi}
            aria-label="Atur ROI Trotoar"
            title={isEditingRoi ? 'Batal Edit ROI' : 'Atur ROI Trotoar'}
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-sm transition',
              isEditingRoi
                ? 'bg-red-600 text-white'
                : 'bg-white/80 text-primary hover:bg-white',
            )}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </div>
        )}
      </div>

      {/* Status Alert Banner & 2-Column Action Buttons (matching Inspect - Mobile.png) */}
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        {/* Real-Time Detection Status Pill */}
        <div
          className={cn(
            'flex flex-1 items-center gap-2.5 rounded-xl px-4 py-3 text-xs font-semibold transition-colors duration-300 sm:gap-3 sm:text-sm',
            streamStatus === 'ERROR'
              ? 'border border-red-200 bg-red-50 text-red-800'
              : telemetry.inRoiCount > 0 && aiEnabled
                ? 'animate-patra-glow bg-[#FDE2E2] text-[#B91C1C]'
                : 'border border-emerald-200/80 bg-emerald-50 text-emerald-800',
          )}
        >
          {streamStatus === 'ERROR' ? (
            <>
              <WifiOff className="h-5 w-5 shrink-0 text-red-600" />
              <span>Kamera sedang offline, pilih kamera aktif lainnya pada rekomendasi di bawah.</span>
            </>
          ) : telemetry.inRoiCount > 0 && aiEnabled ? (
            <>
              <AlertTriangle className="h-5 w-5 shrink-0 fill-red-700 text-white" />
              <span className="leading-snug">
                {telemetry.inRoiCount} PKL Terdeteksi di Zona Terlarang{' '}
                <span className="font-mono">
                  • {telemetry.maxDwellSeconds}s / {violationThresholdSec}s
                </span>
              </span>
            </>
          ) : (
            <>
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />
              <span>
                {aiEnabled
                  ? 'Area Terpantau Aman • 0 PKL di ROI Trotoar'
                  : 'Deteksi AI Dijeda (Video Live Tetap Berjalan)'}
              </span>
            </>
          )}
        </div>

        {/* Right Primary Actions (2-column grid on mobile: View on Map left, Capture & Report right) */}
        <div className="grid w-full grid-cols-2 items-start gap-2.5 md:flex md:w-auto md:flex-wrap">
          {onViewOnMap && (
            <button
              type="button"
              onClick={onViewOnMap}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-primary/90 active:translate-y-0 sm:px-4 sm:text-sm md:order-2 md:w-auto"
            >
              <MapIcon className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">View on Map</span>
            </button>
          )}

          <div
            className={cn(
              'flex flex-col items-center md:order-1',
              !onViewOnMap && 'col-span-2',
            )}
          >
            <button
              type="button"
              disabled={isCapturing || !canCapture}
              onClick={() => void handleManualCapture()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2.5 text-xs font-semibold text-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-primary/90 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4 sm:text-sm md:w-auto"
            >
              {isCapturing ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Camera className="h-4 w-4 shrink-0" />
              )}
              <span className="whitespace-nowrap">Capture &amp; Report</span>
            </button>
            <span className="mt-1 text-center text-[10.5px] font-medium text-primary/75 sm:text-[11px]">
              Auto-capture active ({violationThresholdSec}s)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

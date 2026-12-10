import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { z } from 'zod';
import config from '../config/config.js';
import type {
  AiDetectedBoxDto,
  AiObservedObjectType,
  AiVerificationSummaryDto,
} from '../interface/index.js';

const AI_OBSERVED_OBJECT_TYPES = [
  'PKL_GEROBAK',
  'PKL_TENDA_LAPAK',
  'MOTOR_PARKIR',
  'GEROBAK_SAMPAH',
  'KENDARAAN_MELINTAS',
  'PEJALAN_KAKI',
  'BANGUNAN_TOKO',
  'TIDAK_JELAS',
  'LAINNYA',
] as const satisfies readonly AiObservedObjectType[];

const geminiDetectedBoxSchema = z.object({
  label: z.string().trim().min(1).max(60),
  box_2d: z.tuple([
    z.number().min(0).max(1000),
    z.number().min(0).max(1000),
    z.number().min(0).max(1000),
    z.number().min(0).max(1000),
  ]),
  missedByYolo: z.boolean().default(false),
});

export const geminiVerdictSchema = z.object({
  isValidPklViolation: z.boolean(),
  confidence: z.number().min(0).max(1),
  observedObjectType: z.enum(AI_OBSERVED_OBJECT_TYPES),
  estimatedPklCount: z.number().int().min(0).max(500),
  isOnRestrictedArea: z.boolean(),
  reason: z.string().trim().min(1).max(400),
  detectedBoxes: z.array(geminiDetectedBoxSchema).max(20).optional().default([]),
});

export function normalizeGeminiDetectedBoxes(
  rawBoxes: ReadonlyArray<{
    label: string;
    box_2d: [number, number, number, number];
    missedByYolo?: boolean;
  }> = [],
): AiDetectedBoxDto[] {
  const out: AiDetectedBoxDto[] = [];
  for (const item of rawBoxes) {
    const [ymin, xmin, ymax, xmax] = item.box_2d;
    const x1 = Math.max(0, Math.min(1, xmin / 1000));
    const y1 = Math.max(0, Math.min(1, ymin / 1000));
    const x2 = Math.max(0, Math.min(1, xmax / 1000));
    const y2 = Math.max(0, Math.min(1, ymax / 1000));
    if (x2 - x1 < 0.01 || y2 - y1 < 0.01) continue;
    out.push({
      x1: Number(x1.toFixed(4)),
      y1: Number(y1.toFixed(4)),
      x2: Number(x2.toFixed(4)),
      y2: Number(y2.toFixed(4)),
      label: item.label.trim() || 'PKL',
      missedByYolo: Boolean(item.missedByYolo),
    });
  }
  return out;
}

export type GeminiVerdictPayload = z.infer<typeof geminiVerdictSchema>;

export interface AiVerificationInput {
  imageBuffer: Buffer;
  mimeType: string;
  cameraName: string;
  address: string;
  yoloDetectedCount: number;
  yoloMaxConfidence: number;
  isSimulationMode: boolean;
}

export interface AiVerificationServicePort {
  verifyPklSnapshot(input: AiVerificationInput): Promise<AiVerificationSummaryDto>;
}

export interface GeminiInteractionResponseLike {
  output_text?: string | null;
  steps?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
}

export interface GeminiInteractionRequest {
  model: string;
  store: false;
  system_instruction: string;
  input: [
    { type: 'text'; text: string },
    {
      type: 'image';
      data: string;
      mime_type: 'image/jpeg' | 'image/png' | 'image/webp';
    },
  ];
  response_format: {
    type: 'text';
    mime_type: 'application/json';
    schema: Record<string, unknown>;
  };
}

export type GeminiInteractionInvoker = (
  request: GeminiInteractionRequest,
  signal?: AbortSignal,
) => Promise<GeminiInteractionResponseLike>;

export interface GeminiVisionVerifierOptions {
  apiKey?: string;
  enabled?: boolean;
  model?: string;
  fallbackModels?: string[];
  timeoutMs?: number;
  minRejectConfidence?: number;
  invokeInteraction?: GeminiInteractionInvoker;
}

const SYSTEM_INSTRUCTION = [
  'Anda adalah verifier & detector Vision Layer 2 untuk sistem PATRA (Pantauan Transparan Ruang Publik).',
  'Pada gambar CCTV bisa terdapat kotak deteksi biru dari YOLO Layer 1 dan poligon garis putus-putus merah/oranye (ROI trotoar/bahu jalan).',
  'Tugas Anda DUA hal sekaligus:',
  '1) Validasi kotak biru YOLO (jika ada): pastikan benar-benar PKL menetap (gerobak/tenda/lapak dagangan di trotoar/bahu jalan), bukan False Positive seperti becak/bentor, water barrier/separator jalan, silau lampu kendaraan, tiang rambu/panel listrik, bangku taman, motor/mobil parkir, gerobak sampah, kendaraan melintas, pejalan kaki, atau dagangan di dalam teras ruko privat.',
  '2) Periksa SELURUH area sekitar (terutama di dalam/tepi ROI trotoar & bahu jalan) apakah masih ada gerobak/tenda/lapak PKL lain yang TERLEWAT (belum punya kotak biru YOLO). Jika ada, masukkan bounding box-nya ke `detectedBoxes` dengan `missedByYolo: true` dan format `box_2d: [ymin, xmin, ymax, xmax]` skala 0..1000.',
  'Untuk setiap PKL valid yang sudah punya kotak biru YOLO, masukkan juga ke `detectedBoxes` dengan `missedByYolo: false`. Jika tidak ada PKL valid sama sekali di seluruh area, kosongkan `detectedBoxes` dan set `isValidPklViolation: false`.',
  'Berikan `reason` singkat, objektif, dalam bahasa Indonesia (sebutkan jika ada PKL tambahan di sekitar yang terlewat YOLO).',
].join(' ');

const VERDICT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    isValidPklViolation: {
      type: 'boolean',
      description:
        'True jika terlihat pedagang kaki lima (gerobak/tenda/lapak dagangan) di trotoar/bahu jalan/area publik terlarang, baik yang sudah terdeteksi YOLO maupun yang baru ditemukan Gemini di sekitarnya.',
    },
    confidence: {
      type: 'number',
      minimum: 0,
      maximum: 1,
      description: 'Tingkat keyakinan evaluasi antara 0.0 hingga 1.0.',
    },
    observedObjectType: {
      type: 'string',
      enum: [...AI_OBSERVED_OBJECT_TYPES],
    },
    estimatedPklCount: {
      type: 'integer',
      minimum: 0,
      maximum: 500,
      description: 'Total seluruh PKL valid di area terlarang (termasuk yang terlewat YOLO).',
    },
    isOnRestrictedArea: {
      type: 'boolean',
      description:
        'True jika objek berada di trotoar, bahu jalan, atau area publik terlarang.',
    },
    reason: {
      type: 'string',
      description: 'Alasan singkat dalam bahasa Indonesia (1-2 kalimat).',
    },
    detectedBoxes: {
      type: 'array',
      description:
        'Daftar bounding box seluruh PKL valid (gerobak/tenda/lapak) yang ditemukan pada gambar, termasuk yang terlewat oleh YOLO.',
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description: 'Nama singkat objek PKL, mis. "Gerobak PKL" atau "Lapak/Tenda PKL".',
          },
          box_2d: {
            type: 'array',
            description: 'Koordinat [ymin, xmin, ymax, xmax] dalam rentang integer/float 0..1000.',
            items: { type: 'number' },
            minItems: 4,
            maxItems: 4,
          },
          missedByYolo: {
            type: 'boolean',
            description: 'True jika objek PKL ini belum memiliki kotak biru YOLO di gambar.',
          },
        },
        required: ['label', 'box_2d', 'missedByYolo'],
        additionalProperties: false,
      },
    },
  },
  required: [
    'isValidPklViolation',
    'confidence',
    'observedObjectType',
    'estimatedPklCount',
    'isOnRestrictedArea',
    'reason',
    'detectedBoxes',
  ],
  additionalProperties: false,
};

function normalizeImageMimeType(
  raw: string,
): 'image/jpeg' | 'image/png' | 'image/webp' {
  const lower = raw.trim().toLowerCase();
  if (lower === 'image/png') return 'image/png';
  if (lower === 'image/webp') return 'image/webp';
  return 'image/jpeg';
}

function extractResponseText(response: GeminiInteractionResponseLike): string {
  if (typeof response.output_text === 'string' && response.output_text.trim()) {
    return response.output_text.trim();
  }
  if (Array.isArray(response.steps)) {
    for (let i = response.steps.length - 1; i >= 0; i--) {
      const step = response.steps[i];
      if (!step || !Array.isArray(step.content)) continue;
      const texts = step.content
        .filter((part) => part?.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text!.trim())
        .filter(Boolean);
      if (texts.length > 0) {
        return texts.join('\n');
      }
    }
  }
  return '';
}

function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1]!.trim() : trimmed;
}

function buildFallbackSummary(
  model: string,
  latencyMs: number,
  fallbackReason: string,
  reason: string,
  partial?: GeminiVerdictPayload,
): AiVerificationSummaryDto {
  return {
    status: 'FALLBACK_UNVERIFIED',
    model,
    isValidPklViolation: partial ? partial.isValidPklViolation : null,
    confidence: partial ? partial.confidence : null,
    observedObjectType: partial ? partial.observedObjectType : null,
    estimatedPklCount: partial ? partial.estimatedPklCount : null,
    isOnRestrictedArea: partial ? partial.isOnRestrictedArea : null,
    reason,
    latencyMs,
    fallbackReason,
  };
}

export function createGeminiVisionVerifier(
  options: GeminiVisionVerifierOptions = {},
): AiVerificationServicePort {
  const apiKey = (options.apiKey ?? config.geminiApiKey).trim();
  const hasCustomInvoker = Boolean(options.invokeInteraction);
  const enabled =
    options.enabled ??
    (hasCustomInvoker ? true : config.geminiVerificationEnabled);
  const model =
    (options.model ?? config.geminiVisionModel).trim() || 'gemini-3.5-flash-lite';
  const rawFallbacks =
    options.fallbackModels ??
    (hasCustomInvoker ? [] : config.geminiVisionFallbackModels);
  const modelChain = Array.from(
    new Set([model, ...rawFallbacks.map((m) => m.trim()).filter(Boolean)]),
  );
  const timeoutMs = Math.min(
    25000,
    Math.max(100, options.timeoutMs ?? config.geminiVerificationTimeoutMs),
  );
  const minRejectConfidence = Math.min(
    1,
    Math.max(0.1, options.minRejectConfidence ?? config.geminiRejectMinConfidence),
  );

  let cachedClient: GoogleGenAI | null = null;
  const invokeInteraction: GeminiInteractionInvoker =
    options.invokeInteraction ??
    (async (request, signal) => {
      if (!cachedClient) {
        cachedClient = new GoogleGenAI({ apiKey });
      }
      const [textPart, imagePart] = request.input;
      const response = await cachedClient.models.generateContent({
        model: request.model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: textPart.text },
              {
                inlineData: {
                  mimeType: imagePart.mime_type,
                  data: imagePart.data,
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: request.system_instruction,
          responseMimeType: request.response_format.mime_type,
          responseJsonSchema: request.response_format.schema,
          temperature: 0.1,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          ...(signal ? { abortSignal: signal } : {}),
        },
      });
      return { output_text: response.text ?? '' };
    });

  return {
    async verifyPklSnapshot(
      input: AiVerificationInput,
    ): Promise<AiVerificationSummaryDto> {
      if (!enabled || (!hasCustomInvoker && !apiKey)) {
        return {
          status: 'SKIPPED',
          model: null,
          isValidPklViolation: null,
          confidence: null,
          observedObjectType: null,
          estimatedPklCount: null,
          isOnRestrictedArea: null,
          reason: 'Verifikasi Layer 2 Gemini tidak aktif.',
          latencyMs: 0,
        };
      }

      if (!input.imageBuffer || input.imageBuffer.length === 0) {
        return buildFallbackSummary(
          model,
          0,
          'EMPTY_IMAGE_BUFFER',
          'Snapshot kosong; laporan diteruskan dengan mode fail-safe.',
        );
      }

      const startMs = Date.now();
      const deadlineMs = startMs + timeoutMs;
      const promptText = [
        `Lokasi kamera: ${input.cameraName} (${input.address}).`,
        `Layer 1 YOLO mendeteksi ${input.yoloDetectedCount} kandidat PKL (skor puncak ${(input.yoloMaxConfidence * 100).toFixed(0)}%, mode ${input.isSimulationMode ? 'simulasi' : 'live'}).`,
        'Validasi kandidat YOLO DAN periksa seluruh area sekitar di gambar apakah ada gerobak/lapak PKL yang belum terdeteksi YOLO; kembalikan bounding box semua PKL valid di detectedBoxes.',
      ].join(' ');

      const baseRequest = {
        store: false as const,
        system_instruction: SYSTEM_INSTRUCTION,
        input: [
          { type: 'text' as const, text: promptText },
          {
            type: 'image' as const,
            data: input.imageBuffer.toString('base64'),
            mime_type: normalizeImageMimeType(input.mimeType),
          },
        ] as GeminiInteractionRequest['input'],
        response_format: {
          type: 'text' as const,
          mime_type: 'application/json' as const,
          schema: VERDICT_JSON_SCHEMA,
        },
      };

      let lastErr: unknown = null;
      let usedModel = model;
      let response: GeminiInteractionResponseLike | null = null;

      for (let i = 0; i < modelChain.length; i++) {
        const candidateModel = modelChain[i]!;
        const remainingMs = deadlineMs - Date.now();
        if (remainingMs <= 50) {
          lastErr = new Error('GEMINI_VERIFICATION_TIMEOUT');
          break;
        }

        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        const attemptAbort = new AbortController();
        try {
          const modelPromise = invokeInteraction(
            {
              ...baseRequest,
              model: candidateModel,
            },
            attemptAbort.signal,
          );
          // Cegah unhandled rejection bila timeout menang lebih dulu
          modelPromise.catch(() => {});

          const timeoutPromise = new Promise<never>((_, reject) => {
            timeoutId = setTimeout(() => {
              attemptAbort.abort();
              reject(new Error('GEMINI_VERIFICATION_TIMEOUT'));
            }, remainingMs);
          });

          response = await Promise.race([modelPromise, timeoutPromise]);
          usedModel = candidateModel;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          usedModel = candidateModel;
          const isTimeout =
            err instanceof Error && err.message === 'GEMINI_VERIFICATION_TIMEOUT';
          if (isTimeout) break;
          if (!hasCustomInvoker) {
            console.warn(
              `[Layer 2 Gemini] model ${candidateModel} error:`,
              err instanceof Error ? err.message : err,
            );
          }
        } finally {
          if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
          }
        }
      }

      const latencyMs = Math.max(0, Date.now() - startMs);
      if (!response) {
        const isTimeout =
          lastErr instanceof Error && lastErr.message === 'GEMINI_VERIFICATION_TIMEOUT';
        return buildFallbackSummary(
          usedModel,
          latencyMs,
          isTimeout ? 'TIMEOUT' : 'API_ERROR',
          isTimeout
            ? 'Verifikasi Layer 2 Gemini melebihi batas waktu; laporan diteruskan dengan mode fail-safe.'
            : 'Gangguan layanan Layer 2 Gemini; laporan diteruskan dengan mode fail-safe.',
        );
      }

      const rawText = stripJsonCodeFence(extractResponseText(response));
      if (!rawText) {
        return buildFallbackSummary(
          usedModel,
          latencyMs,
          'INVALID_MODEL_OUTPUT',
          'Respons Layer 2 Gemini kosong; laporan diteruskan dengan mode fail-safe.',
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        return buildFallbackSummary(
          usedModel,
          latencyMs,
          'INVALID_MODEL_OUTPUT',
          'Output Layer 2 Gemini bukan JSON valid; laporan diteruskan dengan mode fail-safe.',
        );
      }

      const validated = geminiVerdictSchema.safeParse(parsedJson);
      if (!validated.success) {
        return buildFallbackSummary(
          usedModel,
          latencyMs,
          'INVALID_MODEL_OUTPUT',
          'Skema output Layer 2 Gemini tidak valid; laporan diteruskan dengan mode fail-safe.',
        );
      }

      const verdict = validated.data;
      const detectedBoxes = normalizeGeminiDetectedBoxes(verdict.detectedBoxes);
      const missedByYoloCount = detectedBoxes.filter((b) => b.missedByYolo).length;
      const hasValidViolation = verdict.isValidPklViolation || detectedBoxes.length > 0;

      if (hasValidViolation) {
        return {
          status: 'VERIFIED_VALID',
          model: usedModel,
          isValidPklViolation: true,
          confidence: verdict.confidence,
          observedObjectType: verdict.observedObjectType,
          estimatedPklCount: Math.max(verdict.estimatedPklCount, detectedBoxes.length),
          isOnRestrictedArea: verdict.isOnRestrictedArea,
          reason: verdict.reason,
          latencyMs,
          ...(detectedBoxes.length > 0 ? { detectedBoxes, missedByYoloCount } : {}),
        };
      }

      if (verdict.confidence >= minRejectConfidence) {
        return {
          status: 'REJECTED_FALSE_POSITIVE',
          model: usedModel,
          isValidPklViolation: false,
          confidence: verdict.confidence,
          observedObjectType: verdict.observedObjectType,
          estimatedPklCount: verdict.estimatedPklCount,
          isOnRestrictedArea: verdict.isOnRestrictedArea,
          reason: verdict.reason,
          latencyMs,
        };
      }

      return buildFallbackSummary(
        usedModel,
        latencyMs,
        'LOW_CONFIDENCE_REJECTION',
        verdict.reason,
        verdict,
      );
    },
  };
}

export const AiVerificationService = createGeminiVisionVerifier();
export default AiVerificationService;

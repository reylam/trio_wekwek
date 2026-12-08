import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { z } from 'zod';
import config from '../config/config.js';
import type {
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

export const geminiVerdictSchema = z.object({
  isValidPklViolation: z.boolean(),
  confidence: z.number().min(0).max(1),
  observedObjectType: z.enum(AI_OBSERVED_OBJECT_TYPES),
  estimatedPklCount: z.number().int().min(0).max(500),
  isOnRestrictedArea: z.boolean(),
  reason: z.string().trim().min(1).max(400),
});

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
) => Promise<GeminiInteractionResponseLike>;

export interface GeminiVisionVerifierOptions {
  apiKey?: string;
  enabled?: boolean;
  model?: string;
  timeoutMs?: number;
  minRejectConfidence?: number;
  invokeInteraction?: GeminiInteractionInvoker;
}

const SYSTEM_INSTRUCTION = [
  'Anda adalah verifier Vision Layer 2 untuk sistem PATRA (Pantauan Transparan Ruang Publik).',
  'Detektor cepat Layer 1 (YOLO) pada frame CCTV telah mendeteksi kandidat Pedagang Kaki Lima (PKL) di dalam poligon ROI.',
  'Pada gambar bisa terdapat kotak deteksi biru dan 1 atau lebih poligon garis putus-putus merah/oranye (ROI trotoar/bahu jalan).',
  'Evaluasi dengan teliti apakah kandidat tersebut benar-benar PKL menetap (gerobak/tenda/lapak dagangan) di ruang publik terlarang (trotoar, bahu jalan, jalur pedestrian) atau False Positive seperti becak/bentor, water barrier/separator jalan, silau lampu kendaraan/glare malam, tiang rambu/panel listrik, bangku taman/street furniture, motor/mobil parkir, gerobak sampah, kendaraan melintas, pejalan kaki, atau dagangan di dalam teras ruko privat.',
  'Jika visual sangat gelap/buram namun terlihat indikasi lapak atau gerobak di dalam ROI, berilah keyakinan sesuai kehati-hatian.',
  'Berikan reason singkat, objektif, dalam bahasa Indonesia.',
].join(' ');

const VERDICT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    isValidPklViolation: {
      type: 'boolean',
      description:
        'True hanya jika terlihat jelas pedagang kaki lima (gerobak/tenda/lapak dagangan) di trotoar/bahu jalan/area publik terlarang.',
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
  },
  required: [
    'isValidPklViolation',
    'confidence',
    'observedObjectType',
    'estimatedPklCount',
    'isOnRestrictedArea',
    'reason',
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
    (async (request) => {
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
      const promptText = [
        `Lokasi kamera: ${input.cameraName} (${input.address}).`,
        `Layer 1 YOLO mendeteksi ${input.yoloDetectedCount} objek PKL (skor puncak ${(input.yoloMaxConfidence * 100).toFixed(0)}%, mode ${input.isSimulationMode ? 'simulasi' : 'live'}).`,
        'Apakah benar ada PKL menetap di ruang publik terlarang pada gambar ini?',
      ].join(' ');

      const request: GeminiInteractionRequest = {
        model,
        store: false,
        system_instruction: SYSTEM_INSTRUCTION,
        input: [
          { type: 'text', text: promptText },
          {
            type: 'image',
            data: input.imageBuffer.toString('base64'),
            mime_type: normalizeImageMimeType(input.mimeType),
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: VERDICT_JSON_SCHEMA,
        },
      };

      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const modelPromise = invokeInteraction(request);
        // Cegah unhandled rejection bila timeout menang lebih dulu
        modelPromise.catch(() => {});

        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            reject(new Error('GEMINI_VERIFICATION_TIMEOUT'));
          }, timeoutMs);
        });

        const response = await Promise.race([modelPromise, timeoutPromise]);
        const latencyMs = Math.max(0, Date.now() - startMs);
        const rawText = stripJsonCodeFence(extractResponseText(response));
        if (!rawText) {
          return buildFallbackSummary(
            model,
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
            model,
            latencyMs,
            'INVALID_MODEL_OUTPUT',
            'Output Layer 2 Gemini bukan JSON valid; laporan diteruskan dengan mode fail-safe.',
          );
        }

        const validated = geminiVerdictSchema.safeParse(parsedJson);
        if (!validated.success) {
          return buildFallbackSummary(
            model,
            latencyMs,
            'INVALID_MODEL_OUTPUT',
            'Skema output Layer 2 Gemini tidak valid; laporan diteruskan dengan mode fail-safe.',
          );
        }

        const verdict = validated.data;
        if (verdict.isValidPklViolation) {
          return {
            status: 'VERIFIED_VALID',
            model,
            isValidPklViolation: true,
            confidence: verdict.confidence,
            observedObjectType: verdict.observedObjectType,
            estimatedPklCount: verdict.estimatedPklCount,
            isOnRestrictedArea: verdict.isOnRestrictedArea,
            reason: verdict.reason,
            latencyMs,
          };
        }

        if (verdict.confidence >= minRejectConfidence) {
          return {
            status: 'REJECTED_FALSE_POSITIVE',
            model,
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
          model,
          latencyMs,
          'LOW_CONFIDENCE_REJECTION',
          verdict.reason,
          verdict,
        );
      } catch (err) {
        const latencyMs = Math.max(0, Date.now() - startMs);
        const isTimeout =
          err instanceof Error && err.message === 'GEMINI_VERIFICATION_TIMEOUT';
        if (!hasCustomInvoker && !isTimeout) {
          console.warn(
            '[Layer 2 Gemini] verification error:',
            err instanceof Error ? err.message : err,
          );
        }
        return buildFallbackSummary(
          model,
          latencyMs,
          isTimeout ? 'TIMEOUT' : 'API_ERROR',
          isTimeout
            ? 'Verifikasi Layer 2 Gemini melebihi batas waktu; laporan diteruskan dengan mode fail-safe.'
            : 'Gangguan layanan Layer 2 Gemini; laporan diteruskan dengan mode fail-safe.',
        );
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
      }
    },
  };
}

export const AiVerificationService = createGeminiVisionVerifier();
export default AiVerificationService;

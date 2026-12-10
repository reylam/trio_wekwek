import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGeminiVisionVerifier,
  normalizeGeminiDetectedBoxes,
  type GeminiInteractionRequest,
} from './aiVerification.service.js';

const SAMPLE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

const BASE_INPUT = {
  imageBuffer: SAMPLE_JPEG,
  mimeType: 'image/jpeg',
  cameraName: 'JKT Thamrin UOB C01',
  address: 'Jl. M.H. Thamrin, Tanah Abang',
  yoloDetectedCount: 2,
  yoloMaxConfidence: 0.87,
  isSimulationMode: false,
};

test('Layer 2 Gemini returns VERIFIED_VALID for genuine PKL violation structured JSON', async () => {
  const capturedRequests: GeminiInteractionRequest[] = [];
  const verifier = createGeminiVisionVerifier({
    enabled: true,
    model: 'gemini-4-hydrogen',
    invokeInteraction: async (request) => {
      capturedRequests.push(request);
      return {
        output_text: JSON.stringify({
          isValidPklViolation: true,
          confidence: 0.92,
          observedObjectType: 'PKL_GEROBAK',
          estimatedPklCount: 2,
          isOnRestrictedArea: true,
          reason: 'Terlihat 2 gerobak PKL berjualan menetap di atas trotoar.',
        }),
      };
    },
  });

  const result = await verifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(result.status, 'VERIFIED_VALID');
  assert.equal(result.model, 'gemini-4-hydrogen');
  assert.equal(result.isValidPklViolation, true);
  assert.equal(result.confidence, 0.92);
  assert.equal(result.observedObjectType, 'PKL_GEROBAK');
  assert.equal(result.estimatedPklCount, 2);
  assert.equal(result.isOnRestrictedArea, true);
  assert.equal(capturedRequests.length, 1);
  const req = capturedRequests[0]!;
  assert.equal(req.store, false);
  assert.equal(req.input[1].mime_type, 'image/jpeg');
  assert.equal(req.response_format.mime_type, 'application/json');
});

test('Layer 2 Gemini returns REJECTED_FALSE_POSITIVE when non-PKL object confidence >= threshold', async () => {
  const verifier = createGeminiVisionVerifier({
    enabled: true,
    minRejectConfidence: 0.65,
    invokeInteraction: async () => ({
      steps: [
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: '```json\n{"isValidPklViolation":false,"confidence":0.89,"observedObjectType":"MOTOR_PARKIR","estimatedPklCount":0,"isOnRestrictedArea":true,"reason":"Objek hanyalah sepeda motor terparkir di pinggir trotoar, bukan gerobak PKL."}\n```',
            },
          ],
        },
      ],
    }),
  });

  const result = await verifier.verifyPklSnapshot({
    ...BASE_INPUT,
    mimeType: 'image/png',
  });
  assert.equal(result.status, 'REJECTED_FALSE_POSITIVE');
  assert.equal(result.isValidPklViolation, false);
  assert.equal(result.confidence, 0.89);
  assert.equal(result.observedObjectType, 'MOTOR_PARKIR');
});

test('Layer 2 Gemini returns FALLBACK_UNVERIFIED when rejection confidence is below threshold', async () => {
  const verifier = createGeminiVisionVerifier({
    enabled: true,
    minRejectConfidence: 0.65,
    invokeInteraction: async () => ({
      output_text: JSON.stringify({
        isValidPklViolation: false,
        confidence: 0.45,
        observedObjectType: 'TIDAK_JELAS',
        estimatedPklCount: 0,
        isOnRestrictedArea: true,
        reason: 'Pencahayaan malam terlalu gelap untuk memastikan objek.',
      }),
    }),
  });

  const result = await verifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(result.status, 'FALLBACK_UNVERIFIED');
  assert.equal(result.fallbackReason, 'LOW_CONFIDENCE_REJECTION');
  assert.equal(result.confidence, 0.45);
});

test('Layer 2 Gemini fail-safes cleanly on timeout, API error, and malformed output', async () => {
  const timeoutVerifier = createGeminiVisionVerifier({
    enabled: true,
    timeoutMs: 100,
    invokeInteraction: async () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ output_text: '{}' }), 400);
      }),
  });
  const timeoutRes = await timeoutVerifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(timeoutRes.status, 'FALLBACK_UNVERIFIED');
  assert.equal(timeoutRes.fallbackReason, 'TIMEOUT');

  const apiErrVerifier = createGeminiVisionVerifier({
    enabled: true,
    invokeInteraction: async () => {
      throw new Error('429 Resource Exhausted');
    },
  });
  const apiErrRes = await apiErrVerifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(apiErrRes.status, 'FALLBACK_UNVERIFIED');
  assert.equal(apiErrRes.fallbackReason, 'API_ERROR');

  const malformedVerifier = createGeminiVisionVerifier({
    enabled: true,
    invokeInteraction: async () => ({
      output_text: 'not-valid-json',
    }),
  });
  const malformedRes = await malformedVerifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(malformedRes.status, 'FALLBACK_UNVERIFIED');
  assert.equal(malformedRes.fallbackReason, 'INVALID_MODEL_OUTPUT');

  const badSchemaVerifier = createGeminiVisionVerifier({
    enabled: true,
    invokeInteraction: async () => ({
      output_text: JSON.stringify({ isValidPklViolation: 'yes', confidence: 5 }),
    }),
  });
  const badSchemaRes = await badSchemaVerifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(badSchemaRes.status, 'FALLBACK_UNVERIFIED');
  assert.equal(badSchemaRes.fallbackReason, 'INVALID_MODEL_OUTPUT');
});

test('Layer 2 Gemini returns SKIPPED when disabled or empty buffer falls back cleanly', async () => {
  const disabledVerifier = createGeminiVisionVerifier({
    enabled: false,
    apiKey: '',
  });
  const skipped = await disabledVerifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(skipped.status, 'SKIPPED');
  assert.equal(skipped.model, null);

  const emptyBufferVerifier = createGeminiVisionVerifier({
    enabled: true,
    invokeInteraction: async () => {
      throw new Error('Should not be invoked on empty buffer');
    },
  });
  const emptyRes = await emptyBufferVerifier.verifyPklSnapshot({
    ...BASE_INPUT,
    imageBuffer: Buffer.alloc(0),
  });
  assert.equal(emptyRes.status, 'FALLBACK_UNVERIFIED');
  assert.equal(emptyRes.fallbackReason, 'EMPTY_IMAGE_BUFFER');
});

test('Layer 2 Gemini falls back to secondary model when primary returns transient 503 error', async () => {
  const tried: string[] = [];
  const verifier = createGeminiVisionVerifier({
    enabled: true,
    model: 'gemini-3.5-flash-lite',
    fallbackModels: ['gemini-3.5-flash'],
    invokeInteraction: async (req) => {
      tried.push(req.model);
      if (req.model === 'gemini-3.5-flash-lite') {
        throw new Error('503 UNAVAILABLE');
      }
      return {
        output_text: JSON.stringify({
          isValidPklViolation: true,
          confidence: 0.91,
          observedObjectType: 'PKL_GEROBAK',
          estimatedPklCount: 1,
          isOnRestrictedArea: true,
          reason: 'Gerobak PKL terlihat jelas di bahu jalan.',
        }),
      };
    },
  });

  const result = await verifier.verifyPklSnapshot(BASE_INPUT);
  assert.deepEqual(tried, ['gemini-3.5-flash-lite', 'gemini-3.5-flash']);
  assert.equal(result.status, 'VERIFIED_VALID');
  assert.equal(result.model, 'gemini-3.5-flash');
});

test('Layer 2 Gemini scans surroundings, normalizes detectedBoxes (0..1000 -> 0..1), and counts missedByYolo carts', async () => {
  const normalized = normalizeGeminiDetectedBoxes([
    { label: 'Gerobak PKL', box_2d: [200, 100, 600, 350], missedByYolo: false },
    { label: 'Gerobak Tambahan', box_2d: [250, 700, 650, 920], missedByYolo: true },
    { label: 'Degenerate', box_2d: [500, 500, 500, 502], missedByYolo: true },
  ]);
  assert.equal(normalized.length, 2);
  assert.deepEqual(normalized[1], {
    x1: 0.7,
    y1: 0.25,
    x2: 0.92,
    y2: 0.65,
    label: 'Gerobak Tambahan',
    missedByYolo: true,
  });

  const verifier = createGeminiVisionVerifier({
    enabled: true,
    invokeInteraction: async () => ({
      output_text: JSON.stringify({
        isValidPklViolation: true,
        confidence: 0.93,
        observedObjectType: 'PKL_GEROBAK',
        estimatedPklCount: 2,
        isOnRestrictedArea: true,
        reason: 'Selain 1 gerobak YOLO, ditemukan 1 gerobak PKL tambahan di sisi kanan.',
        detectedBoxes: [
          { label: 'Gerobak PKL', box_2d: [200, 100, 600, 350], missedByYolo: false },
          { label: 'Gerobak PKL', box_2d: [250, 700, 650, 920], missedByYolo: true },
        ],
      }),
    }),
  });
  const res = await verifier.verifyPklSnapshot(BASE_INPUT);
  assert.equal(res.status, 'VERIFIED_VALID');
  assert.equal(res.estimatedPklCount, 2);
  assert.equal(res.missedByYoloCount, 1);
  assert.equal(res.detectedBoxes?.length, 2);
});

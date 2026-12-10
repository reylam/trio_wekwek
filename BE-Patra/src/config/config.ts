import dotenv from 'dotenv';

dotenv.config();

export function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

export function isOriginAllowed(
  origin: string,
  allowedOrigins: readonly string[],
): boolean {
  const normalized = normalizeOrigin(origin);
  for (const entry of allowedOrigins) {
    if (entry === normalized) return true;
    // Dukung wildcard subdomain bila dieksplisitkan (mis. https://*.vercel.app)
    const wildcardMatch = entry.match(/^(https?:\/\/)\*\.(.+)$/);
    if (wildcardMatch) {
      const [, scheme, baseDomain] = wildcardMatch;
      if (
        normalized.startsWith(scheme) &&
        normalized.endsWith(`.${baseDomain}`) &&
        normalized.length > scheme.length + baseDomain.length + 1
      ) {
        return true;
      }
    }
  }
  return false;
}

const parsedTimeoutMs = Number.parseInt(
  process.env.GEMINI_VERIFICATION_TIMEOUT_MS || '15000',
  10,
);
const geminiVerificationTimeoutMs = Number.isFinite(parsedTimeoutMs)
  ? Math.min(25000, Math.max(1000, parsedTimeoutMs))
  : 15000;

const parsedMinConfidence = Number.parseFloat(
  process.env.GEMINI_REJECT_MIN_CONFIDENCE || '0.65',
);
const geminiRejectMinConfidence = Number.isFinite(parsedMinConfidence)
  ? Math.min(1, Math.max(0.1, parsedMinConfidence))
  : 0.65;

const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();

const config = {
  port: Number.parseInt(process.env.PORT || '3001', 10),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:5173')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean),
  enableDemoLogin: process.env.ENABLE_DEMO_LOGIN === 'true',
  cameraCooldownSec: Number.parseInt(process.env.CAMERA_COOLDOWN_SEC || '30', 10),
  supabaseBucket: process.env.SUPABASE_BUCKET || 'patra-evidence',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  geminiApiKey,
  geminiVerificationEnabled:
    Boolean(geminiApiKey) && process.env.GEMINI_VERIFICATION_ENABLED !== 'false',
  geminiVisionModel:
    (process.env.GEMINI_VISION_MODEL || 'gemini-3.5-flash-lite').trim() ||
    'gemini-3.5-flash-lite',
  geminiVisionFallbackModels: (process.env.GEMINI_VISION_FALLBACK_MODELS || 'gemini-3.5-flash')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean),
  geminiVerificationTimeoutMs,
  geminiRejectMinConfidence,
};

export default config;

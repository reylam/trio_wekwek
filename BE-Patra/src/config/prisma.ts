// Prisma v7 singleton client dengan @prisma/adapter-pg untuk Supabase Transaction Pooler (:6543).
import dns from 'node:dns';
import 'dotenv/config';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';

// Utamakan IPv4 untuk menghindari ECONNRESET pada jaringan IPv6/NAT64 menuju Supabase.
dns.setDefaultResultOrder('ipv4first');

const TRANSIENT_DB_ERROR_CODES = new Set([
  'P1001', // Can't reach database server
  'P1002', // Database server timed out
  'P1017', // Server closed the connection
  'P2024', // Timed out fetching a new connection from the connection pool
  'P2028', // Transaction API error (timeout starting transaction)
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

const TRANSIENT_DB_MESSAGE_PATTERNS = [
  'databasenotreacheable',
  'databasenotreachable',
  "can't reach database server",
  'connection terminated unexpectedly',
  'connection terminated due to connection timeout',
  'timeout exceeded when trying to connect',
  'client has encountered a connection error',
  'unable to start a transaction in the given time',
  'etimedout',
  'econnreset',
];

const IDEMPOTENT_READ_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

export function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    code?: unknown;
    message?: unknown;
    cause?: unknown;
    meta?: { driverAdapterError?: { message?: unknown; cause?: unknown } };
  };

  if (
    typeof candidate.code === 'string' &&
    TRANSIENT_DB_ERROR_CODES.has(candidate.code)
  ) {
    return true;
  }

  const messages: string[] = [];
  if (typeof candidate.message === 'string') {
    messages.push(candidate.message);
  }
  if (typeof candidate.meta?.driverAdapterError?.message === 'string') {
    messages.push(candidate.meta.driverAdapterError.message);
  }

  for (const msg of messages) {
    const lower = msg.toLowerCase();
    if (TRANSIENT_DB_MESSAGE_PATTERNS.some((pattern) => lower.includes(pattern))) {
      return true;
    }
  }

  if (candidate.cause && candidate.cause !== err) {
    return isTransientDbError(candidate.cause);
  }
  if (
    candidate.meta?.driverAdapterError?.cause &&
    candidate.meta.driverAdapterError.cause !== err
  ) {
    return isTransientDbError(candidate.meta.driverAdapterError.cause);
  }

  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const globalForPrisma = globalThis as unknown as {
  patraPrisma?: PrismaClient;
  patraPgPool?: pg.Pool;
};

function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL belum di-set di environment BE-Patra.');
  }

  const poolMax = Number(process.env.DB_POOL_MAX ?? 10);
  const pool =
    globalForPrisma.patraPgPool ??
    new pg.Pool({
      connectionString,
      max: Number.isFinite(poolMax) && poolMax > 0 ? poolMax : 10,
      // Lepas koneksi idle sebelum Supavisor / NAT memutus socket diam-diam
      idleTimeoutMillis: 15_000,
      // Gagal cepat jika socket bermasalah alih-alih menunggu OS TCP timeout ~22 detik
      connectionTimeoutMillis: 8_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      allowExitOnIdle: process.env.NODE_ENV === 'test',
    });

  if (!globalForPrisma.patraPgPool) {
    pool.on('error', (err) => {
      console.warn('[BE-Patra pg.Pool idle client error]', err.message);
    });
    globalForPrisma.patraPgPool = pool;
  }

  const adapter = new PrismaPg(pool, {
    onPoolError: (err) => {
      console.warn('[BE-Patra PrismaPg pool error]', err.message);
    },
    onConnectionError: (err) => {
      console.warn('[BE-Patra PrismaPg connection error]', err.message);
    },
  });

  const baseClient = new PrismaClient({
    adapter,
    transactionOptions: {
      maxWait: 10_000,
      timeout: 15_000,
    },
  });

  // Retry otomatis ringan (maks 2x) khusus untuk operasi baca idempoten saat koneksi pooler terputus sesaat
  const resilientClient = baseClient.$extends({
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }) {
          if (!IDEMPOTENT_READ_OPERATIONS.has(operation)) {
            return query(args);
          }

          const maxAttempts = 3;
          let lastError: unknown;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              return await query(args);
            } catch (err) {
              lastError = err;
              if (attempt < maxAttempts && isTransientDbError(err)) {
                await sleep(attempt * 300);
                continue;
              }
              throw err;
            }
          }
          throw lastError;
        },
      },
    },
  });

  return resilientClient as unknown as PrismaClient;
}

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.patraPrisma) {
    globalForPrisma.patraPrisma = createPrismaClient();
  }
  return globalForPrisma.patraPrisma;
}

export default getPrisma;

import { devLog } from './logger';
export const REQUEST_TIMEOUT_MS = 30_000;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Human-readable error including message, code, details/hint/status when present. */
export function describeError(error: unknown): string {
  if (error === null || error === undefined) return 'Unknown error';
  if (typeof error === 'string') return error;
  if (typeof error !== 'object') return String(error);

  const record = error as Record<string, unknown>;
  const parts: string[] = [];
  const rawMessage = typeof record.message === 'string' ? record.message : '';
  if (error instanceof Error) {
    const name = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
    parts.push(`${name}${rawMessage || error.name || 'Error'}`);
  } else if (rawMessage) {
    parts.push(rawMessage);
  }

  for (const key of ['code', 'status', 'statusCode', 'details', 'hint', 'error']) {
    const value = record[key];
    if (value === null || value === undefined || value === '') continue;
    const text = typeof value === 'string' ? value : safeJson(value);
    if (!text || text === parts[0]) continue;
    if (parts[0]?.includes(`${key}=${text}`)) continue;
    parts.push(`${key}=${text}`);
  }

  if (parts.length === 0) return safeJson(error);
  return parts.join(' | ');
}

/** Attach plain-object Supabase error fields to an Error so diagnostics keep them. */
export function toError(error: unknown): Error {
  if (error instanceof Error) return error;
  const message = describeError(error);
  const wrapped = new Error(message);
  if (error && typeof error === 'object') {
    for (const [key, value] of Object.entries(error as Record<string, unknown>)) {
      if (key === 'message' || key === 'name' || key === 'stack') continue;
      (wrapped as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return wrapped;
}

/** Run one attempt with a hard timeout so a stalled request cannot hang the UI. */
export function withTimeout<T>(
  work: () => PromiseLike<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    Promise.resolve()
      .then(work)
      .then(
        value => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        error => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      );
  });
}

/**
 * 30s timeout per attempt with one retry (2 attempts total) for storage
 * uploads and profile saves, logging the full error object on each failure.
 */
export async function withRetry<T>(
  label: string,
  work: () => PromiseLike<T>,
  options?: { timeoutMs?: number; retries?: number },
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const retries = options?.retries ?? 1;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await withTimeout(work, timeoutMs, label);
    } catch (error) {
      lastError = error;
      devLog(`[network] ${label} attempt ${attempt + 1}/${retries + 1} failed:`, error);
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 800));
      }
    }
  }
  throw toError(lastError);
}

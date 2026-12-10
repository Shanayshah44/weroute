export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);

export const unauthorized = (code = 'unauthorized', message = 'Authentication required') =>
  new AppError(401, code, message);

export const forbidden = (code = 'forbidden', message = 'You are not allowed to do that') =>
  new AppError(403, code, message);

export const notFound = (code = 'not_found', message = 'Not found') => new AppError(404, code, message);

export const conflict = (code: string, message: string) => new AppError(409, code, message);

export const gone = (code: string, message: string) => new AppError(410, code, message);

export const tooManyRequests = (message: string, retryAfterSeconds?: number, code = 'rate_limited') =>
  new AppError(429, code, message, retryAfterSeconds === undefined ? undefined : { retryAfterSeconds });

/** Postgres unique-violation helper: returns the violated constraint name, if any. */
export function uniqueViolation(err: unknown): string | null {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === '23505') {
    return (err as { constraint?: string }).constraint ?? 'unknown';
  }
  return null;
}

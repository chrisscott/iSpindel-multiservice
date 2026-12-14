import { IspindelData } from "./index.d";

export const FETCH_TIMEOUT_MS = 10_000;

export class FetchError extends Error {
  status: number;
  responseData: unknown;

  constructor(status: number, responseData: unknown) {
    super(`HTTP error ${status}`);
    this.status = status;
    this.responseData = responseData;
  }
}

export const isFetchError = (error: unknown): error is FetchError => error instanceof FetchError;

/**
 * Returns only the URL origin (scheme + host + port) for safe logging,
 * stripping credentials, paths, and query parameters that may contain secrets.
 */
export const sanitizeUrlForLog = (rawUrl: string): string => {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return "[invalid-url]";
  }
};

/**
 * Returns a shallow copy of the iSpindel payload with sensitive fields redacted for logging.
 */
export const redactPayload = (payload: IspindelData): IspindelData => {
  if (!payload.token) {
    return payload;
  }
  return { ...payload, token: "[REDACTED]" };
};

/**
 * Ensures a device label is a non-empty string that cannot resolve to a dot-segment path traversal.
 */
export const isSafeDevicePathSegment = (name: unknown): name is string =>
  typeof name === "string" && name.length > 0 && name !== "." && name !== "..";

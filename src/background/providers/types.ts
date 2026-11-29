import type { ErrorCode } from '../../shared/messages';

export interface StreamRequest {
  model: string;
  apiKey: string;
  system: string;
  user: string;
  maxTokens: number;
  signal: AbortSignal;
  onText: (delta: string) => void;
}

export interface StreamResult {
  inputTokens: number;
  outputTokens: number;
  /** true when the output hit the token cap (missing segments are retried). */
  truncated: boolean;
}

export class TranslateError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export class AbortedError extends Error {}

export function clip(s: string, n = 300): string {
  return s.length > n ? s.slice(0, n) + '…' : s;
}

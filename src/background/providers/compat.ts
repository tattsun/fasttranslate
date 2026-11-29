/**
 * Any OpenAI-compatible Chat Completions endpoint: local LLM servers (Ollama,
 * LM Studio, llama.cpp, vLLM) or hosted ones (OpenRouter, Groq, Gemini…).
 */
import OpenAI from 'openai';
import { AbortedError, clip, TranslateError, type StreamRequest, type StreamResult } from './types';

let cached: { id: string; client: OpenAI } | null = null;

function getClient(baseURL: string, apiKey: string): OpenAI {
  const id = `${baseURL}\u0001${apiKey}`;
  if (cached?.id !== id) {
    cached = {
      id,
      client: new OpenAI({
        baseURL,
        // Many local servers need no key; the SDK still wants a non-empty value.
        apiKey: apiKey || 'not-needed',
        dangerouslyAllowBrowser: true,
        maxRetries: 1,
        // Local models on modest hardware can be slow to finish a batch.
        timeout: 180_000,
      }),
    };
  }
  return cached.client;
}

/** Removes <think>…</think> sections that some local reasoning models emit inline. */
export class ThinkFilter {
  private buf = '';
  private inThink = false;
  constructor(private readonly out: (s: string) => void) {}

  push(s: string): void {
    this.buf += s;
    for (;;) {
      if (this.inThink) {
        const end = this.buf.indexOf('</think>');
        if (end < 0) {
          this.buf = this.buf.slice(-7);
          return;
        }
        this.buf = this.buf.slice(end + 8);
        this.inThink = false;
      } else {
        const start = this.buf.indexOf('<think>');
        if (start < 0) {
          const keep = partialSuffix(this.buf, '<think>');
          this.emit(this.buf.slice(0, this.buf.length - keep));
          this.buf = this.buf.slice(this.buf.length - keep);
          return;
        }
        this.emit(this.buf.slice(0, start));
        this.buf = this.buf.slice(start + 7);
        this.inThink = true;
      }
    }
  }

  flush(): void {
    if (!this.inThink) this.emit(this.buf);
    this.buf = '';
  }

  private emit(s: string): void {
    if (s) this.out(s);
  }
}

function partialSuffix(s: string, tag: string): number {
  for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (tag.startsWith(s.slice(-k))) return k;
  return 0;
}

export async function streamCompat(req: StreamRequest & { baseURL: string }): Promise<StreamResult> {
  const client = getClient(req.baseURL, req.apiKey);
  const filter = new ThinkFilter(req.onText);
  try {
    const stream = await client.chat.completions.create(
      {
        model: req.model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        stream: true,
        max_tokens: req.maxTokens,
        // Low randomness keeps smaller local models on the output format.
        temperature: 0.2,
      },
      { signal: req.signal },
    );
    let truncated = false;
    let usage: OpenAI.CompletionUsage | undefined;
    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      const delta = choice?.delta?.content;
      if (delta) filter.push(delta);
      if (choice?.finish_reason === 'length') truncated = true;
      if (chunk.usage) usage = chunk.usage;
    }
    filter.flush();
    return { inputTokens: usage?.prompt_tokens ?? 0, outputTokens: usage?.completion_tokens ?? 0, truncated };
  } catch (e) {
    throw mapError(e, req.baseURL);
  }
}

function apiMessage(e: InstanceType<typeof OpenAI.APIError>): string {
  const body = e.error as { message?: unknown } | string | undefined;
  const m = typeof body === 'string' ? body : body?.message;
  return clip(typeof m === 'string' && m ? m : e.message);
}

function isLocal(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

function mapError(e: unknown, baseURL: string): Error {
  if (e instanceof TranslateError || e instanceof AbortedError) return e;
  if (e instanceof OpenAI.APIUserAbortError) return new AbortedError();
  if (e instanceof OpenAI.PermissionDeniedError && isLocal(baseURL)) {
    // Ollama rejects unknown browser origins with 403 unless told otherwise.
    return new TranslateError('auth', `${apiMessage(e)} — Ollama: start it with OLLAMA_ORIGINS=chrome-extension://*`);
  }
  if (e instanceof OpenAI.AuthenticationError || e instanceof OpenAI.PermissionDeniedError) return new TranslateError('auth', apiMessage(e));
  if (e instanceof OpenAI.RateLimitError) return new TranslateError('rate_limit', apiMessage(e));
  if (e instanceof OpenAI.NotFoundError) return new TranslateError('bad_request', `${apiMessage(e)} (check the base URL and model name)`);
  if (e instanceof OpenAI.BadRequestError || e instanceof OpenAI.UnprocessableEntityError) return new TranslateError('bad_request', apiMessage(e));
  if (e instanceof OpenAI.APIConnectionError)
    return new TranslateError('network', `Cannot reach ${baseURL} — is the server running, and is access to it allowed?`);
  if (e instanceof OpenAI.APIError) return new TranslateError(e.status === 503 ? 'overloaded' : 'unknown', apiMessage(e));
  if (e instanceof Error && e.name === 'AbortError') return new AbortedError();
  return new TranslateError('unknown', clip(String(e)));
}

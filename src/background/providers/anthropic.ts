import Anthropic from '@anthropic-ai/sdk';
import { AbortedError, clip, TranslateError, type StreamRequest, type StreamResult } from './types';

declare const __ANTHROPIC_BASE_URL__: string;

let cached: { key: string; client: Anthropic } | null = null;

function getClient(apiKey: string): Anthropic {
  if (cached?.key !== apiKey) {
    cached = {
      key: apiKey,
      client: new Anthropic({
        apiKey,
        // Adds the `anthropic-dangerous-direct-browser-access` header, which the API requires
        // for calls made from a browser context. That is the intended BYOK setup here: the key
        // is the user's own, is kept encrypted on this device, and is only ever sent to the API.
        dangerouslyAllowBrowser: true,
        maxRetries: 2,
        timeout: 60_000,
        ...(__ANTHROPIC_BASE_URL__ ? { baseURL: __ANTHROPIC_BASE_URL__ } : {}),
      }),
    };
  }
  return cached.client;
}

/** Models that always think: "disabled" is an error, so they run at the lowest effort instead. */
const ALWAYS_THINKS = /^claude-(opus-5-[56]|sonnet-5-6|fable|mythos)/;
/** Added to max_tokens for those models: thinking counts towards it and must not cut a translation short. */
const THINKING_ROOM = 1024;

/**
 * Per-model latency tuning. Translation does not benefit from deliberation, so
 * thinking is switched off where the model allows it and effort is set to low.
 */
function tuning(model: string): Pick<Anthropic.MessageCreateParamsStreaming, 'thinking' | 'output_config'> {
  if (/^claude-haiku-5/.test(model)) return { thinking: { type: 'disabled' }, output_config: { effort: 'low' } };
  if (/^claude-sonnet-5-5/.test(model)) return { thinking: { type: 'between_tools' }, output_config: { effort: 'low' } };
  if (ALWAYS_THINKS.test(model)) return { output_config: { effort: 'low' } };
  if (/^claude-(opus-5|sonnet-5|opus-4-[678]|(opus|sonnet)-4-6)/.test(model))
    return { thinking: { type: 'disabled' }, output_config: { effort: 'low' } };
  return {}; // older models (e.g. claude-haiku-4-5): no thinking by default, no effort parameter
}

/** Models that support the server-side refusal fallback (beta). */
const FALLBACK_MODELS = /^claude-(sonnet-5-[56]|opus-5-[56]|opus-5$|fable-5-[12])/;

export async function streamAnthropic(req: StreamRequest): Promise<StreamResult> {
  const client = getClient(req.apiKey);
  const params: Anthropic.MessageCreateParamsStreaming = {
    model: req.model,
    max_tokens: req.maxTokens + (ALWAYS_THINKS.test(req.model) ? THINKING_ROOM : 0),
    system: req.system,
    messages: [{ role: 'user', content: req.user }],
    stream: true,
    ...tuning(req.model),
  };
  try {
    let msg: { stop_reason: string | null; usage: { input_tokens: number; output_tokens: number } };
    if (FALLBACK_MODELS.test(req.model)) {
      const { stream: _s, ...rest } = params;
      const stream = client.beta.messages.stream(
        { ...(rest as Anthropic.Beta.MessageCreateParamsNonStreaming), betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' },
        { signal: req.signal },
      );
      stream.on('text', req.onText);
      msg = await stream.finalMessage();
    } else {
      const stream = client.messages.stream(params, { signal: req.signal });
      stream.on('text', req.onText);
      msg = await stream.finalMessage();
    }
    if (msg.stop_reason === 'refusal') throw new TranslateError('refusal', 'The model declined to translate this content.');
    return {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
      truncated: msg.stop_reason === 'max_tokens',
    };
  } catch (e) {
    throw mapError(e);
  }
}

function apiMessage(e: InstanceType<typeof Anthropic.APIError>): string {
  const body = e.error as { error?: { message?: unknown } } | undefined;
  const m = body?.error?.message;
  return clip(typeof m === 'string' ? m : e.message);
}

function mapError(e: unknown): Error {
  if (e instanceof TranslateError || e instanceof AbortedError) return e;
  if (e instanceof Anthropic.APIUserAbortError) return new AbortedError();
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return new TranslateError('auth', apiMessage(e));
  if (e instanceof Anthropic.RateLimitError) return new TranslateError('rate_limit', apiMessage(e));
  if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.BadRequestError || e instanceof Anthropic.UnprocessableEntityError)
    return new TranslateError('bad_request', apiMessage(e));
  if (e instanceof Anthropic.APIConnectionError) return new TranslateError('network', clip(e.message));
  if (e instanceof Anthropic.APIError)
    return new TranslateError(e.status === 529 || e.status === 503 ? 'overloaded' : 'unknown', apiMessage(e));
  if (e instanceof Error && e.name === 'AbortError') return new AbortedError();
  return new TranslateError('unknown', clip(String(e)));
}

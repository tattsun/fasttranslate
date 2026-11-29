import OpenAI from 'openai';
import { AbortedError, clip, TranslateError, type StreamRequest, type StreamResult } from './types';

declare const __OPENAI_BASE_URL__: string;

let cached: { key: string; client: OpenAI } | null = null;

function getClient(apiKey: string): OpenAI {
  if (cached?.key !== apiKey) {
    cached = {
      key: apiKey,
      client: new OpenAI({
        apiKey,
        // BYOK: the user's own key, stored encrypted on this device, sent only to the API.
        dangerouslyAllowBrowser: true,
        maxRetries: 2,
        timeout: 60_000,
        ...(__OPENAI_BASE_URL__ ? { baseURL: __OPENAI_BASE_URL__ } : {}),
      }),
    };
  }
  return cached.client;
}

/** Lowest reasoning effort each model family accepts — translation needs none. */
function reasoning(model: string): Pick<OpenAI.Responses.ResponseCreateParamsStreaming, 'reasoning'> {
  if (/^gpt-(6|5\.[1-9])/.test(model)) return { reasoning: { effort: 'none' } };
  if (/^gpt-5(-|$)/.test(model)) return { reasoning: { effort: 'minimal' } };
  if (/^o\d/.test(model)) return { reasoning: { effort: 'low' } };
  return {};
}

export async function streamOpenAI(req: StreamRequest): Promise<StreamResult> {
  const client = getClient(req.apiKey);
  try {
    const stream = await client.responses.create(
      {
        model: req.model,
        instructions: req.system,
        input: req.user,
        stream: true,
        // Privacy: do not let OpenAI keep the page text as a stored response.
        store: false,
        max_output_tokens: req.maxTokens,
        ...reasoning(req.model),
      },
      { signal: req.signal },
    );
    let usage: OpenAI.Responses.ResponseUsage | undefined;
    let truncated = false;
    let refused = false;
    for await (const ev of stream) {
      switch (ev.type) {
        case 'response.output_text.delta':
          req.onText(ev.delta);
          break;
        case 'response.refusal.delta':
          refused = true;
          break;
        case 'response.completed':
          usage = ev.response.usage;
          break;
        case 'response.incomplete':
          usage = ev.response.usage;
          truncated = true;
          break;
        case 'response.failed':
          throw new TranslateError('unknown', clip(ev.response.error?.message ?? 'Response failed'));
        case 'error':
          throw new TranslateError('unknown', clip(ev.message));
      }
    }
    if (refused) throw new TranslateError('refusal', 'The model declined to translate this content.');
    return { inputTokens: usage?.input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0, truncated };
  } catch (e) {
    throw mapError(e);
  }
}

function apiMessage(e: InstanceType<typeof OpenAI.APIError>): string {
  const body = e.error as { message?: unknown } | undefined;
  return clip(typeof body?.message === 'string' ? body.message : e.message);
}

function mapError(e: unknown): Error {
  if (e instanceof TranslateError || e instanceof AbortedError) return e;
  if (e instanceof OpenAI.APIUserAbortError) return new AbortedError();
  if (e instanceof OpenAI.AuthenticationError || e instanceof OpenAI.PermissionDeniedError) return new TranslateError('auth', apiMessage(e));
  if (e instanceof OpenAI.RateLimitError) return new TranslateError('rate_limit', apiMessage(e));
  if (e instanceof OpenAI.NotFoundError || e instanceof OpenAI.BadRequestError || e instanceof OpenAI.UnprocessableEntityError)
    return new TranslateError('bad_request', apiMessage(e));
  if (e instanceof OpenAI.APIConnectionError) return new TranslateError('network', clip(e.message));
  if (e instanceof OpenAI.APIError) return new TranslateError(e.status === 503 ? 'overloaded' : 'unknown', apiMessage(e));
  if (e instanceof Error && e.name === 'AbortError') return new AbortedError();
  return new TranslateError('unknown', clip(String(e)));
}

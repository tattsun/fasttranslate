import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Sends one request through the provider and returns what reached the API. */
async function requestFor(model: string): Promise<{ body: Record<string, unknown>; beta: string }> {
  let sent: { body: Record<string, unknown>; beta: string } | undefined;
  const events = [
    { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
    { type: 'message_stop' },
  ];
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    sent = { body: JSON.parse(String(init.body)) as Record<string, unknown>, beta: new Headers(init.headers).get('anthropic-beta') ?? '' };
    return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  });
  vi.resetModules(); // the provider keeps its client, and with it the fetch of an earlier call
  const { streamAnthropic } = await import('../../src/background/providers/anthropic');
  let text = '';
  const res = await streamAnthropic({ apiKey: 'sk-ant-test', model, system: 's', user: 'u', maxTokens: 512, onText: (t) => (text += t), signal: new AbortController().signal });
  expect(text).toBe('ok');
  expect(res.truncated).toBe(false);
  return sent!;
}

describe('Anthropic request parameters', () => {
  beforeEach(() => {
    vi.stubGlobal('__ANTHROPIC_BASE_URL__', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('switches thinking off where the model allows it', async () => {
    const { body, beta } = await requestFor('claude-haiku-5-5');
    expect(body).toMatchObject({ thinking: { type: 'disabled' }, output_config: { effort: 'low' }, max_tokens: 512 });
    expect(body).not.toHaveProperty('fallbacks');
    expect(beta).toBe('');
  });

  it.each(['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-opus-5-5'])('leaves thinking to %s, at low effort and with room for it', async (model) => {
    const { body, beta } = await requestFor(model);
    expect(body).not.toHaveProperty('thinking'); // "disabled" is a 400 on these
    expect(body).toMatchObject({ output_config: { effort: 'low' }, fallbacks: 'default' });
    expect(body['max_tokens']).toBeGreaterThan(512);
    expect(beta).toContain('server-side-fallback');
  });

  it('keeps the settings of the other models', async () => {
    expect((await requestFor('claude-sonnet-5-5')).body).toMatchObject({ thinking: { type: 'between_tools' }, max_tokens: 512, fallbacks: 'default' });
    expect((await requestFor('claude-opus-5')).body).toMatchObject({ thinking: { type: 'disabled' }, max_tokens: 512, fallbacks: 'default' });
    const old = (await requestFor('claude-haiku-4-5')).body;
    expect(old).not.toHaveProperty('thinking');
    expect(old).not.toHaveProperty('output_config');
  });
});

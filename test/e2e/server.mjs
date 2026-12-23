// Local server for e2e tests: serves fixture pages and (optionally) mocks the
// Anthropic Messages and OpenAI Responses streaming APIs.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MOCK_KEY = 'sk-ant-test-0123456789abcdefghijklmnop';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fake "translation": wraps text in JA(…), keeping markup tokens. */
function fakeTranslate(t, attempt) {
  // Another word order: the first and the last code item or link trade places.
  if (t.includes('SWAP')) return `JA(${t.replace(/(<x\d+\/>|<g(\d+)>.*?<\/g\2>)(.*)(<x\d+\/>|<g(\d+)>.*?<\/g\5>)/, '$4$3$1')})`;
  if (t.includes('DROP-TAGS') && attempt === 1) return `JA(${t.replace(/<\/?[gx]\d+\/?>/g, '')})`;
  return `JA(${t})`;
}

/**
 * @param {{ port?: number, dictionary?: { page?: Record<string,string>, selection?: Record<string,string> } }} [opts]
 *   dictionary: canned translations returned instead of the JA(...) placeholder (store screenshots).
 */
export function startServer({ port = 8787, dictionary = {} } = {}) {
  const stats = { anthropic: [], openai: [], compat: [], seen: new Map() };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === 'GET' && url.pathname.endsWith('.html')) {
      try {
        const html = await readFile(path.join(here, 'fixtures', path.basename(url.pathname)), 'utf8');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
      } catch {
        res.writeHead(404).end();
      }
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
      });
      res.end();
      return;
    }
    if (req.method !== 'POST') return res.writeHead(404).end();

    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    const isAnthropic = url.pathname === '/anthropic/v1/messages';
    const isOpenAI = url.pathname === '/openai/v1/responses';
    if (url.pathname === '/compat/v1/chat/completions') return compat(body, req, res);
    if (!isAnthropic && !isOpenAI) return res.writeHead(404).end();

    // Current SDKs send the key as `Authorization: Bearer …`; older ones used `x-api-key`.
    const key = req.headers['x-api-key'] ?? (req.headers['authorization'] ?? '').replace(/^Bearer /, '');
    const system = isAnthropic ? body.system : body.instructions;
    const user = isAnthropic ? body.messages[0].content : body.input;
    (isAnthropic ? stats.anthropic : stats.openai).push({ headers: req.headers, body, at: Date.now() });

    if (key !== MOCK_KEY) {
      res.writeHead(401, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
      res.end(
        JSON.stringify(
          isAnthropic
            ? { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }
            : { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } },
        ),
      );
      return;
    }

    // Build the output text.
    let out;
    if (system.includes('JSON Lines')) {
      out = user
        .split('\n')
        .map((l) => JSON.parse(l))
        .map(({ i, t }) => {
          const n = (stats.seen.get(t) ?? 0) + 1;
          stats.seen.set(t, n);
          return JSON.stringify({ i, t: dictionary.page?.[t] ?? fakeTranslate(t, n) });
        })
        .join('\n');
    } else {
      out = dictionary.selection?.[user.replace(/\s+/g, ' ').trim()] ?? `JA(${user})`;
    }
    const pieces = out.match(/[\s\S]{1,12}/g) ?? [];

    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    await sleep(120); // time to first token
    if (isAnthropic) {
      send('message_start', {
        type: 'message_start',
        message: { id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
      });
      send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const p of pieces) {
        send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } });
        await sleep(8);
      }
      send('content_block_stop', { type: 'content_block_stop', index: 0 });
      send('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: pieces.length } });
      send('message_stop', { type: 'message_stop' });
    } else {
      let seq = 0;
      const response = { id: 'resp_mock', object: 'response', status: 'in_progress', model: body.model, output: [] };
      send('response.created', { type: 'response.created', sequence_number: seq++, response });
      for (const p of pieces) {
        send('response.output_text.delta', { type: 'response.output_text.delta', sequence_number: seq++, item_id: 'msg_1', output_index: 0, content_index: 0, delta: p, logprobs: [] });
        await sleep(8);
      }
      send('response.completed', {
        type: 'response.completed',
        sequence_number: seq++,
        response: { ...response, status: 'completed', usage: { input_tokens: 10, output_tokens: pieces.length, total_tokens: 10 + pieces.length } },
      });
    }
    res.end();
  });

  /** OpenAI-compatible server (no key needed), streaming a "reasoning" model's <think> block first. */
  async function compat(body, req, res) {
    stats.compat.push({ headers: req.headers, body, at: Date.now() });
    const system = body.messages.find((m) => m.role === 'system').content;
    const user = body.messages.find((m) => m.role === 'user').content;
    const answer = system.includes('JSON Lines')
      ? user.split('\n').map((l) => JSON.parse(l)).map(({ i, t }) => JSON.stringify({ i, t: `LOCAL(${t})` })).join('\n')
      : `LOCAL(${user})`;
    const out = `<think>The user wants {"i": 0 ... hmm, translate.</think>\n${answer}`;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' });
    await sleep(60);
    for (const piece of out.match(/[\s\S]{1,5}/g)) {
      res.write(`data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] })}\n\n`);
      await sleep(2);
    }
    res.write(`data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  }

  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, stats })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server } = await startServer();
  console.log('fixture/mock server on', server.address());
}

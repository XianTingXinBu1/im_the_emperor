import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { POST } from '../src/app/api/llm/route';
import { settings } from './fixtures';

test('主线代理依次兼容两种流式请求和 JSON 回退，并带回正文统计', async (t) => {
  const requests: { path?: string; body: Record<string, unknown> }[] = [];
  const upstream = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ path: request.url, body });
    if (body.model === 'refused') {
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, refusal: 'refused' } }] }));
      return;
    }
    if (body.stream) {
      response.writeHead(400).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json', 'openai-processing-ms': '245.5' });
    response.end(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '本轮结束。' } }],
      usage: { total_tokens: 1220, prompt_tokens: 1200, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 1024 } },
    }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    upstream.close((error) => error ? reject(error) : resolve());
  }));
  const address = upstream.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = 'http://127.0.0.1:' + address.port + '/v1';
  const previous = process.env.LLM_TRUSTED_BASE_URLS;
  process.env.LLM_TRUSTED_BASE_URLS = baseUrl;
  t.after(() => {
    if (previous === undefined) delete process.env.LLM_TRUSTED_BASE_URLS;
    else process.env.LLM_TRUSTED_BASE_URLS = previous;
  });

  const messages = [{ role: 'user', content: '入殿' }];
  const response = await POST(new Request('http://localhost/api/llm', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'mainline', config: { baseUrl, model: 'test-model' }, messages, settings, stream: true }),
  }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/x-ndjson/);
  assert.deepEqual((await response.text()).trim().split('\n').map((line) => JSON.parse(line)), [{
    type: 'complete', completion: {
      reply: { role: 'assistant', content: '本轮结束。' },
      contextTokens: 1220,
      metrics: { inputTokens: 1200, outputTokens: 20, cachedTokens: 1024, processingMs: 245.5 },
    },
  }]);
  assert.equal(requests.length, 3);
  const [withUsage, stream, json] = requests.map(({ path, body }) => {
    assert.equal(path, '/v1/chat/completions');
    return body;
  });
  assert.deepEqual(stream, { ...json, stream: true });
  assert.deepEqual(withUsage, { ...stream, stream_options: { include_usage: true } });
  assert.equal(json.model, 'test-model');
  assert.ok(Array.isArray(json.messages));
  assert.equal(json.messages[0].role, 'system');
  assert.deepEqual(json.messages.slice(1), messages);
  assert.ok(Array.isArray(json.tools));
  const toolNames = json.tools.map(({ function: definition }) => definition.name);
  assert.deepEqual(toolNames, ['search', 'read', 'write', 'delete', 'scene_participants', 'show_text']);
  assert.match(json.messages[0].content, /<sfw>/);
  assert.doesNotMatch(JSON.stringify(json.tools), /cupSize/);
  const adultResponse = await POST(new Request('http://localhost/api/llm', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'mainline', config: { baseUrl, model: 'test-model' }, messages, settings: { ...settings, nsfw: true } }),
  }));
  assert.equal(adultResponse.status, 200);
  const adult = requests.at(-1)!.body;
  assert.match(JSON.stringify(adult.messages), /<nsfw>/);
  assert.doesNotMatch(JSON.stringify(adult.messages), /<sfw>/);
  assert.match(JSON.stringify(adult.tools), /cupSize/);
  const refused = await POST(new Request('http://localhost/api/llm', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'mainline', config: { baseUrl, model: 'refused' }, messages, settings }),
  }));
  assert.equal(refused.status, 502);
  assert.match(await refused.text(), /模型服务拒绝/);
});

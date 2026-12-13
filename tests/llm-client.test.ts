import assert from 'node:assert/strict';
import test from 'node:test';
import { requestMainline } from '../src/app/settings/llm-client';
import type { MainlineMessage } from '../src/lib/mainline-protocol';
import type { MainlineCompletion, MainlineProgress } from '../src/lib/mainline-stream';
import { replaceGlobal, settings } from './fixtures';

const config = { baseUrl: 'https://example.com/v1', model: 'test-model', apiKey: '', contextWindow: 1000 };
const input: MainlineMessage[] = [{ role: 'user', content: '进殿' }];
const completion: MainlineCompletion = {
  reply: { role: 'assistant', content: null },
  contextTokens: 1200,
  metrics: { inputTokens: 1100, outputTokens: 100, cachedTokens: 1024, processingMs: 1200 },
};

test('客户端读取分段的流式进度和结果，完成时提交尚未呈现的进度', async (t) => {
  const payload = [
    { type: 'reasoning', delta: '先写' },
    { type: 'tool', index: 0, tool: { name: 'write', kind: 'draft', key: 'scene' }, received: 38 },
    { type: 'complete', completion },
  ].map((event) => JSON.stringify(event)).join('\n');
  const bytes = new TextEncoder().encode(payload);
  const cut = new TextEncoder().encode(payload.slice(0, payload.indexOf('先写'))).length + 1;
  const body = new ReadableStream({ start(controller) {
    controller.enqueue(bytes.slice(0, cut));
    controller.enqueue(bytes.slice(cut));
    controller.close();
  } });
  const signal = new AbortController().signal;
  replaceGlobal(t, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/llm');
    assert.equal(init.signal, signal);
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(String(init.body)), { action: 'mainline', config, messages: input, settings, stream: true });
    return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } });
  });
  replaceGlobal(t, 'requestAnimationFrame', () => 1);
  let cancelledFrame = 0;
  replaceGlobal(t, 'cancelAnimationFrame', (frame: number) => { cancelledFrame = frame; });
  const progress: MainlineProgress[] = [];
  const result = await requestMainline(config, input, settings, signal, (batch) => progress.push(...batch));
  assert.equal(cancelledFrame, 1);
  assert.deepEqual(progress, [
    { type: 'reasoning', delta: '先写' },
    { type: 'tool', index: 0, tool: { name: 'write', kind: 'draft', key: 'scene' }, received: 38 },
  ]);
  assert.deepEqual(result, { ...completion, reasoning: undefined });
});

test('客户端兼容一次性 JSON 响应，并把服务错误传给调用方', async (t) => {
  const request = () => requestMainline(config, input, settings, new AbortController().signal, () => {
    assert.fail('该请求不会返回流式进度');
  });
  let response = Response.json(completion);
  replaceGlobal(t, 'fetch', async () => response);
  assert.deepEqual(await request(), { ...completion, reasoning: undefined });
  response = Response.json({ error: '模型不可用' }, { status: 502 });
  await assert.rejects(request(), /模型不可用/);
});

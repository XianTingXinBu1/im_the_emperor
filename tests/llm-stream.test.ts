import assert from 'node:assert/strict';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import test from 'node:test';
import { ChatCompletionStreamError, readChatCompletionStream } from '../src/lib/chat-completion-stream';
import { parseMainlineMessages, parseMainlineReply, readMainlineReasoning } from '../src/lib/mainline-protocol';
import { parseMainlineMetrics, type MainlineProgress } from '../src/lib/mainline-stream';
import { toolCall } from './fixtures';

function stream(chunks: string[]) {
  const response = new IncomingMessage(new Socket());
  for (const chunk of chunks) response.push(Buffer.from(chunk));
  response.push(null);
  return response;
}

function event(data: object) {
  return 'data: ' + JSON.stringify(data) + '\r\n\r\n';
}

test('流式响应按工具索引重组参数，并保留推理和 token 用量', async () => {
  const first = event({ choices: [{ delta: {
    reasoning_content: '先',
    tool_calls: [
      { index: 1, id: 's', function: { name: 'show_', arguments: '{"key":"scene"}' } },
      { index: 0, id: 'w', function: { name: 'write', arguments: '{"kind":"draft","key":"scene",' } },
    ],
  } }] });
  const second = event({ choices: [{ finish_reason: 'tool_calls', delta: {
    reasoning_content: '写草稿',
    tool_calls: [
      { index: 0, function: { arguments: '"value":"宫门开了。"}' } },
      { index: 1, function: { name: 'text' } },
    ],
  } }] });
  const usage = { prompt_tokens: 2000, completion_tokens: 35, prompt_tokens_details: { cached_tokens: 1024 } };
  const body = first + second + event({ choices: [], usage }) + 'data: [DONE]\r\n\r\n';
  const progress: MainlineProgress[] = [];
  const result = await readChatCompletionStream(stream([body.slice(0, 4), body.slice(4, first.length - 1), body.slice(first.length - 1)]),
    (update) => progress.push(update));
  const choice = result.choices[0];
  assert.equal(choice.finish_reason, 'tool_calls');
  assert.deepEqual(parseMainlineReply(choice.message)?.tool_calls, [
    toolCall('write', { kind: 'draft', key: 'scene', value: '宫门开了。' }, 'w'),
    toolCall('show_text', { key: 'scene' }, 's'),
  ]);
  assert.equal(readMainlineReasoning(choice.message), '先写草稿');
  assert.deepEqual(progress.filter(({ type }) => type === 'reasoning'), [
    { type: 'reasoning', delta: '先' }, { type: 'reasoning', delta: '写草稿' },
  ]);
  assert.ok(progress.some((update) => update.type === 'tool' && update.tool.kind === 'draft' && update.tool.key === 'scene'));
  assert.deepEqual(result.usage, usage);
});

test('流式响应对中断和无效数据报告错误', async () => {
  const ignore = () => {};
  const partial = event({ choices: [{ delta: { content: '断在这里' } }] });
  await assert.rejects(readChatCompletionStream(stream([partial]), ignore), { name: 'Error', message: /回复中断/ });
  await assert.rejects(readChatCompletionStream(stream(['data: {\n\n']), ignore), ChatCompletionStreamError);
  const refused = event({ choices: [{ delta: { refusal: 'refused' }, finish_reason: 'stop' }] });
  await assert.rejects(readChatCompletionStream(stream([refused]), ignore), /模型服务拒绝/);
});

test('主线协议要求每个工具调用都按顺序对应结果并保留服务推理数据', () => {
  const user = { role: 'user', content: '入宫' };
  const calls = [toolCall('write', { key: 'scene' }), toolCall('show_text', { key: 'scene' })];
  const assistant = { role: 'assistant', content: null, tool_calls: calls, reasoning_content: '先写后展示' };
  const results = calls.map(({ id }) => ({ role: 'tool', tool_call_id: id, content: '{"ok":true}' }));
  const messages = [user, assistant, ...results];
  assert.deepEqual(parseMainlineMessages(messages), messages);
  assert.equal(parseMainlineMessages(messages.slice(0, -1)), undefined);
  assert.equal(parseMainlineMessages([user, assistant, ...results.toReversed()]), undefined);
  assert.equal(parseMainlineReply({ ...assistant, tool_calls: [calls[0], calls[0]] }), undefined);
});

test('用量统计接受缓存命中和小数耗时，过滤无效指标', () => {
  assert.deepEqual(parseMainlineMetrics({ inputTokens: 2048, outputTokens: -1, cachedTokens: 0, processingMs: 123.5 }), {
    inputTokens: 2048, outputTokens: undefined, cachedTokens: 0, processingMs: 123.5,
  });
  assert.equal(parseMainlineMetrics({ cachedTokens: '1', processingMs: Infinity }), undefined);
});

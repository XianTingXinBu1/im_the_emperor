import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultContextWindow, parseContextWindow, parseLlmConfig, parseLlmConnection } from '../src/lib/llm';
import { buildMainlinePrompt, parseMainlineSettings } from '../src/lib/mainline-settings';
import { settings } from './fixtures';

test('LLM 设置规范化地址及模型 ID，并为旧设置提供默认窗口', () => {
  assert.deepEqual(parseLlmConfig({ baseUrl: ' https://example.com/v1/chat/completions/ ', model: ' model ', apiKey: ' key ' }), {
    config: { baseUrl: 'https://example.com/v1', model: 'model', apiKey: 'key', contextWindow: defaultContextWindow },
  });
  assert.equal(parseContextWindow(' 8192 '), 8192);
  for (const bad of ['1e3', 0, 2.5, Infinity]) assert.equal(parseContextWindow(bad), undefined);
  assert.equal(parseLlmConfig({ baseUrl: 'https://example.com', model: 'model', contextWindow: 0 }).config, undefined);
  assert.equal(parseLlmConnection({ baseUrl: 'https://example.com/v1?x=y' }).connection, undefined);
  assert.equal(parseLlmConnection({ baseUrl: 'https://example.com/v1', apiKey: 'key with space' }).connection, undefined);
});

test('存档设定会校验字数和角色控制模式，并用于生成正文指南', () => {
  const result = parseMainlineSettings({ ...settings, countryName: ' 景国 ', perspective: 'first', minLength: 200 });
  assert.ok(result);
  assert.equal(result.countryName, '景国');
  const prompt = buildMainlinePrompt(result);
  assert.match(prompt, /第一人称/);
  assert.match(prompt, /不应低于 200 字/);
  assert.match(prompt, /萧明/);
  assert.equal(parseMainlineSettings({ ...settings, minLength: 0 }), undefined);
  assert.equal(parseMainlineSettings({ ...settings, controlMode: 'objective', interruption: 'retell' })?.interruption, 'none');
});

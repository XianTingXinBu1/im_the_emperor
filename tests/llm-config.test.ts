import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultContextWindow, parseContextWindow, parseLlmConfig, parseLlmConnection } from '../src/lib/llm';
import { loadLlmPreferences, saveLlmPreferences } from '../src/lib/llm-preferences';
import { buildMainlinePrompt, parseMainlineSettings } from '../src/lib/mainline-settings';
import { installSaveStorage, replaceGlobal, settings } from './fixtures';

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

test('LLM 密钥从原标签页迁移，新标签页保留配置，清空后旧密钥不会被恢复', (t) => {
  const storage = installSaveStorage(t);
  const configKey = 'im-the-emperor.llm-config';
  const legacyKey = 'im-the-emperor.llm-api-key';
  const legacyConfig = { baseUrl: 'https://example.com/v1', model: 'test-model' };
  const key = JSON.stringify({ baseUrl: legacyConfig.baseUrl, apiKey: 'test-key' });
  let sessionKey: string | null = key;
  replaceGlobal(t, 'sessionStorage', {
    getItem: (name: string) => name === legacyKey ? sessionKey : null,
    removeItem: () => { sessionKey = null; },
  });
  storage.setItem(configKey, JSON.stringify(legacyConfig));

  const config = { ...legacyConfig, contextWindow: defaultContextWindow, apiKey: 'test-key' };
  assert.deepEqual(loadLlmPreferences(), config);
  assert.equal(sessionKey, null);
  assert.deepEqual(loadLlmPreferences(), config);

  assert.ok(saveLlmPreferences({ ...config, apiKey: '' }));
  sessionKey = key;
  assert.deepEqual(loadLlmPreferences(), { ...config, apiKey: '' });
});

test('迁移时仅使用与已保存服务地址匹配的密钥', (t) => {
  const storage = installSaveStorage(t);
  const config = { baseUrl: 'https://example.com/v1', model: 'test-model', contextWindow: defaultContextWindow };
  const configKey = 'im-the-emperor.llm-config';
  storage.setItem(configKey, JSON.stringify(config));
  replaceGlobal(t, 'sessionStorage', {
    getItem: () => JSON.stringify({ baseUrl: 'https://other.example/v1', apiKey: 'test-key' }),
  });
  assert.deepEqual(loadLlmPreferences(), { ...config, apiKey: '' });
  assert.deepEqual(JSON.parse(storage.getItem(configKey)!), config);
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

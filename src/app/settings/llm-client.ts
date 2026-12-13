import type { LlmConfig, LlmConnection } from '../../lib/llm';
import { parseMainlineReply, type MainlineMessage } from '../../lib/mainline-protocol';
import type { MainlineSettings } from '../../lib/mainline-settings';

type LlmRequest = { action: 'mainline'; config: LlmConfig; messages: MainlineMessage[]; settings: MainlineSettings }
  | { action: 'test-mainline'; config: LlmConfig }
  | { action: 'list-models'; config: LlmConnection };

async function requestLlm(payload: LlmRequest, signal: AbortSignal) {
  let response: Response;
  try {
    response = await fetch('/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    throw new Error('暂时无法连接游戏服务，请重试。');
  }

  const result: { reply?: unknown; models?: unknown; ok?: unknown; error?: unknown } | null = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(typeof result?.error === 'string' ? result.error : '游戏服务未返回有效的响应。');
  }
  return result;
}

export async function requestMainline(config: LlmConfig, messages: MainlineMessage[], settings: MainlineSettings, signal: AbortSignal) {
  const result = await requestLlm({ action: 'mainline', config, messages, settings }, signal);
  const reply = parseMainlineReply(result.reply);
  if (!reply) throw new Error('游戏服务未返回有效的主线响应。');
  return reply;
}

export async function testMainlineConnection(config: LlmConfig, signal: AbortSignal) {
  const { ok } = await requestLlm({ action: 'test-mainline', config }, signal);
  if (ok !== true) throw new Error('游戏服务未返回有效的测试结果。');
}

export async function requestModels(config: LlmConnection, signal: AbortSignal) {
  const { models } = await requestLlm({ action: 'list-models', config }, signal);
  if (!Array.isArray(models) || !models.every((id): id is string => typeof id === 'string')) {
    throw new Error('游戏服务未返回有效的模型列表。');
  }
  return models;
}

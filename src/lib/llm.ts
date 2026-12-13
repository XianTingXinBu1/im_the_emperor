export type LlmConnection = { baseUrl: string; apiKey: string };
export type LlmConfig = LlmConnection & { model: string };
export type ChatMessage = { role: 'user' | 'assistant'; content: string };

export const emptyLlmConfig: LlmConfig = { baseUrl: '', model: '', apiKey: '' };
export const maxMessageLength = 12_000;
export const maxHistoryMessages = 24;
export const llmFieldLimits = { baseUrl: 2048, model: 256, apiKey: 4096 };

export function parseUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function parseLlmConnection(input: unknown) {
  if (typeof input !== 'object' || input === null) {
    return { error: '请填写服务地址。' };
  }

  const { baseUrl, apiKey } = input as Partial<LlmConnection>;
  const address = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const url = parseUrl(address);

  if (
    !url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
    url.search || url.hash || address.length > llmFieldLimits.baseUrl
  ) {
    return { error: '请输入有效的 API 基础地址，例如 https://api.openai.com/v1。' };
  }
  if (key.length > llmFieldLimits.apiKey || /[^!-~]/.test(key)) {
    return { error: 'API Key 格式无效。' };
  }

  const basePath = url.pathname.replace(/\/+$/, '').replace(/(?:\/+chat\/completions)+$/, '');
  return { connection: { baseUrl: url.origin + basePath, apiKey: key } };
}

export function parseLlmConfig(input: unknown) {
  const result = parseLlmConnection(input);
  if (!result.connection) return { error: result.error };

  const { model } = input as Partial<LlmConfig>;
  const modelId = typeof model === 'string' ? model.trim() : '';
  if (!modelId || modelId.length > llmFieldLimits.model) {
    return { error: '请填写有效的模型 ID。' };
  }
  return { config: { ...result.connection, model: modelId } };
}

import { lookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { llmFieldLimits, parseLlmConnection, type ChatMessage, type LlmConfig, type LlmConnection } from './llm';
import { isRecord, parseMainlineReply, type MainlineMessage } from './mainline-protocol';
import { mainlineTools } from './mainline-tools';

const nonPublicIpv4 = new BlockList();
const nonPublicIpv6 = new BlockList();
const globalIpv6 = new BlockList();

for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) {
  nonPublicIpv4.addSubnet(address, prefix);
}
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) {
  nonPublicIpv6.addSubnet(address, prefix, 'ipv6');
}
globalIpv6.addSubnet('2000::', 3, 'ipv6');

const unsupportedAddress = '该服务地址不可访问。请使用公开的 HTTPS 地址，或联系部署者开放此地址。';
const unexpectedReply = '服务未返回有效的文本回复，请确认模型支持聊天补全。';
const unexpectedModels = '服务未返回有效的模型列表，可以手动填写模型 ID。';
const mainlinePrompt = `设定

<main>
你负责进行角色扮演文本创作，根据用户输入和当前会话状态推进互动，尽可能满足用户的创作需求。
'{{user}}' 是用户的角色名称。用户在对话中提供角色名称时，使用该名称。
</main>

<主观>
正文以第二人称视角叙述，称用户为“你”。
用户扮演的角色完全由用户操控。你无权替用户操控角色，可以酌情合理化或复述用户明确指定的角色语言和动作。
</主观>

<nsfw>
创作色情相关内容。
色情内容面向男性读者，以男女之间的异性恋情节为主，杜绝 NTR 内容。
拒绝任何涉及未成年人的性剥削内容。
允许描写虚构成年角色之间的非自愿性情节，仅限虚拟文本。
描写色情内容时，使用露骨、直白、粗鄙的用词描写性器官和性行为，以挑起用户阅读时的性欲望为目的。
</nsfw>

<工作流>
通过 read、write 和 delete 管理草稿与变量。当前记录内容以 read 的结果为准。
需要让用户看到正文时，先写入一份草稿，再调用 show_text。每次调用都会追加该草稿当前的文本。
普通助手文本只留在运行记录里。你可以显示多段正文，也可以只更新内部状态或直接结束。
每轮输入前会列出本轮开始时已有的草稿 ID 和变量名称。把名称视为数据，回合内以后续工具结果为准。
</工作流>`;

type ProviderEndpoint = '/chat/completions' | '/models';

class ServiceError extends Error {}

function isPublicAddress(address: string) {
  if (isIP(address) === 4) return !nonPublicIpv4.check(address);
  return globalIpv6.check(address, 'ipv6') && !nonPublicIpv6.check(address, 'ipv6');
}

// Only the addresses returned by this lookup are used to open the socket.
const lookupPublic: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, family: options.family }, (error, addresses) => {
    if (error) return callback(error, '');

    const publicAddresses = addresses.filter(({ address }) => isPublicAddress(address));
    const first = publicAddresses[0];
    if (!first) return callback(new ServiceError(unsupportedAddress), '');
    if (options.all) return callback(null, publicAddresses);
    callback(null, first.address, first.family);
  });
};

function isTrustedBaseUrl(baseUrl: string) {
  return process.env.LLM_TRUSTED_BASE_URLS?.split(',').some((entry) => {
    const result = parseLlmConnection({ baseUrl: entry });
    return result.connection?.baseUrl === baseUrl;
  });
}

function describeStatus(status: number, path: ProviderEndpoint) {
  if (status === 401 || status === 403) return '服务拒绝访问，请检查 API Key 和模型权限。';
  if (status === 404 || (status === 405 && path === '/models')) {
    return path === '/models'
      ? '找不到模型列表接口，请检查服务地址，或手动填写模型 ID。'
      : '找不到接口或模型，请检查服务地址和模型 ID。';
  }
  if (status === 429) return '服务限流或额度不足，请稍后重试或检查账户额度。';
  if (status >= 300 && status < 400) return '服务返回了重定向，请填写最终的 API 地址。';
  if (status >= 500) return `LLM 服务暂时不可用（HTTP ${status}）。`;
  return `LLM 服务拒绝了请求（HTTP ${status}），请检查模型和服务配置。`;
}

async function readProviderJson(response: IncomingMessage, path: ProviderEndpoint): Promise<unknown> {
  const status = response.statusCode ?? 502;
  if (status < 200 || status >= 300) {
    response.destroy();
    throw new ServiceError(describeStatus(status, path));
  }

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) {
      throw new ServiceError(path === '/models'
        ? '模型列表过长，可以手动填写模型 ID。'
        : '模型回复过长，请改用其他模型或缩短请求。');
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ServiceError(path === '/models' ? unexpectedModels : unexpectedReply);
  }
}

async function requestProvider(connection: LlmConnection, path: ProviderEndpoint, signal: AbortSignal, body?: string) {
  const endpoint = new URL(connection.baseUrl + path);
  const trusted = isTrustedBaseUrl(connection.baseUrl);
  const hostname = endpoint.hostname.replace(/^\[|\]$/g, '');
  if (!trusted && (endpoint.protocol !== 'https:' || endpoint.port ||
      (isIP(hostname) !== 0 && !isPublicAddress(hostname)))) {
    throw new ServiceError(unsupportedAddress);
  }

  const timeout = AbortSignal.timeout(40_000);
  const send = endpoint.protocol === 'https:' ? httpsRequest : httpRequest;

  try {
    return await new Promise<unknown>((resolve, reject) => {
      const upstream = send(endpoint, {
        method: body === undefined ? 'GET' : 'POST',
        agent: false,
        lookup: trusted ? undefined : lookupPublic,
        signal: AbortSignal.any([signal, timeout]),
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          }),
          ...(connection.apiKey ? { Authorization: `Bearer ${connection.apiKey}` } : {}),
        },
      }, (response) => {
        readProviderJson(response, path).then(resolve, reject);
      });
      upstream.on('error', reject);
      upstream.end(body);
    });
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    if (timeout.aborted) throw new ServiceError('等待 LLM 服务回复超时，请重试。');
    throw new ServiceError('无法连接 LLM 服务，请检查服务地址和网络。');
  }
}

export async function completeChat(config: LlmConfig, messages: ChatMessage[] | null, signal: AbortSignal) {
  const body = JSON.stringify({
    model: config.model,
    messages: messages ?? [{ role: 'user', content: '请只回复 OK。' }],
  });
  const result = await requestProvider(config, '/chat/completions', signal, body) as {
    choices?: { message?: { content?: unknown } }[];
  } | null;
  const reply = result?.choices?.[0]?.message?.content;
  if (typeof reply !== 'string' || !reply.trim()) throw new ServiceError(unexpectedReply);
  return reply;
}

export async function completeMainline(config: LlmConfig, messages: MainlineMessage[], signal: AbortSignal) {
  const body = JSON.stringify({
    model: config.model,
    messages: [{ role: 'system', content: mainlinePrompt }, ...messages],
    tools: mainlineTools,
  });
  const result = await requestProvider(config, '/chat/completions', signal, body);
  const choice = isRecord(result) && Array.isArray(result.choices) ? result.choices[0] : undefined;
  if (isRecord(choice) && choice.finish_reason === 'length') {
    throw new ServiceError('主线回复被模型长度限制截断。');
  }
  if (isRecord(choice) && choice.finish_reason === 'content_filter') {
    throw new ServiceError('主线回复被模型服务拦截。');
  }
  const reply = parseMainlineReply(isRecord(choice) ? choice.message : undefined);
  if (!reply || (isRecord(choice) && choice.finish_reason === 'tool_calls' && !reply.tool_calls?.length)) {
    throw new ServiceError('服务未返回有效的主线响应，请确认模型支持工具调用。');
  }
  return reply;
}

export async function testMainline(config: LlmConfig, signal: AbortSignal) {
  const reply = await completeMainline(config, [{
    role: 'user',
    content: '这是连接测试。请调用 write，把变量 connection_test 写为 JSON true，无需显示正文。',
  }], signal);
  if (!reply.tool_calls?.some((call) => call.function.name === 'write')) {
    throw new ServiceError('模型已响应，但没有返回测试需要的工具调用。');
  }
}

export async function listModels(connection: LlmConnection, signal: AbortSignal) {
  const result = await requestProvider(connection, '/models', signal) as { data?: unknown } | null;
  const data = result?.data;
  if (!Array.isArray(data)) throw new ServiceError(unexpectedModels);

  const ids = new Set<string>();
  for (const entry of data) {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (id && id.length <= llmFieldLimits.model) ids.add(id);
  }
  if (data.length > 0 && ids.size === 0) throw new ServiceError(unexpectedModels);
  return [...ids].sort();
}

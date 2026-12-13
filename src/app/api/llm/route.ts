import { maxHistoryMessages, maxMessageLength, parseLlmConfig, parseLlmConnection, type ChatMessage } from '../../../lib/llm';
import { completeChat, completeMainline, listModels, summarizeMainline, testMainline } from '../../../lib/llm-server';
import { parseMainlineSummary, parseMainlineSummarySource } from '../../../lib/mainline-context';
import { parseMainlineMessages } from '../../../lib/mainline-protocol';
import { parseMainlineSettings } from '../../../lib/mainline-settings';
import type { MainlineStreamEvent } from '../../../lib/mainline-stream';

export const runtime = 'nodejs';

const maxRequestBytes = 2 * 1024 * 1024;

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status });
}

function validMessage(message: unknown): message is ChatMessage {
  if (typeof message !== 'object' || message === null) return false;
  const { role, content } = message as Partial<ChatMessage>;
  return (role === 'user' || role === 'assistant') && typeof content === 'string' &&
    content.length <= maxMessageLength && Boolean(content.trim());
}

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return errorResponse('请在游戏页面内发起请求。', 403);
  }
  const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json' || !request.body) {
    return errorResponse('请求需要使用 JSON 格式。', 415);
  }

  let input;
  try {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxRequestBytes) {
        await reader.cancel();
        return errorResponse('请求内容过长。', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    input = JSON.parse(text + decoder.decode());
  } catch {
    return errorResponse('请求格式无效。', 400);
  }

  try {
    if (input?.action === 'list-models') {
      const result = parseLlmConnection(input.config);
      if (!result.connection) return errorResponse(result.error, 400);
      const models = await listModels(result.connection, request.signal);
      return Response.json({ models });
    }

    const result = parseLlmConfig(input?.config);
    if (!result.config) return errorResponse(result.error, 400);

    if (input.action === 'mainline') {
      const messages = parseMainlineMessages(input.messages);
      if (!messages) return errorResponse('主线请求格式无效或超出长度限制。', 400);
      const settings = parseMainlineSettings(input.settings);
      if (!settings) return errorResponse('存档的创作设置无效。', 400);
      const config = result.config;
      if (input.stream !== true) {
        return Response.json(await completeMainline(config, messages, settings, request.signal));
      }

      const abort = new AbortController();
      const signal = AbortSignal.any([request.signal, abort.signal]);
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (event: MainlineStreamEvent) => {
            if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
          };
          try {
            const completion = await completeMainline(config, messages, settings, signal, send);
            send({ type: 'complete', completion });
          } catch (error) {
            send({ type: 'error', error: error instanceof Error ? error.message : 'LLM 服务请求失败。' });
          } finally {
            if (!abort.signal.aborted) controller.close();
          }
        },
        cancel() { abort.abort(); },
      });
      return new Response(stream, { headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      } });
    }
    if (input.action === 'summarize-mainline') {
      const entries = parseMainlineSummarySource(input.entries);
      const summary = parseMainlineSummary(input.summary);
      if (!entries || (input.summary !== undefined && !summary)) {
        return errorResponse('上下文压缩请求格式无效或超出长度限制。', 400);
      }
      const updatedSummary = await summarizeMainline(result.config, summary, entries, request.signal);
      return Response.json({ summary: updatedSummary });
    }
    if (input.action === 'test-mainline') {
      await testMainline(result.config, request.signal);
      return Response.json({ ok: true });
    }

    const messages: unknown = input?.messages;
    if (messages !== null && (!Array.isArray(messages) || messages.length > maxHistoryMessages ||
        messages.at(-1)?.role !== 'user' || !messages.every(validMessage))) {
      return errorResponse('聊天消息格式无效或超出长度限制。', 400);
    }

    const reply = await completeChat(result.config, messages, request.signal);
    return Response.json({ reply });
  } catch (error) {
    return errorResponse(error instanceof Error ? error.message : 'LLM 服务请求失败。', 502);
  }
}

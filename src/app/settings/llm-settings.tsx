'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { llmFieldLimits, parseLlmConfig, parseLlmConnection, parseUrl } from '../../lib/llm';
import { requestModels, testMainlineConnection } from './llm-client';
import { usePreferences } from './preferences';
import styles from './settings.module.css';

export function LlmSettings() {
  const { ready, llm, saveLlm } = usePreferences();
  const [edited, setEdited] = useState<typeof llm>();
  const draft = edited ?? llm;
  const [windowInput, setWindowInput] = useState<string>();
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const [models, setModels] = useState<string[]>([]);
  const [pending, setPending] = useState<'models' | 'test' | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function update(field: 'baseUrl' | 'apiKey' | 'model', value: string) {
    setStatus(undefined);
    if (field !== 'model') setModels([]);
    setEdited((current) => {
      const previous = current ?? llm;
      const next = { ...previous, [field]: value };
      if (field === 'baseUrl' && previous.apiKey &&
          parseUrl(value)?.origin !== parseUrl(previous.baseUrl)?.origin) {
        next.apiKey = '';
      }
      return next;
    });
  }

  async function runRequest(
    action: 'models' | 'test',
    loadingText: string,
    perform: (signal: AbortSignal) => Promise<{ text: string; models?: string[] }>,
  ) {
    const controller = new AbortController();
    request.current = controller;
    setPending(action);
    setStatus({ text: loadingText });
    try {
      const result = await perform(controller.signal);
      if (!controller.signal.aborted) {
        if (result.models) setModels(result.models);
        setStatus({ text: result.text });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus({ text: error instanceof Error ? error.message : '请求失败，请重试。', error: true });
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(null);
    }
  }

  function loadModels() {
    if (request.current) return;

    const { connection, error } = parseLlmConnection(draft);
    if (!connection) {
      setStatus({ text: error, error: true });
      return;
    }

    setModels([]);
    void runRequest('models', '正在获取模型列表…', async (signal) => {
      const ids = await requestModels(connection, signal);
      return {
        models: ids,
        text: ids.length ? `已获取 ${ids.length} 个模型。` : '服务未提供可选模型，可以手动填写模型 ID。',
      };
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;

    const result = parseLlmConfig({ ...draft, contextWindow: windowInput ?? draft.contextWindow });
    if (!result.config) {
      setStatus({ text: result.error, error: true });
      return;
    }
    const { config } = result;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter?.getAttribute('value') !== 'test') {
      const persisted = saveLlm(config);
      setEdited(undefined);
      setWindowInput(undefined);
      setStatus({ text: persisted ? '配置已保存。' : '配置已应用。浏览器存储不可用，重新打开页面可能需要重新填写。' });
      return;
    }

    void runRequest('test', '正在测试连接…', async (signal) => {
      await testMainlineConnection(config, signal);
      return { text: '连接成功，模型已返回工具调用。' };
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      <fieldset className={styles.fields} aria-label="服务配置" disabled={!ready || pending !== null}>
        <label>
          服务地址
          <input
            type="url"
            placeholder="https://api.openai.com/v1"
            value={draft.baseUrl}
            onChange={(event) => update('baseUrl', event.target.value)}
            maxLength={llmFieldLimits.baseUrl}
            autoComplete="off"
            required
          />
        </label>
        <label>
          API Key <span className={styles.optional}>（可选）</span>
          <input
            type="password"
            value={draft.apiKey}
            onChange={(event) => update('apiKey', event.target.value)}
            maxLength={llmFieldLimits.apiKey}
            aria-describedby="llm-key-hint"
            autoComplete="off"
          />
        </label>
        <p className={styles.hint} id="llm-key-hint">需要鉴权时请填写。点击「保存配置」后，密钥会保存在当前浏览器。清空密钥后再次保存即可移除。</p>
        <div className={styles.modelPicker}>
          <div className={styles.modelRow}>
            <label>
              模型 ID
              <input
                type="text"
                value={draft.model}
                onChange={(event) => update('model', event.target.value)}
                maxLength={llmFieldLimits.model}
                autoComplete="off"
                spellCheck={false}
                required
              />
            </label>
            <button type="button" onClick={loadModels}>
              {pending === 'models' ? '正在获取…' : '获取模型列表'}
            </button>
          </div>
          {models.length > 0 && (
            <select
              aria-label="从模型列表选择"
              value={models.includes(draft.model) ? draft.model : ''}
              onChange={(event) => update('model', event.target.value)}
            >
              <option value="" disabled>从模型列表选择</option>
              {models.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          )}
        </div>
        <label>
          上下文窗口（token）
          <input
            type="text"
            inputMode="numeric"
            value={windowInput ?? draft.contextWindow}
            onChange={(event) => {
              setWindowInput(event.target.value);
              setStatus(undefined);
            }}
            aria-describedby="llm-context-hint"
            required
          />
        </label>
        <p className={styles.hint} id="llm-context-hint">填写模型支持的上下文大小。API 返回的用量达到 80% 时，自动压缩旧回合。</p>
        <div className={styles.actions}>
          <button className={styles.primary} type="submit">保存配置</button>
          <button type="submit" value="test">测试连接</button>
        </div>
      </fieldset>
      <p className={styles.status} role="status" data-error={status?.error} hidden={!status}>{status?.text}</p>
    </form>
  );
}

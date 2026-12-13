'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maxHistoryMessages, maxMessageLength, type ChatMessage } from '../../lib/llm';
import { usePreferences } from '../settings/preferences';
import { requestCompletion } from '../settings/llm-client';
import { ChatPauseMenu } from './pause-menu';
import styles from './chat.module.css';

export function ChatConversation() {
  const visible = useSelectedLayoutSegment() === null;
  const { ready, size, llm } = usePreferences();
  const configured = Boolean(llm.baseUrl && llm.model);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const screen = useRef<HTMLElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const element = screen.current;
    const viewport = window.visualViewport;
    if (!element || !viewport) return;

    const fitViewport = () => {
      if (viewport.scale !== 1) {
        element.style.removeProperty('--chat-top');
        element.style.removeProperty('--chat-height');
        return;
      }

      element.style.setProperty('--chat-top', `${viewport.offsetTop}px`);
      element.style.setProperty('--chat-height', `${viewport.height}px`);
    };

    fitViewport();
    viewport.addEventListener('resize', fitViewport);
    viewport.addEventListener('scroll', fitViewport);
    return () => {
      viewport.removeEventListener('resize', fitViewport);
      viewport.removeEventListener('scroll', fitViewport);
    };
  }, []);

  useEffect(() => {
    const log = transcript.current;
    if (!log) return;

    const observer = new ResizeObserver(() => {
      if (followLatest.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const log = transcript.current;
    if (visible && log && followLatest.current) log.scrollTop = log.scrollHeight;
  }, [messages, size, visible]);

  async function getReply(history: ChatMessage[]) {
    if (request.current) return;

    const controller = new AbortController();
    request.current = controller;
    setWaiting(true);
    setError('');
    try {
      const recent = history.slice(-maxHistoryMessages).map(({ role, content }) => ({
        role,
        content: content.slice(0, maxMessageLength),
      }));
      const reply = await requestCompletion(llm, recent, controller.signal);
      if (!controller.signal.aborted) {
        setMessages((previous) => [...previous, { role: 'assistant', content: reply }]);
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : '未能获得模型回复，请重试。');
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setWaiting(false);
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !ready || request.current) return;

    followLatest.current = true;
    const history: ChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages(history);
    setDraft('');
    setError('');
    input.current?.focus({ preventScroll: true });
    if (configured) void getReply(history);
  }

  return (
    <main ref={screen} className={styles.screen} data-large-text={size === 'large'} hidden={!visible}>
      <header className={styles.header}>
        {visible && <ChatPauseMenu />}
      </header>
      <div
        className={styles.transcript}
        ref={transcript}
        role="log"
        aria-label="聊天记录"
        tabIndex={0}
        onScroll={(event) => {
          const log = event.currentTarget;
          followLatest.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
        }}
      >
        <ol className={styles.messages}>
          {messages.map(({ role, content }, index) => (
            <li key={index} data-role={role}>
              <span className={styles.speaker}>{role === 'assistant' ? '模型' : '你'}</span>
              {content}
            </li>
          ))}
        </ol>
      </div>
      <form className={styles.composer} onSubmit={sendMessage}>
        <div className={styles.feedback} hidden={!ready || (configured && !waiting && !error)}>
          <span role="status" data-error={Boolean(error)}>
            {waiting ? '等待模型回复…' : error || (!configured && '配置 LLM 服务后可收到模型回复。')}
          </span>
          {error && configured && (
            <button type="button" onClick={() => void getReply(messages)}>重试</button>
          )}
        </div>
        <div className={styles.inputBox}>
          <textarea
            ref={input}
            aria-label="消息"
            placeholder="输入消息…"
            rows={1}
            maxLength={maxMessageLength}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button
            type="submit"
            className={`${styles.iconButton} ${styles.send}`}
            aria-label="发送"
            title="发送"
            disabled={!ready || waiting || !draft.trim()}
            onPointerDown={(event) => {
              if (event.button === 0 && document.activeElement === input.current) event.preventDefault();
            }}
          >
            <span className={`${styles.arrow} ${styles.sendArrow}`} aria-hidden="true" />
          </button>
        </div>
      </form>
    </main>
  );
}

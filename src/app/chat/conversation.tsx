'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maxMessageLength } from '../../lib/llm';
import { MainlineSession } from '../../lib/mainline-session';
import { usePreferences } from '../settings/preferences';
import { requestMainline } from '../settings/llm-client';
import { ChatPauseMenu } from './pause-menu';
import styles from './chat.module.css';

type TranscriptEntry = { kind: 'player' | 'text'; content: string };

export function ChatConversation() {
  const preferences = usePreferences();
  return <Conversation key={preferences.llm.baseUrl} {...preferences} />;
}

function Conversation({ ready, size, llm }: Pick<ReturnType<typeof usePreferences>, 'ready' | 'size' | 'llm'>) {
  const visible = useSelectedLayoutSegment() === null;
  const configured = Boolean(llm.baseUrl && llm.model);
  const [draft, setDraft] = useState('');
  const [transcriptEntries, setTranscriptEntries] = useState<TranscriptEntry[]>([]);
  const [session] = useState(() => new MainlineSession());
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
  }, [transcriptEntries, size, visible]);

  async function runMainline(playerInput?: string) {
    if (request.current || !configured) return;

    const controller = new AbortController();
    request.current = controller;
    setWaiting(true);
    setError('');
    try {
      const notice = await session.run(
        playerInput,
        (messages) => requestMainline(llm, messages, controller.signal),
        (content) => setTranscriptEntries((entries) => [...entries, { kind: 'text', content }]),
        controller.signal,
      );
      if (notice && !controller.signal.aborted) setError(notice);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : '主线运行中断，请重试。');
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setWaiting(false);
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !ready || !configured || request.current) return;

    followLatest.current = true;
    setTranscriptEntries((entries) => [...entries, { kind: 'player', content: text }]);
    setDraft('');
    input.current?.focus({ preventScroll: true });
    void runMainline(text);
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
        aria-label="玩家输入与正文"
        tabIndex={0}
        onScroll={(event) => {
          const log = event.currentTarget;
          followLatest.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
        }}
      >
        <ol className={styles.messages}>
          {transcriptEntries.map(({ kind, content }, index) => (
            <li key={index} data-kind={kind}>
              <span className={styles.speaker}>{kind === 'text' ? '正文' : '你'}</span>
              {content}
            </li>
          ))}
        </ol>
      </div>
      <form className={styles.composer} onSubmit={sendMessage}>
        <div className={styles.feedback} hidden={!ready || (configured && !waiting && !error)}>
          <span role="status" data-error={Boolean(error)}>
            {waiting ? '主线运行中…' : error || (!configured && '请先在设置中配置支持工具调用的模型。')}
          </span>
          {error && configured && session.canRetry && (
            <button type="button" onClick={() => void runMainline()}>重试</button>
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
            disabled={!ready || !configured || waiting || !draft.trim()}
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

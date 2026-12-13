'use client';

import Link from 'next/link';
import { useSearchParams, useSelectedLayoutSegment } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maxMessageLength } from '../../lib/llm';
import { loadMainlineSave, saveMainlineProgress, type MainlineSave } from '../../lib/mainline-saves';
import { MainlineSession } from '../../lib/mainline-session';
import { usePreferences } from '../settings/preferences';
import { requestMainline, requestMainlineSummary } from '../settings/llm-client';
import { ChatPauseMenu } from './pause-menu';
import { CreateSave, SaveScreen } from './save-screen';
import styles from './chat.module.css';

export function ChatConversation() {
  const saveId = useSearchParams().get('save');
  const visible = useSelectedLayoutSegment() === null;
  if (saveId) return <SavedConversation key={saveId} id={saveId} visible={visible} />;
  return visible ? <CreateSave /> : null;
}

function SavedConversation({ id, visible }: { id: string; visible: boolean }) {
  const [save, setSave] = useState<MainlineSave>();
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      setSave(loadMainlineSave(id));
    } catch {
      setError('找不到此存档，或浏览器无法读取它。');
    }
  }, [id]);

  if (save) return <Conversation save={save} visible={visible} />;
  if (!visible) return null;
  return (
    <SaveScreen title="加载存档">
      {error ? <>
        <p role="alert">{error}</p>
        <p><Link href="/saves">返回存档列表</Link></p>
      </> : <p role="status">正在读取存档…</p>}
    </SaveScreen>
  );
}

function StoryText({ content }: { content: string }) {
  return content.split(/(「[^「」]+」|\*\*[^*\n]+\*\*|\*[^*\n]+\*|__[^_\n]+__|_[^_\n]+_)/u).map((part, index) => {
    if (index % 2 === 0) return part;
    if (part.startsWith('「')) {
      return (
        <span key={index}>「<span className={styles.dialogue}><StoryText content={part.slice(1, -1)} /></span>」</span>
      );
    }
    if (part.startsWith('**') || part.startsWith('__')) {
      return <strong key={index}><StoryText content={part.slice(2, -2)} /></strong>;
    }
    return <em key={index}><StoryText content={part.slice(1, -1)} /></em>;
  });
}

function Conversation({ save, visible }: { save: MainlineSave; visible: boolean }) {
  const { ready, size, llm } = usePreferences();
  const { id, settings } = save;
  const configured = Boolean(llm.baseUrl && llm.model);
  const [draft, setDraft] = useState('');
  const [transcriptEntries, setTranscriptEntries] = useState(save.transcript);
  const transcriptState = useRef(save.transcript);
  const revision = useRef(save.revision);
  const [session] = useState(() => new MainlineSession(settings.minLength, save.session));
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState(() => session.canRetry ? '上一轮尚未结束，可以重试继续。' : '');
  const [saveError, setSaveError] = useState('');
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
    let pendingInput = playerInput;
    try {
      const notice = await session.run(
        playerInput,
        {
          context: llm,
          reply: (messages) => requestMainline(llm, messages, settings, controller.signal),
          summarize: (summary, entries) => requestMainlineSummary(llm, summary, entries, controller.signal),
          transcript: () => transcriptState.current,
        },
        (published) => {
          const entries: MainlineSave['transcript'] = [];
          if (pendingInput !== undefined) {
            entries.push({ kind: 'player', content: pendingInput });
            pendingInput = undefined;
          }
          for (const content of published) entries.push({ kind: 'text', content });
          if (entries.length) {
            transcriptState.current = [...transcriptState.current, ...entries];
            setTranscriptEntries(transcriptState.current);
          }
          try {
            revision.current = saveMainlineProgress({
              ...save,
              revision: revision.current,
              session: session.snapshot(),
              transcript: transcriptState.current,
            });
            setSaveError('');
          } catch (reason) {
            setSaveError(reason instanceof Error ? reason.message : '无法保存当前进度。');
          }
        },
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
    setDraft('');
    input.current?.focus({ preventScroll: true });
    void runMainline(text);
  }

  return (
    <main ref={screen} className={styles.screen} data-large-text={size === 'large'} hidden={!visible}>
      <header className={styles.header}>
        <span className={styles.saveTitle}>{settings.countryName} · {settings.userName}</span>
        {visible && <ChatPauseMenu saveId={id} />}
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
              {kind === 'text' ? <StoryText content={content} /> : (
                <>
                  <span className={styles.speaker}>{settings.userName}</span>
                  {content}
                </>
              )}
            </li>
          ))}
        </ol>
      </div>
      <form className={styles.composer} onSubmit={sendMessage}>
        {saveError && <div className={styles.feedback}><span role="alert" data-error="true">{saveError}</span></div>}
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

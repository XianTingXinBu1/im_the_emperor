'use client';

import Link from 'next/link';
import { useSearchParams, useSelectedLayoutSegment } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { maxMessageLength } from '../../lib/llm';
import { createMainlineMemory } from '../../lib/mainline-memory';
import { parseContextTokens } from '../../lib/mainline-protocol';
import { chatHref, loadMainlineSave, saveMainlineProgress, type MainlineSave } from '../../lib/mainline-saves';
import { MainlineSession, type MainlineInput } from '../../lib/mainline-session';
import type { MainlineMetrics } from '../../lib/mainline-stream';
import { usePreferences } from '../settings/preferences';
import { requestMainline, requestMainlineSummary } from '../settings/llm-client';
import { ModelActivity, updateTurnActivity, type TurnActivity } from './model-activity';
import { ChatPauseMenu } from './pause-menu';
import { PlayerStatus } from './player-status';
import { RelationshipMap } from './relationship-map';
import { CreateSave, SaveScreen } from './save-screen';
import { useTranscriptScroll } from './use-transcript-scroll';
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
    <SaveScreen title="加载存档" backHref="/saves" backLabel="返回存档列表">
      {error ? <p role="alert">{error}</p> : <p role="status">正在读取存档…</p>}
    </SaveScreen>
  );
}

function StoryText({ content, limit = content.length }: { content: string; limit?: number }) {
  let remaining = limit;
  return content.split(/(「[^「」]+」|\*\*[^*\n]+\*\*|\*[^*\n]+\*|__[^_\n]+__|_[^_\n]+_)/u).map((part, index) => {
    if (remaining <= 0) return null;
    const length = Math.min(remaining, part.length);
    remaining -= length;
    if (index % 2 === 0) return part.slice(0, length).replace(/[\uD800-\uDBFF]$/u, '');
    if (part.startsWith('「')) {
      return (
        <span key={index}>
          「<span className={styles.dialogue}><StoryText content={part.slice(1, -1)} limit={length - 1} /></span>
          {length === part.length && '」'}
        </span>
      );
    }
    if (part.startsWith('**') || part.startsWith('__')) {
      return <strong key={index}><StoryText content={part.slice(2, -2)} limit={length - 2} /></strong>;
    }
    return <em key={index}><StoryText content={part.slice(1, -1)} limit={length - 1} /></em>;
  });
}

function PublishedStory({ content, reveal }: { content: string; reveal: boolean }) {
  const [visibleLength, setVisibleLength] = useState(reveal ? 0 : content.length);
  useEffect(() => {
    if (!reveal) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisibleLength(content.length);
      return;
    }
    const start = performance.now();
    const duration = Math.min(1800, content.length * 9);
    let frame = requestAnimationFrame(function render(now) {
      const progress = Math.min(1, (now - start) / duration);
      setVisibleLength(Math.floor(content.length * progress));
      if (progress < 1) frame = requestAnimationFrame(render);
    });
    return () => cancelAnimationFrame(frame);
  }, [content.length, reveal]);

  return <span aria-busy={visibleLength < content.length}><StoryText content={content} limit={visibleLength} /></span>;
}

const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const compactTime = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const shortMilliseconds = new Intl.NumberFormat('en', { maximumFractionDigits: 6 });
const compactPercent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });

function formatProcessingTime(ms: number) {
  if (ms >= 3_600_000) return `${compactTime.format(ms / 3_600_000)}H`;
  if (ms >= 60_000) return `${compactTime.format(ms / 60_000)}M`;
  if (ms >= 1000) return `${compactTime.format(ms / 1000)}s`;
  return `${shortMilliseconds.format(ms)}ms`;
}

function StoryMetrics({ metrics }: { metrics?: MainlineMetrics }) {
  const { inputTokens, outputTokens, processingMs, cachedTokens } = metrics ?? {};
  const hasCacheRate = inputTokens !== undefined && inputTokens > 0 &&
    cachedTokens !== undefined && cachedTokens <= inputTokens;
  const cacheRate = hasCacheRate ? compactPercent.format(cachedTokens / inputTokens) : '—';
  const cells = [
    ['↑', inputTokens === undefined ? '—' : compactTokens.format(inputTokens).replace(/K$/, 'k'),
      inputTokens === undefined ? '输入 token 未返回' : `输入 ${inputTokens} token`],
    ['↓', outputTokens === undefined ? '—' : compactTokens.format(outputTokens).replace(/K$/, 'k'),
      outputTokens === undefined ? '输出 token 未返回' : `输出 ${outputTokens} token`],
    ['R', processingMs === undefined ? '—' : formatProcessingTime(processingMs),
      processingMs === undefined ? 'API 处理耗时未返回' : `API 处理耗时 ${processingMs} ms`],
    ['CH', cacheRate, cachedTokens === undefined ? '缓存命中 token 未返回' : hasCacheRate
      ? `缓存命中率 ${cacheRate}（${cachedTokens} / ${inputTokens} token）`
      : `缓存命中 ${cachedTokens} token，命中率不可用`],
  ];

  return (
    <div className={styles.storyMetrics} role="group" aria-label={cells.map(([, , label]) => label).join('，')}>
      {cells.map(([symbol, value, label]) => <span key={symbol} title={label} aria-hidden="true">{symbol}{value}</span>)}
    </div>
  );
}

function ContextWindowUsage({ tokens, limit }: { tokens?: number; limit: number }) {
  const used = (tokens ?? 0) / limit;
  const overLimit = used > 1;
  const percentage = tokens === undefined ? '—' : overLimit ? '>100%' : `${Math.round(used * 100)}%`;
  const details = tokens === undefined ? undefined :
    `${percentage}（${tokens.toLocaleString('zh-CN')} / ${limit.toLocaleString('zh-CN')} token）`;
  const label = '上下文窗口用量';
  const title = details === undefined ? `${label}暂无数据` : `${label} ${details}`;

  return (
    <span
      className={styles.contextUsage}
      data-over-limit={overLimit}
      style={{ '--context-fill': `${Math.min(used, 1) * 100}%` } as CSSProperties}
      role={tokens === undefined ? 'img' : 'meter'}
      aria-label={tokens === undefined ? title : label}
      aria-valuemax={tokens === undefined ? undefined : limit}
      aria-valuenow={tokens === undefined ? undefined : Math.min(tokens, limit)}
      aria-valuetext={details}
      title={title}
    >
      {percentage}
    </span>
  );
}

type RetryTarget = { index: number; number?: number };

function Conversation({ save, visible }: { save: MainlineSave; visible: boolean }) {
  const { ready, size, llm } = usePreferences();
  const { id, settings } = save;
  const configured = Boolean(llm.baseUrl && llm.model);
  const [draft, setDraft] = useState('');
  const [transcriptEntries, setTranscriptEntries] = useState(save.transcript);
  const [retryTarget, setRetryTarget] = useState<RetryTarget>();
  const [editingRetry, setEditingRetry] = useState(false);
  const retryDialog = useRef<HTMLDialogElement>(null);
  const transcriptState = useRef(save.transcript);
  const revision = useRef(save.revision);
  const [session] = useState(() => new MainlineSession(settings, save.session));
  const [contextUsage, setContextUsage] = useState(save.session.usage);
  const [memory, setMemory] = useState(() => save.session.store.memory ?? createMainlineMemory(settings));
  const [waiting, setWaiting] = useState(false);
  const [activities, setActivities] = useState<Partial<Record<number, TurnActivity>>>({});
  const [error, setError] = useState(() => session.canRetry ? '上一轮尚未结束，可以重试继续。' : '');
  const [saveError, setSaveError] = useState('');
  const request = useRef<AbortController | null>(null);
  const screen = useRef<HTMLElement>(null);
  const { transcript, messages } = useTranscriptScroll();
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const dialog = retryDialog.current;
    if (!retryTarget || !dialog) return;
    if (!dialog.open) dialog.showModal();
    if (!editingRetry) dialog.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [retryTarget, editingRetry]);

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

  async function runMainline(action?: MainlineInput) {
    if (request.current || !ready || !configured) return;
    const hardRetry = typeof action === 'object' && action.type === 'hard-retry';
    if (hardRetry && !session.canHardRetry) return;

    const controller = new AbortController();
    request.current = controller;
    setWaiting(true);
    setError('');
    const revisionIndex = action === undefined ? session.revisionTextIndex :
      typeof action === 'object' && action.type === 'soft-retry' ? action.textIndex : undefined;
    const activityIndex = revisionIndex ?? (action === undefined || hardRetry
      ? transcriptState.current.findLastIndex((entry) => entry.kind === 'player')
      : transcriptState.current.length);
    const updateActivity = (update: (activity: TurnActivity) => TurnActivity) => {
      if (activityIndex < 0) return;
      setActivities((previous) => ({
        ...previous,
        [activityIndex]: update(previous[activityIndex] ?? {
          phase: 'thinking', steps: [], pendingReasoning: '', pendingTools: {}, publications: 0,
        }),
      }));
    };
    updateActivity((activity) => ({
      phase: 'thinking', steps: action === undefined ? activity.steps : [], pendingReasoning: '', pendingTools: {},
      publications: action === undefined ? activity.publications : 0,
    }));

    let phase: TurnActivity['phase'] = 'interrupted';
    try {
      const notice = await session.run(
        action,
        {
          context: llm,
          reply: (messages, report) => requestMainline(llm, messages, settings, controller.signal, report),
          summarize: (summary, entries) => requestMainlineSummary(llm, summary, entries, controller.signal),
          transcript: () => transcriptState.current,
          onActivity: (event) => updateActivity((activity) => updateTurnActivity(activity, event)),
        },
        async (entries, change) => {
          const publications = entries.filter(({ kind }) => kind === 'text').length;
          if (publications) {
            updateActivity((activity) => ({ ...activity, publications: activity.publications + publications }));
          }
          if (change?.type === 'truncate') {
            const retained = transcriptState.current.slice(0, change.index);
            transcriptState.current = [...retained, ...entries];
            setActivities((previous) => Object.fromEntries(
              Object.entries(previous).filter(([index]) => Number(index) <= change.index),
            ));
          } else if (change?.type === 'replace-text') {
            transcriptState.current = transcriptState.current.with(change.index, entries[0]);
          } else if (entries.length) {
            transcriptState.current = [...transcriptState.current, ...entries];
          }
          if (entries.length || change) setTranscriptEntries(transcriptState.current);
          const sessionState = session.snapshot();
          setContextUsage(sessionState.usage);
          if (sessionState.store.memory) setMemory(sessionState.store.memory);
          try {
            revision.current = await saveMainlineProgress({
              ...save,
              revision: revision.current,
              session: sessionState,
              transcript: transcriptState.current,
            });
            setSaveError('');
          } catch (reason) {
            setSaveError(reason instanceof Error ? reason.message : '无法保存当前进度。');
          }
        },
        controller.signal,
      );
      if (notice) {
        if (!controller.signal.aborted) setError(notice);
      } else {
        phase = 'complete';
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : '主线运行中断，请重试。');
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) {
        updateActivity((activity) => ({ ...activity, phase }));
        setWaiting(false);
      }
    }
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !ready || !configured || request.current || session.needsPlayerProfile) return;

    setDraft('');
    input.current?.focus({ preventScroll: true });
    void runMainline(text);
  }

  function submitSoftRetry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (retryTarget?.number === undefined) return;
    const requirements = new FormData(event.currentTarget).get('requirements');
    retryDialog.current?.close();
    void runMainline({
      type: 'soft-retry', textIndex: retryTarget.index, requirements: typeof requirements === 'string' ? requirements : '',
    });
  }

  const canRequest = ready && configured && !waiting;
  const lastTurnIndex = transcriptEntries.findLastIndex(({ kind }) => kind === 'player');
  const showTurnRetry = session.canHardRetry && lastTurnIndex === transcriptEntries.length - 1;
  const canHardRetryTarget = session.canHardRetry && retryTarget !== undefined &&
    (retryTarget.number === undefined ? showTurnRetry : retryTarget.index > lastTurnIndex);

  function retryButton(target: RetryTarget) {
    const label = target.number === undefined ? '重试本轮' : `重试正文 ${target.number}`;
    return (
      <button
        type="button"
        className={styles.retryButton}
        aria-label={label}
        aria-haspopup="dialog"
        title={label}
        disabled={!canRequest}
        onClick={() => {
          setRetryTarget(target);
          setEditingRetry(false);
        }}
      >
        <span aria-hidden="true">↻</span>
      </button>
    );
  }

  const contextTokens = ready && configured && contextUsage?.baseUrl === llm.baseUrl && contextUsage.model === llm.model
    ? parseContextTokens(contextUsage.tokens)
    : undefined;
  const player = memory.people.find((person) => person.kind === 'player');
  let textNumber = 0;

  return (
    <main ref={screen} className={styles.screen} data-large-text={size === 'large'} hidden={!visible}>
      <div>
        <header className={styles.header}>
          {visible && (
            <>
              <ChatPauseMenu saveId={id} />
              <strong className={styles.country}>{settings.countryName}</strong>
              <RelationshipMap memory={memory} />
            </>
          )}
          <ContextWindowUsage tokens={contextTokens} limit={llm.contextWindow} />
        </header>
        {player && <PlayerStatus player={player} />}
      </div>
      <div
        className={styles.transcript}
        ref={transcript}
        role="log"
        aria-label="玩家输入、模型活动与正文"
        tabIndex={0}
      >
        {transcriptEntries.length === 0 && (
          <div className={styles.prologue}>
            <h1>{settings.countryName} · {settings.userName}</h1>
            <p>写下你的第一句话或行动，开启故事。</p>
          </div>
        )}
        <ol ref={messages} className={styles.messages}>
          {transcriptEntries.map((entry, index) => {
            const { kind, content, metrics } = entry;
            const activity = activities[index];
            const number = kind === 'text' ? ++textNumber : undefined;
            return (
              <Fragment key={index}>
                <li data-kind={kind}>
                  {number !== undefined ? (
                    <>
                      <span className={styles.speaker}>正文 {number}</span>
                      <PublishedStory key={content} content={content} reveal={entry !== save.transcript[index]} />
                      <footer className={styles.storyFooter}>
                        <StoryMetrics metrics={metrics} />
                        {retryButton({ index, number })}
                      </footer>
                    </>
                  ) : (
                    <>
                      <span className={styles.speaker}>{settings.userName}</span>
                      {content}
                    </>
                  )}
                </li>
                {activity && <li data-kind="activity"><ModelActivity activity={activity} /></li>}
              </Fragment>
            );
          })}
        </ol>
      </div>
      <form className={styles.composer} onSubmit={sendMessage}>
        {saveError && <div className={styles.feedback}><span role="alert" data-error="true">{saveError}</span></div>}
        <div className={styles.feedback} hidden={!ready || waiting || (configured && !error && !showTurnRetry)}>
          <span role="status" data-error={Boolean(error)}>
            {error || (!configured && '请先在设置中配置支持工具调用的模型。')}
          </span>
          {!configured && <Link href={chatHref(id, '/chat/settings')}>前往设置</Link>}
          {error && canRequest && session.canRetry && (
            <button type="button" onClick={() => void runMainline()}>继续本轮</button>
          )}
          {canRequest && showTurnRetry && retryButton({ index: lastTurnIndex })}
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
            disabled={!canRequest || session.needsPlayerProfile || !draft.trim()}
            onPointerDown={(event) => {
              if (event.button === 0 && document.activeElement === input.current) event.preventDefault();
            }}
          >
            <span className={`${styles.arrow} ${styles.sendArrow}`} aria-hidden="true" />
          </button>
        </div>
      </form>
      <dialog
        ref={retryDialog}
        className={styles.menu}
        aria-labelledby="retry-title"
      >
        <h2 id="retry-title">
          {retryTarget?.number === undefined ? '重试本轮' : `重试正文 ${retryTarget.number}`}
        </h2>
        {editingRetry ? (
          <form className={styles.menuActions} onSubmit={submitSoftRetry}>
            <label htmlFor="soft-retry-requirements">修改要求（选填）</label>
            <textarea
              autoFocus
              className={styles.retryRequirements}
              id="soft-retry-requirements"
              name="requirements"
              rows={3}
              maxLength={maxMessageLength}
            />
            <button type="submit" disabled={!canRequest || session.needsPlayerProfile}>软重试并发布</button>
            <button
              type="button"
              className="back-control"
              aria-label="返回重试选项"
              onClick={() => setEditingRetry(false)}
            />
          </form>
        ) : (
          <div className={styles.menuActions}>
            {retryTarget?.number !== undefined && (
              <button type="button" disabled={session.needsPlayerProfile} onClick={() => setEditingRetry(true)}>软重试</button>
            )}
            <button
              type="button"
              disabled={!canRequest || !canHardRetryTarget}
              aria-describedby={canHardRetryTarget ? 'hard-retry-description' : undefined}
              onClick={() => {
                retryDialog.current?.close();
                void runMainline({ type: 'hard-retry' });
              }}
            >
              硬重试
            </button>
            <p className={styles.retryHint} id="hard-retry-description">
              {canHardRetryTarget ? '撤回本轮修改，用原输入重新生成。' : '硬重试仅适用于有回滚记录的最近一轮。'}
            </p>
            <button type="button" onClick={() => retryDialog.current?.close()}>取消</button>
          </div>
        )}
      </dialog>
    </main>
  );
}

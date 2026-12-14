import { useEffect, useId, useState } from 'react';
import type { MainlineActivity, MainlineActivityStep } from '../../lib/mainline-session';
import type { MainlineProgress } from '../../lib/mainline-stream';
import type { MainlineToolActivity } from '../../lib/mainline-tools';
import styles from './chat.module.css';

export type TurnActivity = {
  phase: 'thinking' | 'summarizing' | 'complete' | 'interrupted';
  steps: MainlineActivityStep[];
  pendingReasoning: string;
  pendingTools: Record<number, Extract<MainlineProgress, { type: 'tool' }>>;
  publications: number;
};

export function updateTurnActivity(activity: TurnActivity, event: MainlineActivity): TurnActivity {
  if (event.type === 'progress') {
    const next = { ...activity, pendingTools: { ...activity.pendingTools } };
    for (const update of event.updates) {
      if (update.type === 'reasoning') next.pendingReasoning += update.delta;
      else next.pendingTools[update.index] = update;
    }
    return next;
  }
  if (event.type === 'steps') {
    return { ...activity, steps: [...activity.steps, ...event.steps], pendingReasoning: '', pendingTools: {} };
  }
  return { ...activity, phase: event.type };
}

const phaseLabels: Record<TurnActivity['phase'], string> = {
  thinking: '思考中…',
  summarizing: '整理剧情摘要…',
  complete: '本轮已完成',
  interrupted: '本轮未完成',
};

function toolLabel({ name, kind }: MainlineToolActivity) {
  const target = kind === 'variable' ? '变量' : kind === 'draft' ? '草稿' : '';
  if (name === 'scene_participants') return '确认在场人物';
  if (name === 'show_text') return '发布正文';
  if (name === 'search') return '搜索变量';
  if (name === 'memory_search') return '搜索人物记忆';
  if (name === 'memory_read') return '读取人物记忆';
  if (name === 'memory_update') return '更新人物记忆';
  if (target && name === 'read') return `读取${target}`;
  if (target && name === 'delete') return `删除${target}`;
  if (target && name === 'write') return kind === 'draft' ? '编辑草稿' : '修改变量';
  return name ? `调用 ${name}` : '调用工具';
}

function ActivityStatus({ labels }: { labels: string[] }) {
  const [index, setIndex] = useState(0);
  const count = labels.length;
  useEffect(() => {
    if (count < 2) return;
    const timer = window.setInterval(() => setIndex((previous) => (previous + 1) % count), 1600);
    return () => window.clearInterval(timer);
  }, [count]);

  return <span className={styles.activityStatus}>{labels[index % count]}</span>;
}

export function ModelActivity({ activity }: { activity: TurnActivity }) {
  const detailsId = useId();
  const [openedAt, setOpenedAt] = useState<number>();
  const { phase, steps, pendingReasoning, pendingTools, publications } = activity;
  const open = openedAt === publications;
  const active = phase === 'thinking' || phase === 'summarizing';
  const tools = Object.values(pendingTools);
  const toolStatuses = tools.map(({ tool }) => `${toolLabel(tool)}${tool.key ? ` · ${tool.key}` : ''}…`);
  const status = (active ? toolStatuses.at(-1) : undefined) ?? phaseLabels[phase];
  const labels = active && !open && toolStatuses.length ? toolStatuses : [status];

  return (
    <div className={styles.activity}>
      <button
        type="button"
        className={styles.activityToggle}
        aria-label={`模型活动，${status}`}
        aria-expanded={open}
        aria-controls={detailsId}
        data-active={active}
        onClick={() => setOpenedAt(open ? undefined : publications)}
      >
        <span className={styles.activityChevron} aria-hidden="true" />
        <ActivityStatus key={`${phase}-${tools.length}-${open}`} labels={labels} />
      </button>
      <div id={detailsId} hidden={!open}>
        {open && (
          <ol className={styles.activitySteps}>
            {steps.map((step, index) => {
              if (step.type === 'reasoning') {
                return (
                  <li key={index}>
                    <div className={styles.reasoningLabel}>思考</div>
                    <div className={styles.reasoningText}>{step.text}</div>
                  </li>
                );
              }
              const { tool } = step;
              return (
                <li key={index} className={styles.activityStep}>
                  <span>{toolLabel(tool)}{tool.key && ` · ${tool.key}`}</span>
                  <span className={styles.activityOutcome} data-error={Boolean(tool.error)}>
                    {tool.error ? '失败' : '完成'}
                  </span>
                  {tool.error && <span className={styles.activityError}>{tool.error}</span>}
                </li>
              );
            })}
            {pendingReasoning && (
              <li key={steps.length}>
                <div className={styles.reasoningLabel}>思考</div>
                <div className={styles.reasoningText}>{pendingReasoning}</div>
              </li>
            )}
            {tools.map(({ index, tool, received }) => (
              <li key={steps.length + (pendingReasoning ? 1 : 0) + index} className={styles.activityStep}>
                <span>{toolLabel(tool)}{tool.key && ` · ${tool.key}`}</span>
                <span className={styles.activityOutcome}>
                  {active ? (received ? `已接收 ${received} 字符` : '生成参数…') : '已中断'}
                </span>
              </li>
            ))}
            {!steps.length && !pendingReasoning && !tools.length && (
              <li>{active ? '等待模型返回…' : '本轮没有可显示的活动。'}</li>
            )}
          </ol>
        )}
      </div>
    </div>
  );
}

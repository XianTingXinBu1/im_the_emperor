import type { MainlineMemoryState } from '../../lib/mainline-memory';
import styles from './player-status.module.css';

type Player = Extract<MainlineMemoryState['people'][number], { kind: 'player' }>;

export function PlayerStatus({ player }: { player: Player }) {
  const { name, age, lifespan, heightCm, health, status } = player;
  const measurements = [
    { label: '年龄', value: age, unit: '岁' },
    { label: '预计寿命', value: lifespan, unit: '岁' },
    { label: '身高', value: heightCm, unit: '厘米' },
  ];

  return (
    <details className={styles.panel}>
      <summary className={styles.summary}>
        <span className={styles.label}>我的状态</span>
        <span className={styles.health} data-low={health != null && health <= 30}>
          <span>健康度 <strong>{health == null ? '未记录' : `${health}/100`}</strong></span>
          {health != null && <meter aria-label="健康度" min={0} max={100} value={health} />}
        </span>
        <span className={styles.preview}>{status ?? '状态待记录'}</span>
        <span className={styles.chevron} aria-hidden="true" />
      </summary>
      <div className={styles.body}>
        <h2>{name}</h2>
        <dl className={styles.measurements}>
          {measurements.map(({ label, value, unit }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value == null ? '未记录' : <>{value} <span>{unit}</span></>}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.condition}>{status ?? '当前状态待记录。'}</p>
      </div>
    </details>
  );
}

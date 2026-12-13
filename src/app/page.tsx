import Link from 'next/link';
import { Icon } from './ui-icon';
import styles from './home.module.css';

function Landscape() {
  return (
    <div className={styles.scene} aria-hidden="true">
      <div className={styles.panorama}>
        <div className={styles.mist} />
        <svg className={styles.birds} viewBox="0 0 180 88" fill="currentColor">
          {[[6, 44, .75], [54, 20, .52], [80, 55, .42], [116, 12, .32], [142, 37, .45]].map(([x, y, size]) => (
            <path key={x} transform={`translate(${x} ${y}) scale(${size})`} d="M0 0Q12 -1 23 7Q31 -5 48 -6Q32 -1 25 12L21 13Q18 6 0 0" />
          ))}
        </svg>
      </div>
      <div className={styles.sparks}>
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} style={{ left: `${(i * 37) % 100}%`, bottom: `${(i * 17) % 60}%`, animationDelay: `${-i * 1.3}s`, animationDuration: `${9 + i % 7}s` }} />
        ))}
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <main className={styles.screen}>
      <Landscape />
      <div className={styles.frame} aria-hidden="true"><i /><i /><i /><i /></div>
      <div className={styles.content}>
        <h1>皇帝模拟器<span aria-hidden="true" className={styles.seal}>天命</span></h1>
        <p className={styles.subtitle} lang="en">The Emperor</p>
        <nav className={styles.menu} aria-label="主菜单">
          <Link href="/chat" className={styles.start}><Icon name="palace" />开始游戏</Link>
          <Link href="/saves" className={styles.load}><Icon name="scroll" />加载存档</Link>
          <div className={styles.utility}>
            <Link href="/settings"><Icon name="settings" />设置</Link>
            <Link href="/about"><Icon name="info" />关于</Link>
          </div>
        </nav>
      </div>
      <p className={styles.version}>V 0.0.1</p>
    </main>
  );
}

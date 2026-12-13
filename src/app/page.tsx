import Link from 'next/link';

export default function Home() {
  return (
    <main className="title-screen">
      <div className="ink-landscape" aria-hidden="true" />
      <div className="frame" aria-hidden="true" />
      <div className="title-content">
        <h1>皇帝模拟器</h1>
        <p className="subtitle" lang="en">im_the_emperor</p>
        <nav className="title-menu" aria-label="主菜单">
          <Link href="/chat">开始</Link>
          <button type="button" disabled>加载</button>
          <Link href="/settings">设置</Link>
          <button type="button" disabled>关于</button>
        </nav>
      </div>
      <p className="painting-credit">范宽《溪山行旅图》</p>
    </main>
  );
}

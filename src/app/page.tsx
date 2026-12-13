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
          <Link href="/saves">加载</Link>
          <Link href="/settings">设置</Link>
          <Link href="/about">关于</Link>
        </nav>
      </div>
      <p className="home-version">0.0.1</p>
    </main>
  );
}

import { BackLink } from '../back-link';
import styles from './about.module.css';

export const metadata = { title: '关于 · 皇帝模拟器' };

export default function AboutPage() {
  return (
    <main className={styles.screen}>
      <header className="chapter">
        <BackLink href="/" label="返回主页" />
        <h1>关于</h1>
      </header>
      <dl className={styles.profiles}>
        <div>
          <dt>作者</dt>
          <dd>
            <a href="https://github.com/XianTingXinBu1">
              XianTingXinBu1 · GitHub <span aria-hidden="true">↗</span>
            </a>
          </dd>
        </div>
        <div>
          <dt>Discord</dt>
          <dd>
            <a href="https://discord.com/users/1263474215340867594">
              查看个人资料 <span aria-hidden="true">↗</span>
            </a>
          </dd>
        </div>
        <div>
          <dt>首页题字</dt>
          <dd><a href="/ma-shan-zheng-OFL.txt">马善政楷书 · OFL 1.1 <span aria-hidden="true">↗</span></a></dd>
        </div>
        <div>
          <dt>项目仓库</dt>
          <dd>
            <a href="https://github.com/XianTingXinBu1/im_the_emperor">
              im_the_emperor · GitHub <span aria-hidden="true">↗</span>
            </a>
          </dd>
        </div>
        <div>
          <dt>项目许可</dt>
          <dd>
            <a href="https://github.com/XianTingXinBu1/im_the_emperor/blob/main/LICENSE">
              MIT License <span aria-hidden="true">↗</span>
            </a>
          </dd>
        </div>
      </dl>
    </main>
  );
}

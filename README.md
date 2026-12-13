# im_the_emperor

由 LLM 驱动的回合制文本角色扮演项目。

`Next.js 16 / React 19 / TypeScript 5.9 / Node.js / CSS Modules`

## 启动

Node.js ≥ 20.9 · npm

```sh
npm ci
npm run dev
```

打开 [localhost:3000](http://localhost:3000)。在「设置 → LLM 服务配置」中填写 OpenAI 兼容的 API 地址、模型 ID 和所需的 API Key。模型须支持 Chat Completions 工具调用。

「开始」创建存档，设置国名、角色名、叙述人称、操控权限、正文最低字数和 NSFW。「加载」继续已有存档。

## 回合简述

```text
玩家输入 → 浏览器主线循环 → /api/llm → Chat Completions
                  ↑                         │
                  └──────── tool_calls ─────┘
```

- 每个存档独立生成系统提示词。模型通过 `read`、`write`、`delete` 操作草稿和 JSON 变量。 [提示词](src/lib/mainline-settings.ts) · [工具定义](src/lib/mainline-tools.ts)
- `show_text` 将草稿快照追加到阅读区。配置最低字数后，发布前按 Unicode 字母和数字计数，字数不足会通过工具结果返回给模型。 [发布校验](src/lib/mainline-tools.ts#L64)
- `localStorage` 持久化存档和回合进度，刷新后可重试未完成的回合。API Key 保存在当前标签页的 `sessionStorage`。 [存档](src/lib/mainline-saves.ts) · [回合](src/lib/mainline-session.ts)

## 运行配置

模型代理默认连接公开的 HTTPS 地址（443 端口）。本机端点或自定义端口可在 `.env.local` 中通过 `LLM_TRUSTED_BASE_URLS` 指定，多个 API 基础地址用逗号分隔。重启服务后，在界面填入相同地址。 [代理实现](src/lib/llm-server.ts)

`npm run typecheck` · `npm run build` · `npm start`

主页背景图片来源：范宽 [《溪山行旅图》](https://commons.wikimedia.org/wiki/File:Fan_Kuan_-_Travelers_Among_Mountains_and_Streams_-_Google_Art_Project.jpg)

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

聊天中每轮的活动状态默认折叠。模型支持 Chat Completions 流式响应时，思考文本和工具调用进度会随响应逐步更新。并行生成多个工具调用时，折叠行轮换显示正在进行的操作。展开可查看思考文本、生成中的工具和执行结果。每次发布正文时自动收起，已通过发布校验的正文会逐步显示。活动可再次展开，详情保留在当前聊天页面。模型服务仅支持一次性响应时，会在响应到达后显示结果。

阅读区仅在视角处于底部时平滑跟随新内容。往上翻看历史会暂停跟随，滚回底部后恢复。

正文底部以 `↑158k ↓30k R3.1M CH99.5%` 的格式显示发布请求的统计。`↑` 和 `↓` 分别是输入和输出 token 数，`R` 是 API 处理耗时（`M` 表示分钟），`CH` 是缓存命中 token 数占输入 token 数的比例。将鼠标悬停在指标上可查看原始数值。统计来自模型服务的 `usage` 和处理耗时响应头，并随正文保存。同一次请求发布多段正文时共用该请求的统计，缺失的指标显示 `—`。

## 重试

- 点击任意正文底部的 `↻`，在弹窗中选择「软重试」。可以填写自己的修改要求或留空。主线收到正文编号、原文、原回合输入和修改指令。成功发布后，修订稿和本次 API 统计会更新到同一编号，保留原回合位置。刷新后可以继续尚未完成的修订。
- 最近一轮有回滚记录时，可在该轮的 `↻` 弹窗中选择「硬重试」。它会回滚该轮对草稿、变量、已发布正文和主线上下文的修改，再用同一条输入重新生成。该轮尚无正文时，图标显示在输入框上方。回合开始时的状态随存档保存，刷新后仍可硬重试。旧存档开始新一轮后即可使用。
- 请求中断时可选「继续本轮」，从已保存的进度接着生成。

## 上下文压缩

聊天页右上角的圆环显示当前模型最近一次主线请求的 token 用量占所配置窗口的百分比。鼠标悬停可查看用量和窗口容量。当前模型暂无用量数据时显示 `—`。

在「设置 → LLM 服务配置 → 上下文窗口」中填写模型支持的 token 数，默认 131,072（128K）。主线优先使用 Chat Completions 返回的 `usage.total_tokens`，也支持仅返回 `usage.prompt_tokens` 的服务。当用量达到窗口的 80%，且存在可压缩的旧回合时，下一次主线请求前会自动生成滚动摘要。服务缺少有效用量时跳过自动压缩。单次请求仍受游戏的消息数和体积上限约束。

游戏用当前模型把较早的玩家输入和已发布正文合并进滚动摘要，保留最近的完整回合。摘要随存档保存，并随之后的主线请求发送给模型。阅读区保留完整记录，草稿和变量照常保存。已有存档在首次压缩时也会纳入更早的阅读记录。压缩会增加模型请求，失败时可用「继续本轮」恢复当前回合。 [上下文压缩](src/lib/mainline-context.ts)

## 运行配置

模型代理默认连接公开的 HTTPS 地址（443 端口）。本机端点或自定义端口可在 `.env.local` 中通过 `LLM_TRUSTED_BASE_URLS` 指定，多个 API 基础地址用逗号分隔。重启服务后，在界面填入相同地址。 [代理实现](src/lib/llm-server.ts)

`npm run typecheck` · `npm run build` · `npm start`

主页背景图片来源：范宽 [《溪山行旅图》](https://commons.wikimedia.org/wiki/File:Fan_Kuan_-_Travelers_Among_Mountains_and_Streams_-_Google_Art_Project.jpg)

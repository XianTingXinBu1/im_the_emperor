# im_the_emperor

一个 AI 角色扮演项目。玩家通过与 AI 角色对话参与剧情。

## Web 原型

```bash
npm ci
npm run dev
```

在浏览器打开 http://localhost:3000 查看《皇帝模拟器》的标题主页。点击「开始」进入聊天，点击「设置」打开全页设置。聊天中也可以从右上角齿轮打开「暂停 → 设置」，再通过「返回聊天」继续当前对话，草稿和消息会保留。退出聊天或刷新会清空当前消息。通过「LLM 服务配置」和「外观」标签切换设置类别。手机端标签在顶部，桌面端在左侧。

- **LLM 服务配置**填写 OpenAI 兼容的 API 基础地址（例如 `https://api.openai.com/v1`）以及服务需要的 API Key。点击「获取模型列表」，从服务返回的列表选一个模型，或直接填写模型 ID。点击「测试连接」会向所选模型发送一条短消息，再点击「保存配置」应用到聊天。服务地址和模型 ID 保存在此浏览器，API Key 保存在当前标签页的会话中。配置后，聊天会把最近最多 24 条消息发送给该服务以获取回复。
- **外观**可将消息字号设为「标准」或「大字」。更改会立即生效，也会保存在此浏览器。

网页服务端默认连接公开的 HTTPS API（443 端口）。使用本地模型或自定端口时，可在项目根目录的 `.env.local` 中为部署显式指定可信 API 基础地址，例如 `LLM_TRUSTED_BASE_URLS=http://127.0.0.1:11434/v1`。多个地址以逗号分隔。重启网页服务后，在设置中填入相同地址。

题图为北宋范宽[《溪山行旅图》](https://commons.wikimedia.org/wiki/File:Fan_Kuan_-_Travelers_Among_Mountains_and_Streams_-_Google_Art_Project.jpg)。

运行 `npm run typecheck` 检查类型，运行 `npm run build` 生成生产构建。

## 目录结构

- `src/app/` — Next.js Web 界面
- `public/` — 本地题图和字体
- `android/` — Android 客户端

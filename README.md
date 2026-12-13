# im_the_emperor

一个 AI 角色扮演项目。玩家通过与 AI 角色对话参与剧情。

## Web 原型

```bash
npm ci
npm run dev
```

在浏览器打开 http://localhost:3000 查看《皇帝模拟器》的标题主页。点击「开始」进入聊天页，可以输入并发送消息。点击右上角齿轮可打开暂停菜单，从中退出到主页、调整消息字号或继续聊天。字号设置保存在此浏览器，退出聊天或刷新会清空当前消息。题图为北宋范宽[《溪山行旅图》](https://commons.wikimedia.org/wiki/File:Fan_Kuan_-_Travelers_Among_Mountains_and_Streams_-_Google_Art_Project.jpg)。

运行 `npm run typecheck` 检查类型，运行 `npm run build` 生成生产构建。

## 目录结构

- `src/app/` — Next.js Web 界面
- `public/` — 本地题图和字体
- `android/` — Android 客户端

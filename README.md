# im_the_emperor

一个 AI 角色扮演项目。玩家通过与 AI 角色对话参与剧情。

## Web 原型

```bash
npm ci
npm run dev
```

在浏览器打开 http://localhost:3000 查看《皇帝模拟器》的标题主页。主菜单的「开始」「加载」「设置」「关于」将在相关功能实现后启用。题图为北宋范宽[《溪山行旅图》](https://commons.wikimedia.org/wiki/File:Fan_Kuan_-_Travelers_Among_Mountains_and_Streams_-_Google_Art_Project.jpg)。

运行 `npm run typecheck` 检查类型，运行 `npm run build` 生成生产构建。

## 目录结构

- `src/app/` — Next.js Web 界面
- `public/` — 本地题图和字体
- `android/` — Android 客户端

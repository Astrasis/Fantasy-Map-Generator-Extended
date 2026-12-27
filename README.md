# Fantasy Map Generator 中文版

基于 [Azgaar's Fantasy Map Generator](https://github.com/Azgaar/Fantasy-Map-Generator) 的中文增强分支，一款免费、开源的幻想世界地图生成与编辑工具，适用于小说创作、跑团（TRPG）与世界观设定。

[![preview](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/9502eae9-92e0-4d0d-9f17-a2ba4a565c01)](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/11a42446-4bd5-4526-9cb1-3ef97c868992)

[![preview](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/e751a9e5-7986-4638-b8a9-362395ef7583)](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/e751a9e5-7986-4638-b8a9-362395ef7583)

[![preview](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/b0d0efde-a0d1-4e80-8818-ea3dd83c2323)](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/b0d0efde-a0d1-4e80-8818-ea3dd83c2323)

## 主要特性

- **完整继承原版生成与编辑能力**：地形高度图、生物群系、河流、国家、省份、城镇、文化、宗教、贸易路线、军事部队、纹章、笔记与多格式导出，完全兼容 `.map` 存档。
- **中文界面与独立文本/词库体系**：
  - 界面语言、地图内容语言与名称词库相互独立，可自由组合切换；
  - 内置多套中文命名词库（江南、古风、边塞、海岛、山岳、湖泊、河流、宗教与纪年等），并支持在应用内编辑、导入和导出自定义词库包；
  - 已保存的 `.map` 存档会随图保存所用词库快照，重开旧存档不会覆盖既有专名或手写名称。
- **外部 AI 客户端协作（MCP）**：
  - 支持通过标准 MCP 协议连接 Claude Desktop、Cursor、Pi 等外部 AI 客户端；
  - 仅在本地回环地址显式开启，默认只读并通过 8 位配对码由你亲自授权，实体笔记需单独勾选后才可见；
  - 支持读取世界概览、政区/文化/宗教/河流/地物/标记/城镇及可设港候选格点；
  - 所有修改（批量命名、人口与城建调整、世界设定、迁城设港、新建/移除城镇与标记等）都先生成预览草稿，点击可定位与查看路线预览，由你在地图页确认应用或一键撤销。

## 快速开始

### 环境要求

- [Node.js](https://nodejs.org/) 24 或更高版本

### 启动网页版

```bash
# 安装依赖（仅使用网页版时可跳过 Electron 二进制下载）
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci

# 本地启动（开发模式）
npm run dev

# 或构建生产静态文件
npm run build
```

### 连接外部 AI 客户端（Map MCP）

#### 方式一：浏览器本地运行

1. 启动本地地图服务并打开带 `?mcp=1` 的地图页：

   ```bash
   npm run build
   npm run mcp:map -- --open
   # 开发调试时可直接运行：npm run mcp:dev -- --open
   ```

2. 生成外部客户端可直接粘贴的 MCP 配置：

   ```bash
   npm run mcp:config
   ```

3. 将输出的 JSON 配置添加到你的 MCP 客户端（如 Claude Desktop、Cursor、Pi 等）。
4. 当客户端发起连接并显示 8 位配对码时，点击地图左侧菜单的 **外部客户端（MCP）**，输入配对码并批准即可。可随时在面板中开关「允许提交修改提案」和「允许读取与修改实体笔记」。

> 生产模式（`npm run mcp:map`）仅使用 Node.js 内置模块运行，无需安装构建工具或开发依赖，将 `dist/`、`mcp/` 与 `src/utils/map-mcp-protocol.ts` 一并拷贝即可在任意 Node 24+ 环境下便携启动。

#### 方式二：桌面端（Electron）

```bash
# 本地启动桌面端
npm run electron

# 构建或打包桌面端安装包（输出到 release/）
npm run electron build
npm run electron dist
```

在桌面端中，通过顶部菜单 **MCP → Enable Local MCP Bridge** 即可随时开启本地桥接（默认关闭），点击 **MCP → Copy MCP Client Config (JSON)** 复制配置粘贴到外部 AI 客户端即可使用。打包后的桌面端会直接复用内置运行时启动 MCP 服务，**无需在系统中额外安装 Node.js**。

## 使用与开发文档

- [外部客户端（MCP）接入指南](docs/development/map-mcp.zh-CN.md)
- [中文文本与自定义词库说明](docs/TEXT-RESOURCES.zh-CN.md)
- [本地开发与构建说明](docs/DEVELOPMENT.zh-CN.md)

## 上游项目与致谢

本项目基于 [Azgaar's Fantasy Map Generator](https://github.com/Azgaar/Fantasy-Map-Generator) 构建：

- 在线原版：[azgaar.github.io/Fantasy-Map-Generator](https://azgaar.github.io/Fantasy-Map-Generator)
- 原版文档：[Project Wiki](https://github.com/Azgaar/Fantasy-Map-Generator/wiki)
- 社区交流：[Discord](https://discordapp.com/invite/X7E84HU) · [Reddit](https://www.reddit.com/r/FantasyMapGenerator)

## 开源许可

本项目遵循原项目的 [MIT License](LICENSE)。

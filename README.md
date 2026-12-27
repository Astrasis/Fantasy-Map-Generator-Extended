# Fantasy Map Generator Extended

基于 [Azgaar's Fantasy Map Generator](https://github.com/Azgaar/Fantasy-Map-Generator) 的功能增强分支，面向小说创作、跑团（TRPG）与世界观设定，提供**多语言文本与自定义词库体系**、**外部 AI 客户端协作（Map MCP）**以及**开箱即用的桌面端增强**，同时保持与原版 `.map` 存档完全互通。

[![preview](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/9502eae9-92e0-4d0d-9f17-a2ba4a565c01)](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/11a42446-4bd5-4526-9cb1-3ef97c868992)

[![preview](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/e751a9e5-7986-4638-b8a9-362395ef7583)](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/e751a9e5-7986-4638-b8a9-362395ef7583)

[![preview](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/b0d0efde-a0d1-4e80-8818-ea3dd83c2323)](https://github.com/Azgaar/Fantasy-Map-Generator/assets/26469650/b0d0efde-a0d1-4e80-8818-ea3dd83c2323)

## 立即使用

- **在线网页版（GitHub Pages）**：[astrasis.github.io/Fantasy-Map-Generator-Extended](https://astrasis.github.io/Fantasy-Map-Generator-Extended/)
- **桌面端安装包（Windows / macOS / Linux）**：[GitHub Releases](https://github.com/Astrasis/Fantasy-Map-Generator-Extended/releases)
  - 桌面端使用独立的应用标识与本地数据目录（`fantasy-map-generator-extended`），可与原版 Azgaar's FMG 同时安装、互不干扰；
  - 支持与原版互通 `.map` 存档，如需迁移地图请通过常规保存/载入 `.map` 文件操作。

## 主要特性

- **完整继承原版生成与编辑能力**：地形高度图、生物群系、河流、国家、省份、城镇、文化、宗教、贸易路线、军事部队、纹章、笔记与多格式导出，完全兼容 `.map` 存档。
- **独立的多语言文本与自定义词库体系**：
  - 界面语言、地图内容语言与名称词库相互独立，可自由组合切换；
  - 内置多套中文命名词库（古典中文、江南水乡、北地边塞、山地林野等），并支持在应用内编辑、预览、导入和导出自定义词库包；
  - 已保存的 `.map` 存档随图携带所用词库快照，重开旧存档不会覆盖既有专名或手写名称。
- **外部 AI 客户端协作（Map MCP）**：
  - 通过标准 MCP 协议连接 Claude Desktop、Cursor、Pi 等外部 AI 客户端；
  - 仅在本地回环地址显式开启，默认只读并通过 8 位配对码由你亲自授权，实体笔记需单独勾选后才可见；
  - 支持读取世界概览、国家/省份/文化/宗教/河流/地物/标记/城镇、世界设定及可设港候选格点；
  - 所有修改（多实体命名与风格词库改名、人口与城建调整、世界设定、迁城设港、新建/移除城镇与标记等）都先生成预览草稿，点击即可定位并查看空间路线预览，由你在地图页确认应用或一键撤销。

## 连接外部 AI 客户端（Map MCP）

### 方式一：桌面端（推荐，无需系统安装 Node.js）

1. 从 [GitHub Releases](https://github.com/Astrasis/Fantasy-Map-Generator-Extended/releases) 下载安装并打开桌面端。
2. 在顶部菜单栏勾选 **MCP → Enable Local MCP Bridge** 开启本地桥接（默认关闭，无需重载当前地图）。
3. 点击 **MCP → Copy MCP Client Config (JSON)** 复制配置，粘贴到你的 MCP 客户端（如 Claude Desktop、Cursor、Pi 等）。
4. 当客户端发起连接并显示 8 位配对码时，在地图菜单点击 **外部客户端（MCP）** 输入配对码并批准即可。

打包后的桌面端会复用内置运行时启动 MCP 服务，无需在系统中额外安装 Node.js。

### 方式二：浏览器本地运行（需 Node.js 24+）

```bash
# 安装依赖（仅使用网页版时可跳过 Electron 二进制下载）
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci

# 构建并启动生产本地服务（加 --open 自动打开带 ?mcp=1 的地图页）
npm run build
npm run mcp:map -- --open

# 生成可直接粘贴的客户端配置 JSON
npm run mcp:config
```

> 生产模式（`npm run mcp:map`）仅使用 Node.js 内置模块运行，无需安装构建工具或开发依赖，将 `dist/`、`mcp/` 与 `src/utils/map-mcp-protocol.ts` 一并拷贝即可在任意 [Node.js](https://nodejs.org/) 24+ 环境下便携启动。日常开发调试可直接运行 `npm run mcp:dev -- --open`。

## 本地开发与构建

需要 [Node.js](https://nodejs.org/) 24 或更高版本：

```bash
# 安装依赖（网页开发可加 ELECTRON_SKIP_BINARY_DOWNLOAD=1）
npm ci

# 启动网页开发服务器
npm run dev

# 构建网页生产包（输出到 dist/）
npm run build

# 启动 / 构建 / 打包桌面端（输出到 dist-electron/ 与 release/）
npm run electron
npm run electron build
npm run electron dist
```

## 文档索引

- [外部客户端（MCP）接入指南](docs/development/map-mcp.zh-CN.md)
- [多语言文本与自定义词库说明](docs/TEXT-RESOURCES.zh-CN.md)
- [本地开发与构建说明](docs/DEVELOPMENT.zh-CN.md)

## 上游项目与致谢

本项目基于 [Azgaar's Fantasy Map Generator](https://github.com/Azgaar/Fantasy-Map-Generator) 构建，感谢原作者 Azgaar 与社区贡献者：

- 在线原版：[azgaar.github.io/Fantasy-Map-Generator](https://azgaar.github.io/Fantasy-Map-Generator)
- 原版文档：[Project Wiki](https://github.com/Azgaar/Fantasy-Map-Generator/wiki)
- 社区交流：[Discord](https://discordapp.com/invite/X7E84HU) · [Reddit](https://www.reddit.com/r/FantasyMapGenerator)

## 开源许可

本项目遵循原项目的 [MIT License](LICENSE)。

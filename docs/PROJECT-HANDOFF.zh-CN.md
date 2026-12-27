# Fantasy Map Generator Extended：项目交接说明

更新日期：2026-12-28。当前仓库为 `Astrasis/Fantasy-Map-Generator-Extended`（本地工作区 `C:/Users/stard/Documents/Code/Fantasy-Map-Generator-Chinese`，开发分支 `dev`，稳定发布分支 `master`），基于上游 `1.156.0`（本分支发布版本 `1.156.0-ext.1`，`.map` 存档保持纯 `1.156.0` 互通），包含多语言文本与中文词库系统，以及已完成 **M0–M3（含 M3-A 多实体与世界观、M3-B 空间候选与编辑）** 与桌面端内置桥接的统一 4 工具 Map MCP。

## 1. 当前工作区能力概览

| 模块 | 当前状态与设计边界 |
| --- | --- |
| 中文文本与命名 | 界面语言、地图内容语言、新名称语言相互独立；内置古典中文、江南水乡、北地边塞、山地林野四套风格共 76 个词库（见 [TEXT-RESOURCES.zh-CN.md](TEXT-RESOURCES.zh-CN.md)）。修复了城镇编辑器与概览“随机改名”误标为 `manual` 的问题。 |
| 统一 4 工具 MCP | 统一协议见 [map-mcp-protocol.ts](../src/utils/map-mcp-protocol.ts) 与 [stdio.mts](../mcp/stdio.mts)：仅保留 `map_context`、`map_query`、`map_propose`、`map_proposal_status` 四个可组合工具。 |
| 结构化读图与空间查询 | 已配对客户端可通过 `map_context` 与 `map_query` 读取世界概览、国家、省份、文化、宗教、河流、地物、标记、纪年简介、按需授权的实体笔记、过滤分页城镇（支持 `freezeSelection`），以及复用 `Burgs.getPortWater` 与政区约束的 `cells` 港口/陆地候选格点查询。 |
| 原子组合提案（M3-A + M3-B） | [proposals.ts](../src/controllers/map-mcp/proposals.ts) 统一承载 15 类可组合操作：城镇人口/改名/词库改名/属性更新、多实体直拟名与词库批量改名、世界纪年与简介（`set_lore`）、按需笔记（`set_note`）、以及迁城设港/建城/拆城/标记增移删，可在同一份提案中原子预览、应用、撤销与重做，并完整返回 `changes`（含 `location`）与 `skipped`。 |
| 旧图友好与低摩擦交互 | 重载 `.map` 后的 `unknown` 名称默认可参与批量改名；面板内即时切换提案与笔记权限无需重连；明文配对码；15 分钟会话保活；断连后本地草稿仍可应用/撤销；点击实体或空间变更行自动定位并在 `#debug` 绘制迁城/落点预览；支持单条移除、一键清理已结束提案及满额自动淘汰已结束草稿。 |
| 零门槛接入与便携/桌面端 | `npm run mcp:map` 生产模式仅依赖 Node.js 24+ 内置模块（零 `vite`/`node_modules` 依赖，支持 `--open` 自动开页与 `npm run mcp:config` 打印配置）；`npm run mcp:dev` 保留 Vite 开发热更新直连；Electron 桌面端内置可选本地 MCP 桥接（[electron/mcp.ts](../electron/mcp.ts)，默认关闭，菜单即时开关并可一键复制基于 `ELECTRON_RUN_AS_NODE=1` + 解包单文件 `dist-electron/mcp-stdio.js` 的免 Node 配置）。 |

## 2. 核心目录指引

- 规则与架构：[AGENTS.md](../AGENTS.md)、[CONTEXT.md](../CONTEXT.md)、[architecture.md](architecture/architecture.md)、[data-model.md](architecture/data-model.md)
- MCP 接入与契约：[map-mcp.zh-CN.md](development/map-mcp.zh-CN.md)、[MAP-EDITING-MCP.zh-CN.md](prd/MAP-EDITING-MCP.zh-CN.md)
- Node 与桌面端侧服务：[mcp/stdio.mts](../mcp/stdio.mts)、[mcp/bridge.mts](../mcp/bridge.mts)、[mcp/host.mts](../mcp/host.mts)、[mcp/descriptor.mts](../mcp/descriptor.mts)、[electron/mcp.ts](../electron/mcp.ts)
- 浏览器侧控制器与面板：[connection.ts](../src/controllers/map-mcp/connection.ts)、[snapshot.ts](../src/controllers/map-mcp/snapshot.ts)、[queries.ts](../src/controllers/map-mcp/queries.ts)、[proposals.ts](../src/controllers/map-mcp/proposals.ts)、[selection.ts](../src/controllers/map-mcp/selection.ts)、[panel.ts](../src/controllers/map-mcp/panel.ts)、[proposals-panel.ts](../src/controllers/map-mcp/proposals-panel.ts)、[selection-panel.ts](../src/controllers/map-mcp/selection-panel.ts)

## 3. 下一步可选方向

1. **推送 `dev` 验证 GitHub Actions 全绿**：确认 `Unit Tests`、`Map MCP Browser`、`Map Text Browsers` 三条工作流全部通过。
2. **合入 `master` 并发布 `v1.156.0-ext.1`**：在 GitHub 仓库 Settings 开启 Pages（Source: GitHub Actions），合入 `master` 自动部署网页版并构建全平台桌面端 Draft Release（发布时保持正式 Release 不勾 pre-release，以同时兼容网页下载检测与桌面 `ext` 通道自动更新）。
3. **上游同步与端到端联调**：评估同步上游 `upstream/master`（含 `v1.157.0` 变更），并使用真实外部 MCP 客户端（Claude Desktop / Cursor / Pi）联调多实体与空间编辑流程。

**操作约定：** 不读取或打印连接凭证文件内容；未经明确许可不自动运行 Playwright、不自行执行 `git commit` / `git push` 或终止现有后台地图服务。

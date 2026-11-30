# 中文幻想地图生成器：项目交接说明

更新日期：2026-11-30。当前工作区为 `C:/Users/stard/Documents/Code/Fantasy-Map-Generator-Chinese`（分支 `dev`），包含中文文本与词库系统，以及已完成**去过度防御化统一重构**的 Map MCP（统一 4 工具架构）。

## 1. 当前工作区能力概览

| 模块 | 当前状态与设计边界 |
| --- | --- |
| 中文文本与命名 | 界面语言、地图内容语言、新名称语言相互独立；内置古典中文、江南水乡、北地边塞、山地林野四套风格共 76 个词库（见 [TEXT-RESOURCES.zh-CN.md](TEXT-RESOURCES.zh-CN.md)）。修复了城镇编辑器与概览“随机改名”误标为 `manual` 的问题。 |
| 统一 4 工具 MCP | 统一协议见 [map-mcp-protocol.ts](../src/utils/map-mcp-protocol.ts) 与 [stdio.mts](../mcp/stdio.mts)：仅保留 `map_context`、`map_query`、`map_propose`、`map_proposal_status` 四个可组合工具。 |
| 结构化读图 | 已配对客户端可通过 `map_context` 与 `map_query` 读取世界概览、国家/省份/文化/词库列表，以及按选区、ID、名称、国家、文化、港口/首都过滤的城镇详情（含坐标、类型、锁定与名称来源），并支持 `freezeSelection` 冻结选区句柄。 |
| 原子组合提案 | [proposals.ts](../src/controllers/map-mcp/proposals.ts) 统一承载 `set_burg_population`、`rename_burg`（支持 Agent 结合语境直接起名）与 `rename_burgs_by_style`（支持中文词库、自定义包及 `legacy` 词库），可在同一份提案中混合提交、原子应用与撤销。向已配对 Agent 完整返回 `changes` 前后对比与 `skipped` 原因。 |
| 旧图友好与低摩擦交互 | 重载 `.map` 后的 `unknown` 名称默认可参与批量改名（不再锁死在 0 变更；需要时可传 `onlyGenerated: true`）；支持面板内即时切换“允许提交修改提案”而无需重连；明文配对码；15 分钟会话保活；客户端断开后本地 `pending` 草稿仍可点击应用；支持点击城镇自动缩放高亮定位（`revealEntity`）。 |
| 开发与生产启动 | 支持 `npm run mcp:dev`（Vite 开发热更新直连，免构建）与 `npm run mcp:map`（生产预览服），兼容 `127.0.0.1` 与 `localhost`，并自动清理已退出旧进程残留的孤儿 `connection.json`（不触碰存活服务）。 |

## 2. 核心目录指引

- 规则与架构：[AGENTS.md](../AGENTS.md)、[CONTEXT.md](../CONTEXT.md)、[architecture.md](architecture/architecture.md)、[data-model.md](architecture/data-model.md)
- MCP 接入与契约：[map-mcp.zh-CN.md](development/map-mcp.zh-CN.md)、[MAP-EDITING-MCP.zh-CN.md](prd/MAP-EDITING-MCP.zh-CN.md)
- Node 侧服务：[mcp/stdio.mts](../mcp/stdio.mts)、[mcp/bridge.mts](../mcp/bridge.mts)、[mcp/host.mts](../mcp/host.mts)
- 浏览器侧控制器与面板：[connection.ts](../src/controllers/map-mcp/connection.ts)、[snapshot.ts](../src/controllers/map-mcp/snapshot.ts)、[proposals.ts](../src/controllers/map-mcp/proposals.ts)、[selection.ts](../src/controllers/map-mcp/selection.ts)、[panel.ts](../src/controllers/map-mcp/panel.ts)、[proposals-panel.ts](../src/controllers/map-mcp/proposals-panel.ts)、[selection-panel.ts](../src/controllers/map-mcp/selection-panel.ts)

## 3. 下一步可选方向

1. **按需推送远程或开分支**：当前统一架构已整理为本地提交，推送 `origin/dev` 或发布另行决定。
2. **启动 M3 空间编辑**：直接在现有统一架构上扩展——在 `map_query` 中增加只读港口候选格点查询（复用 `Burgs.getPortWater` 等条件），并在 `map_propose` 的 `operations` 中增加迁城设港操作，天然共享同一套提案卡片、确认与撤销机制。
3. **打包可选便携版**：面向无系统 Node 环境机器补充便携启动入口。

**操作约定：** 不读取或打印连接凭证文件内容；未经明确许可不自动运行 Playwright、不自行执行 `git commit` / `git push` 或终止现有后台地图服务。

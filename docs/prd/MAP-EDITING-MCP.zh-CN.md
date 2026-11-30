# 用 MCP 让外部 Agent 参与当前地图创作

状态：M0–M2 已收敛为**统一的 4 工具可组合架构**（`map_context`、`map_query`、`map_propose`、`map_proposal_status`），修复了此前过度防御导致的“盲人摸象式单城查询”“禁止 Agent 直接拟名”“对已配对客户端隐藏预览”“重开 `.map` 存档无法批量改名”及“按动作无限拆分工具与权限”等问题。接入说明见 [map-mcp.zh-CN.md](../development/map-mcp.zh-CN.md)。

## 1. 核心设计原则与合理边界

1. **浏览器持有唯一正式地图**：MCP 桥与适配器不维护第二份 `.map` 副本，选区、草稿、确认与撤销均在浏览器实时地图上完成。
2. **修改走草稿预演与网页端确认**：复用 [world.ts](../../src/controllers/assistant/world.ts) 与 [proposals.ts](../../src/controllers/assistant/proposals.ts) 在草稿世界预演操作批次，应用前不修改实时地图；用户可在面板一键应用、放弃、撤销或重做，应用不等于自动覆写磁盘文件。
3. **本机回环同源安全 + 不暴露任意脚本执行**：仅在 `127.0.0.1` / `localhost` 回环同源下启用，不把内置助手的任意页面 JS 执行（`read_map`）暴露给外部进程，同时提供充足的结构化只读查询让 Agent 真正理解地图。

## 2. 统一的对外工具契约

| 工具 | 输入与结果 | 副作用 |
| --- | --- | --- |
| `map_context` | 返回 `sessionId`、世界名、种子、编辑状态、实体计数、获准能力（`read` / `propose`）、当前打开城镇、多选城镇及全部可用词库摘要；未配对时返回配对码 | 只读 |
| `map_query` | 支持 `overview`（国家、省份、文化、词库）、`selection`（当前选区）与 `burgs`（按 ID、冻结选区、名称关键字、所属国家/文化、港口/首都过滤分页），可选 `freezeSelection` 生成稳定选区句柄 | 只读（不暴露笔记富文本） |
| `map_propose` | 提交 `sessionId`、`requestId`、`summary` 及 `operations[]`（支持 `set_burg_population`、`rename_burg`、`rename_burgs_by_style` 自由组合）；返回 `proposalId`、逐项前后对比 `changes` 与 `skipped` 原因 | 仅生成本地草稿 |
| `map_proposal_status` | 查询会话内指定 `proposalId` 的状态（`pending / applied / discarded / stale / undone / unchanged`）与差异 | 只读 |

## 3. 体验与保护规则

- **兼顾大模型创作与本地词库**：Agent 既能根据国家、文化、河海地理直接用 `rename_burg` 拟定贴切地名，也能用 `rename_burgs_by_style` 调用四套内置中文地域词库、自定义资源包及原版 `legacy` Namesbase 词库，还可与人口修改组合进同一张原子提案卡。
- **重开存档顺畅可用**：锁定城镇始终跳过；本会话手工改名默认跳过（可通过 `allowManual: true` 显式纳入）；重开 `.map` 后的既有城镇（`unknown`）默认允许生成改名预览（亦可通过 `onlyGenerated: true` 仅改本会话自动生成项）。词库部分耗尽时保留已生成项并将其余项标为 `exhausted`，不整批丢弃。
- **低摩擦会话与地图定位**：明文输入配对码；支持已连接状态下即时开关提案权限；15 分钟空闲窗口抵御后台标签页节流；外部客户端断开后本地待审草稿依然可点击应用；点击面板中的城镇可直接缩放定位并高亮显示。
- **后续演进（M3 空间编辑）**：无需再拆分新权限或新提案面板，直接在 `map_query` 增加港口候选格点查询，并在 `map_propose` 的 `operations` 中新增迁城设港复合操作即可原子确认与撤销。

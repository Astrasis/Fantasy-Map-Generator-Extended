# 用 MCP 让外部 Agent 参与当前地图创作

状态：已完成 **M0–M3 统一 4 工具可组合架构**（`map_context`、`map_query`、`map_propose`、`map_proposal_status`），覆盖多实体只读查询、全词库多实体命名、世界观与按需笔记编辑、空间港口候选查询及迁城设港/建城/标记原子提案。接入说明见 [map-mcp.zh-CN.md](../development/map-mcp.zh-CN.md)。

## 1. 核心设计原则与合理边界

1. **浏览器持有唯一正式地图**：MCP 桥与适配器不维护第二份 `.map` 副本，选区、草稿、确认与撤销均在浏览器实时地图上完成。
2. **修改走草稿预演与网页端确认**：复用 [world.ts](../../src/controllers/assistant/world.ts) 与 [proposals.ts](../../src/controllers/assistant/proposals.ts) 在草稿世界预演操作批次，应用前不修改实时地图；用户可在面板一键应用、放弃、撤销或重做，应用不等于自动覆写磁盘文件。
3. **本机回环同源安全 + 不暴露任意脚本执行**：仅在 `127.0.0.1` / `localhost` 回环同源下启用，不把内置助手的任意页面 JS 执行（`read_map`）暴露给外部进程，同时提供充足的结构化只读查询让 Agent 真正理解地图。

## 2. 统一的对外工具契约

| 工具 | 输入与结果 | 副作用 |
| --- | --- | --- |
| `map_context` | 返回 `sessionId`、世界名、种子、画布尺寸、编辑状态、实体计数、获准能力（`read` / `propose` / `notes`）、当前打开城镇、多选城镇及全部可用词库摘要（含适用实体列表）；未配对时返回配对码 | 只读 |
| `map_query` | 支持 `overview`、`selection`、`burgs`（支持 `freezeSelection`）、`states`、`provinces`、`cultures`、`religions`、`rivers`、`features`、`markers`、`lore`、按需授权的 `notes`，以及空间候选格点查询 `cells`（复用 `Burgs.getPortWater` 与首都/省会迁移约束） | 只读（`notes` 需页面勾选授权） |
| `map_propose` | 在同一份原子草稿中自由组合 15 类操作：城镇人口/改名/词库改名/属性更新、多实体直拟名与词库批量改名（国家/省份/文化/宗教/河流/地物/标记）、世界纪年与简介（`set_lore`）、按需笔记编辑（`set_note`），以及空间编辑（`move_burg`、`set_burg_port`、`add_burg`、`remove_burg`、`place_marker`、`move_marker`、`remove_marker`） | 仅生成本地草稿 |
| `map_proposal_status` | 查询会话内指定 `proposalId` 的状态（`pending / applied / discarded / stale / undone / unchanged`）与差异 | 只读 |

## 3. 体验与保护规则

- **兼顾大模型创作与本地词库**：Agent 既能根据国家、文化、河海地理直接用 `rename_burg` 拟定贴切地名，也能用 `rename_burgs_by_style` 调用四套内置中文地域词库、自定义资源包及原版 `legacy` Namesbase 词库，还可与人口修改组合进同一张原子提案卡。
- **重开存档顺畅可用**：锁定城镇始终跳过；本会话手工改名默认跳过（可通过 `allowManual: true` 显式纳入）；重开 `.map` 后的既有城镇（`unknown`）默认允许生成改名预览（亦可通过 `onlyGenerated: true` 仅改本会话自动生成项）。词库部分耗尽时保留已生成项并将其余项标为 `exhausted`，不整批丢弃。
- **低摩擦会话、空间预览与面板清理**：明文输入配对码；支持已连接状态下即时开关提案权限与实体笔记权限；15 分钟空闲窗口抵御后台标签页节流；外部客户端断开后本地待审草稿依然可点击应用；点击提案卡片中的实体或空间变更行可自动定位并绘制临时起止点/迁城预览线；支持单条移除或一键清理已结束提案（超限时自动淘汰最早的已结束草稿）。

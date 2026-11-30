# 从外部 Agent 查询地图与提交修改提案（MCP）

本地地图默认只读。已配对的外部客户端可读取结构化地图概览、国家/省份/文化/词库列表，以及按选区或条件筛选的城镇属性。开启**允许提交修改提案**后，Agent 可提交单步或混合批次提案（自定义拟名、按词库风格批量改名、调整城镇人口）；所有修改都先在浏览器生成差异预览草稿，仅当用户在地图页点击**应用**时才会写入实时地图。

## 启动地图

### 方式一：开发热更新模式（无需提前构建，推荐日常创作与联调）

```sh
npm run mcp:dev
```

默认监听 `http://127.0.0.1:5173/Fantasy-Map-Generator/?mcp=1`（同样支持同一端口下的 `localhost`）。若端口占用，可通过环境变量 `FMG_PORT` 指定其他端口。

### 方式二：生产预览模式

```sh
npm ci
npm run build
npm run mcp:map
```

默认监听 `http://127.0.0.1:18080/Fantasy-Map-Generator/?mcp=1`。若上次启动异常退出留下了孤儿 `connection.json`，启动器会自动探测端口失活并清理；若旧服务仍在运行，则不会覆盖正在使用的连接文件。

## 配置客户端

选择支持**本机 stdio** 的 MCP 客户端。`command` 填 `node`，参数为仓库内 `mcp/stdio.mts` 的绝对路径（不要用 `npm run` 作为 stdio 命令，避免提示文本混入协议流）。无需将模型 API 密钥填入地图或 MCP 服务。

```json
{
  "mcpServers": {
    "fmg-map": {
      "command": "node",
      "args": ["<path-to-repo>/mcp/stdio.mts"]
    }
  }
}
```

## 统一的 4 个 MCP 工具

| 工具 | 作用 |
| --- | --- |
| `map_context` | 未配对时返回 `NOT_PAIRED` 与 8 位配对码；配对后返回 `sessionId`、世界名称与种子、实体统计、当前打开城镇、多选城镇列表、获准能力（`read` / `propose`）及全部可用城镇词库（含中文地域词库、自定义包与原版 `legacy` 词库）。 |
| `map_query` | 结构化只读查询：`scope: "overview"` 读取国家、省份、文化和词库概览；`scope: "selection"` 读取当前选区；`scope: "burgs"` 支持按 `ids`、`selectionId`、`query`（名称匹配）、`stateId`、`cultureId`、`portOnly`、`capitalOnly` 过滤分页。传入 `freezeSelection: true` 可冻结当前结果为稳定的 `selectionId` 句柄。 |
| `map_propose` | 在同一份原子草稿中提交 1～100 项操作：`set_burg_population`（设置人口）、`rename_burg`（由 Agent 直接结合地理文化拟名）、`rename_burgs_by_style`（按词库批量改名，含 `legacy` 策略词库）。向页面和 Agent 同时返回完整的逐项前后差异（`changes`）及跳过原因（`skipped`）。 |
| `map_proposal_status` | 查询指定 `proposalId` 的最新状态（`pending` / `applied` / `discarded` / `stale` / `undone` / `unchanged`）及差异明细。 |

## 配对、即时切换权限与确认流程

1. 让 Agent 调用 `map_context` 获取 8 位配对码。
2. 在目标地图页展开菜单，点击链形按钮 **外部客户端（MCP）**，粘贴或输入明文配对码（可同时勾选**允许提交修改提案**，也可配对后在面板内**随时切换只读/允许提案**，无需断开重连）。
3. **选区与定位**：可通过城镇编辑器打开单城，或在 MCP 面板点击“加入当前打开的城镇” / “框选城镇”组合选区；在选区列表或提案卡片中点击任意城镇名称，地图会自动缩放定位并高亮该城镇。
4. **改名保护与旧存档支持**：
   - 锁定城镇（`lock`）始终保护跳过；
   - 本会话内手工命名的城镇默认跳过（若用户明确要求改写手写名，Agent 可传 `allowManual: true`）；
   - **重新载入 `.map` 存档或导入旧地图时**（名称来源为 `unknown`），默认**允许参与改名提案**，不再死锁在 0 变更；若仅想修改本次新生成的自动名，可传 `onlyGenerated: true`。
   - 城镇编辑器或概览中的“随机生成名称”按钮会正确标记为 `generated`，不会误判成手写名。
5. **断连不丢草稿**：会话空闲保活窗口为 15 分钟（不受浏览器后台标签页短时节流影响）。即使外部 Agent 断开连接，页面上待审核（`pending`）或已应用的提案仍可继续由用户点击**应用、放弃、撤销或重做**。确认满意后请按常规方式保存 `.map`。

# 从外部 Agent 查询地图与提交修改提案（MCP）

本地地图默认只读。已配对的外部客户端可读取世界概览、国家/省份/文化/宗教/河流/地物/标记/纪年简介与空间候选格点（含可设港海岸与通航河道）。开启**允许提交修改提案**后，Agent 可在同一份原子提案中组合城镇、多实体命名、世界设定与空间编辑（迁城设港、建城、拆城、标记增移删）；开启**允许读取与修改实体笔记**后可按需读写安全 HTML 笔记。所有修改都在浏览器生成差异草稿，仅当用户在地图页点击**应用**时才会写入实时地图。

## 启动地图

### 方式一：开发热更新模式（无需提前构建，推荐日常创作与联调）

```sh
npm run mcp:dev -- --open
```

默认监听 `http://127.0.0.1:5173/Fantasy-Map-Generator/?mcp=1`（加 `--open` 自动打开默认浏览器；同样支持同一端口下的 `localhost`）。若端口占用，可通过环境变量 `FMG_PORT` 指定其他端口。

### 方式二：生产预览 / 便携模式（运行期零外部依赖）

```sh
npm ci
npm run build
npm run mcp:map -- --open
```

默认监听 `http://127.0.0.1:18080/Fantasy-Map-Generator/?mcp=1`（访问根路径 `/` 会自动跳转）。生产模式仅依赖 Node.js 24+ 内置模块（不依赖 `vite` 或 `node_modules`），将构建后的 `dist/`、`mcp/` 与 `src/utils/map-mcp-protocol.ts` 一起拷贝即可在任意 Node 24+ 环境直接执行 `node mcp/host.mts --open`。若上次启动异常退出留下了孤儿 `connection.json`，启动器会自动探测端口失活并清理；若旧服务仍在运行，则不会覆盖正在使用的连接文件。

### 方式三：桌面端内置（Electron，打包后无需系统安装 Node.js）

启动桌面端（`npm run electron` 或打包后的安装包）后，在顶部菜单栏勾选 **MCP → Enable Local MCP Bridge** 即可在当前已打开的地图上即时开启本地回环桥接（默认关闭，无需重载地图、保留本地存档与自定义词库；也可使用 `--mcp` 启动参数自动开启）。点击 **MCP → Copy MCP Client Config (JSON)** 即可复制客户端配置——打包后的桌面端会通过 `ELECTRON_RUN_AS_NODE=1` 直接运行解包的 `dist-electron/mcp-stdio.js`，无需额外安装 Node.js。

## 配置客户端

选择支持**本机 stdio** 的 MCP 客户端。在命令行运行 `npm run mcp:config`（或在桌面端点击 **MCP → Copy MCP Client Config (JSON)**）可直接输出带真实绝对路径的 JSON 配置；不要用 `npm run` 作为 stdio 启动命令，避免提示文本混入协议流。无需将模型 API 密钥填入地图或 MCP 服务。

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
| `map_context` | 未配对时返回 `NOT_PAIRED` 与 8 位配对码；配对后返回 `sessionId`、世界名称、种子、画布尺寸、实体统计、当前打开城镇、多选城镇、获准能力（`read` / `propose` / `notes`）及全部可用词库（含适用实体列表，覆盖中文地域词库、自定义包与 `legacy`）。 |
| `map_query` | 结构化只读查询：支持 `overview`、`selection`、`burgs`（支持 `freezeSelection`）、`states`、`provinces`、`cultures`、`religions`、`rivers`、`features`、`markers`、`lore`、按需授权的 `notes`，以及空间候选格点 `cells`（支持 `nearBurgId`/`x,y,radius`、`portOnly`、`freeOfBurg`、`movableOnly`、`landOnly`、`riverOnly`，直接复用 `Burgs.getPortWater` 与首都/省会限制）。 |
| `map_propose` | 在同一份原子草稿中组合 1～100 项操作：`set_burg_population`、`rename_burg`、`rename_burgs_by_style`、`rename_entity`、`rename_entities_by_style`、`update_burg`、`set_lore`、`set_note`（需笔记授权）、`move_burg`、`set_burg_port`、`add_burg`、`remove_burg`、`place_marker`、`move_marker`、`remove_marker`。向页面和 Agent 同时返回完整前后差异 `changes`（空间操作附 `location`）及跳过原因 `skipped`。 |
| `map_proposal_status` | 查询指定 `proposalId` 的最新状态（`pending` / `applied` / `discarded` / `stale` / `undone` / `unchanged`）及差异明细。 |

## 配对、即时切换权限与确认流程

1. 让 Agent 调用 `map_context` 获取 8 位配对码。
2. 在目标地图页展开菜单，点击链形按钮 **外部客户端（MCP）**，输入明文配对码；可按需勾选**允许提交修改提案**与**允许读取与修改实体笔记**，配对后也可在面板内随时即时切换，无需断开重连。
3. **选区、定位与空间预览**：可通过城镇编辑器打开单城，或在 MCP 面板点击“加入当前打开的城镇” / “框选城镇”组合选区；在选区或提案卡片中点击任意实体或空间变更行，地图会自动缩放定位，并对迁城/新建位置绘制临时起止点预览。
4. **改名保护与旧存档支持**：
   - 锁定实体（`lock`）始终保护跳过；
   - 本会话内手工命名的城镇默认跳过（若用户明确要求改写手写名，Agent 可传 `allowManual: true`）；
   - **重新载入 `.map` 存档或导入旧地图时**（名称来源为 `unknown`），默认**允许参与改名提案**，不再死锁在 0 变更；若仅想修改本次新生成的自动名，可传 `onlyGenerated: true`。
   - 城镇编辑器或概览中的“随机生成名称”按钮会正确标记为 `generated`，不会误判成手写名。
5. **断连不丢草稿与面板清理**：会话空闲保活窗口为 15 分钟（不受浏览器后台标签页短时节流影响）。即使外部 Agent 断开连接，页面上待审核（`pending`）或已应用的提案仍可继续由用户点击**应用、放弃、撤销或重做**；已失效/已放弃/无变更的卡片支持单条删除或一键**清理已结束**。确认满意后请按常规方式保存 `.map`。

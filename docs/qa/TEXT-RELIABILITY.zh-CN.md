# 地图文本资源可靠性修复验证

日期：2026-11-02。修复基于 `2c778ce8`，对应审查问题 F01–F07 与 R01；应用版本仍为 1.156.0，资源包和本机库格式版本仍为 1。没有新增生产依赖；`fake-indexeddb` 6.2.7 仅用于开发测试。

## 修复结果

| 审查项 | 修改后的行为 | 主要实现 |
| --- | --- | --- |
| F01：不同窗口覆盖本机库 | 在同一 IndexedDB 读写事务中读取最新记录并增量修改；不同包可以合并，同包及默认设置的陈旧更新明确失败。刷新不会自动应用地图或丢弃草稿。 | `src/services/local-db.ts`、`src/services/text-resource-library.ts` |
| R01：存储挂起阻塞恢复与队列 | 整次恢复及每次队列操作限时 4 秒，取消会中止事务或放弃连接等待；迟到连接关闭，旧会话结果不更新新会话，后续请求可以重试。 | 同上 |
| F02：直接导出/复制丢失最新输入 | 操作先收集并校验当前表单，再读取实时草稿；资源包及词库复制使用同样流程。重复语义 ID 不允许通过“添加条目”覆盖。 | `src/controllers/society/text-resources-editor.ts` |
| F03：河流重新命名缺少身份 | 文化命名按钮传入河流 ID；严格规则失败时保留已有河名，单体规则与计数正确生效。 | `src/controllers/physical/rivers/river-editor.ts` |
| F04：手工名称未参与去重 | 每次命名读取当前活实体名称；改名、删除和恢复立即反映到去重集合，同步批次未落地候选临时占位，未用候选不会形成永久历史。 | `src/model/text-resources/name-reservations.ts`、`resources.ts`、`src/services/io/load.ts` |
| F05：偏斜权重造成假耗尽 | 完整样本先过滤再加权；组合策略保留 80 次上限，混合策略会尝试剩余合法样本；诊断区分 `exhausted` 与 `attempt-limit`。 | `src/model/text-resources/name-engine.ts` |
| F06：合法导出包无法再次导入 | JSON 交换按两空格标准输出及 UTF-8 字节统一预算；导入同时检查原始文件与标准输出。包设置显示体积，90% 时提示拆包，5,000,000 字节为硬上限。已有大包仍能随 `.map` 保存和恢复。 | `src/model/text-resources/schema.ts`、资源编辑器 |
| F07：开发分支及三浏览器 CI 缺口 | `dev` 推送/PR 接入单元、脚本和场景测试；相关路径另跑 Chromium、Firefox、WebKit 文本专项，保留失败截图、trace 与报告 14 天。 | `.github/workflows/unit-tests.yml`、`.github/workflows/text-resources.yml`、`playwright.text.config.ts` |

## 本轮证据

- `src/services/local-db.test.ts`：用 fake-indexeddb 测试真实事务。包含 20 次并发增量更新、双独立连接/资源库并发安装、默认设置及同包删除冲突、回滚、写后取消、读回不一致、未完成连接的放弃与重试、迟到连接关闭。
- `src/services/text-resource-library.test.ts`：注入共享原子存储，检查独立包合并、同包更新/删除冲突、默认设置冲突、状态失效、超时与旧会话结果。安装无关包不会隐式接受其他包或默认设置的新版本。
- `src/controllers/society/text-resources-editor.test.ts`：jsdom 调用真实控制器；最新表单导出、关闭重开后的复制、词库复制、非法输入阻止导出、重复 ID 拒绝，均检查草稿与当前地图分离。
- `src/controllers/physical/rivers/river-editor.test.ts`：打开真实控制器并点击文化命名按钮，检查传入 `(0, 7)`、严格缺失词库时手写名称不变，以及 `river:7` 计数。
- `src/model/text-resources/naming-reliability.test.ts`：调用真实城镇/河流模型，覆盖手改保护、旧名释放、重复名称仍被占用、删除、数据恢复、候选释放、匿名候选、100000:1 权重和 80 次尝试上限。
- `src/model/text-resources/schema.test.ts`：Unicode 与 JSON 转义往返；标准输出恰好 5,000,000 字节通过，多 1 字节拒绝；原始紧凑文件虽小于上限、标准输出超限时也拒绝；嵌图配置仍接受完整资源。
- `src/model/text-resources/map-text.scenarios.test.ts`：保留原有 51 项文本场景，新增 30,000 个生成点的群岛地图（实际格数大于 25,000），检查城镇、文化、宗教、河流无重名及零命名失败；新增 20 次连续手改、自动命名和模型快照恢复，检查手写名称与独立命名计数。

连续恢复场景使用真实 `Options.applyLoaded` 解析配置及实体 JSON 快照；它不是完整 `.map` 文件的浏览器下载/上传测试。初次执行因 Node 夹具缺少 `window.location` 失败，补齐测试环境后重新验证通过，没有因此改动生产设置逻辑。

最终计数与构建结果见 [覆盖与验证记录](../TEXT-COVERAGE.zh-CN.md)。

## 边界与维护

本轮没有自动运行 Playwright，遵循根目录 `CONTEXT.md`。本机没有验证真实多标签页通知、操作系统杀进程后的 IndexedDB 恢复，也未执行 Electron 打包；fake-indexeddb 与故障注入证明事务和取消逻辑，不能代表各浏览器实现的全部行为。三浏览器 CI 已配置并通过 YAML/触发器/矩阵/产物策略静态检查，须在推送或手动触发后观察真实运行结果。上轮三浏览器、旧地图及字体结果仍作为历史证据。

当前名称检查需要扫描相关实体集合，已验证三万个生成点的场景，不作任意规模的性能保证。随机算法改变会影响重新生成结果，但不修改已有名称；复现要求版本、资源、种子和操作顺序一致。其余 28 种界面的新管理器文案累计 122 条回退英文，简体中文已补齐。

本机库仍使用 `d2/s` 的 `fmg-text-library-v1` 键，增加可兼容读取的 `revision` 和 `defaultsRevision` 字段；无这些字段的旧记录按 0 读取。同包比较以本窗口已审阅版本为基线，广播仅使状态失效，不能替代事务冲突检查。

回滚代码应整体回退可靠性修复提交，再运行单元与场景测试；无需改写或删除已有 `.map`。旧程序可以忽略新增本机修订字段，但回滚后不再具备本轮并发及超时保护。

# 二次开发说明

中文化与词库重构的使用入口见 [地图文本资源指南](TEXT-RESOURCES.zh-CN.md)，当前功能覆盖及测试结果见 [中文化覆盖与验证](TEXT-COVERAGE.zh-CN.md)。本文末尾的初始化记录是开发前基线，不代表当前实现的测试状态。

## 仓库与环境

- 仓库（`origin`）：https://github.com/Astrasis/Fantasy-Map-Generator-Extended
- 上游（`upstream`）：https://github.com/Azgaar/Fantasy-Map-Generator
- 上游基线：`d279257a`（`.map` 存档版本 `1.156.0`，本分支发布版本 `1.156.0-ext.1`）。
- `dev` 用于日常开发与验证，`master` 作为对外发布的稳定分支（GitHub Pages 与桌面端 Releases）。
- Node.js 要求 `>=24.0.0`，`.nvmrc` 声明使用 24 系列。本机初始化使用 Node.js `24.14.0`、npm `11.9.0`。
- 使用 npm 和已提交的 `package-lock.json`；通过 `npm ci` 还原依赖，升级依赖应单独处理。
- Windows 本仓库已设置 `git config --local core.autocrlf false`，工作区保持上游的 LF 换行，避免 Biome 和静态资源哈希检查被 CRLF 干扰；`.editorconfig` 统一 UTF-8、LF 和两空格缩进。此设置不影响其他仓库。

## 安装与启动

在项目根目录运行。Web 开发可按项目 CI 的方式跳过 Electron 二进制下载，PowerShell 示例：

```powershell
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = "1"
npm ci
Remove-Item Env:ELECTRON_SKIP_BINARY_DOWNLOAD
npm run dev
```

默认地址为 http://localhost:5173/Fantasy-Map-Generator/ ，以终端实际输出为准。修改源码后由 Vite 自动刷新。

```powershell
npm run build
npm run preview
```

生产构建输出到 `dist/`。`vite.config.ts` 默认基础路径为 `/Fantasy-Map-Generator/`（兼顾本地 `mcp:map` 与测试），部署 GitHub Pages 时通过环境变量 `VITE_BASE=/Fantasy-Map-Generator-Extended/` 切换基础路径（已在 `.github/workflows/deploy.yml` 中配置）。

本次初始化跳过了 Electron 二进制。后续需要桌面开发时，先补装再启动：

```powershell
node node_modules/electron/install.js
npm run electron
```

使用 `npm run electron -- dist --win --publish never` 可构建 Windows 安装包，产物在 `release/`。

## 常用检查

| 目的 | 命令 | 说明 |
| --- | --- | --- |
| 格式与静态检查 | `npx biome ci .` | 只检查，不修改源码 |
| 自动格式修复 | `npm run lint` | 自带 `--write`，会修改源码 |
| 单元测试 | `npm run test -- --run --maxWorkers=2` | 单次执行，限制并发；不含真实 DOM 和慢场景测试 |
| 工具脚本测试 | `npm run test:scripts` | Node.js 测试运行器 |
| 生产构建 | `npm run build` | TypeScript 检查、Vite 构建和 PWA 预缓存 |
| 版本一致性 | `node scripts/sync-version.js --check` | 检查源码、包信息和锁文件的版本 |
| 静态资源哈希 | `node scripts/stamp-assets.js --check` | 检查 HTML 引用的公共资源哈希 |
| 英文翻译提取检查 | `node scripts/extract-strings.mjs --check` | 目录过期时输出提示，退出码仍可能为 0 |
| 翻译格式检查 | `npm run lint-locales` | 占位符、空值、标点等问题以警告形式报告 |

`npm run test` 默认进入监听模式，本地基线检查使用表中的单次执行命令。

初始化准备阶段未运行浏览器 DOM、端到端和慢场景测试。后续中文化任务已明确要求端到端验证，并执行了专用实图场景和 Playwright 工作流，结果见上面的覆盖报告。其他工作仍遵循 `CONTEXT.md` 的测试范围约定。

`npm ci` 会安装仓库已有的 pre-commit hook，提交前会自动格式化、同步版本号并更新静态资源哈希，可能修改或暂存相关文件。

## 代码导航

| 目录或文件 | 用途 |
| --- | --- |
| `src/main.ts` | 选择界面语言、加载翻译并启动应用 |
| `src/index.html` | 应用外壳与地图 SVG 结构 |
| `src/app/` | 启动、生命周期、快捷键与常驻界面 |
| `src/model/` | 地图数据、生成算法及实体操作 |
| `src/controllers/` | 编辑器、概览和交互工具 |
| `src/renderers/` | SVG / WebGL 地图渲染 |
| `src/ui/` | 通用对话框、控件和地图交互 |
| `src/services/io/` | 保存、加载、导出和旧地图迁移 |
| `src/locales/zh.json` | 简体中文界面翻译 |
| `src/locales/zh-TW.json` | 繁体中文界面翻译 |
| `src/locales/glossary/zh.md` | 简体中文术语与文案约定 |
| `src/data/languages.ts` | 支持的界面语言 |
| `electron/` | 桌面主进程、预加载和更新逻辑 |

项目已有中文界面。启动时优先使用保存的语言选择，其次匹配浏览器语言；`zh-CN` 可匹配 `zh`。界面翻译与生成的地名、国家名等地图内容分别处理，现有国际化方案不会自动把地图内容翻译成中文。

开始修改前阅读根目录 `AGENTS.md`、`CONTEXT.md`，架构参考 `docs/architecture/architecture.md` 和 `docs/architecture/data-model.md`，翻译参考 `docs/architecture/translation.md`。

遵循现有约定：新代码使用 TypeScript；共享类型不使用 `any`；跨目录导入使用 `@/`；生成逻辑与界面、渲染分离；保留 `.map` 保存和加载兼容性。旧地图迁移集中在 `src/services/io/auto-update.ts`。

## Git 工作方式

```powershell
git status
git fetch upstream
# 查看上游新增提交后，再决定如何合并
git log --oneline dev..upstream/master
```

独立功能可从 `dev` 新建 `feat/<功能名>` 或 `fix/<问题名>` 分支。完成相关检查后提交，首次推送该分支时使用 `git push -u origin <分支名>`。

初始化只配置了本地仓库，没有推送、创建 PR 或执行部署。尚未创建准备工作的提交，新增文件可以先审阅再纳入版本管理。

## 初始化验证记录

- Git、Node.js、npm：已确认可用。
- 依赖安装：`npm ci` 成功，安装 478 个包，保留锁文件中的版本；按 CI 跳过 Electron 二进制。
- 格式检查：恢复 LF 后，`npx biome ci .` 检查 617 个文件，通过。
- 生产构建：`npm run build` 通过，包含 TypeScript 检查和 PWA 预缓存生成；存在原有的大分块提示。
- 工具脚本测试：65 项全部通过。
- 版本一致性、公共资源哈希、英文目录和翻译格式检查：全部通过。
- HTTP 启动检查：首页、`main.ts`、`app/index.ts` 和 `locales/zh.json` 均返回 200。验证后已关闭临时服务；未执行浏览器内的地图生成流程。
- 单元测试：4 个工具函数测试文件共 83 项通过；图标测试 11 项中 9 项通过、2 项失败。完整单元测试未完成，不能视为全量通过。

### Windows 单元测试限制

`src/model/icon-sets.test.ts` 的 `directory()` 直接使用 Node.js 递归目录读取返回的文件名。在 Windows 上，子目录文件名包含反斜杠；图标 ID 逻辑按正斜杠处理路径，导致该测试中的 `burgs/atlas/circle` 和 `burgs-watabou-capital` 断言失败。本次只记录原始基线，没有修改业务或测试源码。

本机执行完整单元测试时长时间无进展，默认进程模式和线程模式均未完成，已终止本次验证进程。工具函数与图标测试已独立运行确认结果。后续涉及相关模块时，应先排查测试路径和运行停滞问题。

可复现的局部检查命令：

```powershell
npm run test -- --run --pool=threads --maxWorkers=1 utils/string-utils.test.ts utils/object-utils.test.ts utils/common-utils.test.ts utils/probability-utils.test.ts
npm run test -- --run --pool=threads --maxWorkers=1 model/icon-sets.test.ts
```

本地初始化脚本与原始日志保存在 `.git/local-setup/`，不会进入版本管理；依赖、构建产物和测试报告使用仓库已有的忽略规则。

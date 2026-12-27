## 我应该下载哪个文件？

| 你的系统 | 下载文件 |
| --- | --- |
| Windows（常规 64 位） | `fmg-ext-…-win-x64.exe` |
| Windows on ARM（骁龙等 ARM 设备） | `fmg-ext-…-win-arm64.exe` |
| macOS（Apple Silicon M1–M4） | `fmg-ext-…-mac-arm64.dmg` |
| macOS（Intel 芯片） | `fmg-ext-…-mac-x64.dmg` |
| Linux（通用便携版） | `fmg-ext-…-linux-x86_64.AppImage` |
| Debian / Ubuntu | `fmg-ext-…-linux-amd64.deb` |

`.zip`、`.blockmap` 和 `*.yml` 文件仅供内置自动更新器使用，无需手动下载。

### 首次启动说明

安装包未进行商业代码签名，首次打开时系统可能会提示未知开发者：

- **Windows**：点击「更多信息」→「仍要运行」；
- **macOS**：首次打开被拦截时，前往「系统设置 → 隐私与安全性」，向下滚动点击「仍要打开」。

### 与原版的隔离与兼容

本桌面版使用独立的应用标识与本地数据目录（`fantasy-map-generator-extended`），可与原版 Azgaar's FMG 同时安装互不干扰；`.map` 存档与原版互通，如需迁移地图请通过常规保存/载入 `.map` 文件操作。

如更偏好在浏览器直接使用，也可访问在线网页版：[astrasis.github.io/Fantasy-Map-Generator-Extended](https://astrasis.github.io/Fantasy-Map-Generator-Extended/)。

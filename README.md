# Android Memory Lab · Android 内存验证台

面向 QA 的本地客户端：识别 Android 设备与目标 App，按场景提示操作，持续采集内存、进程和日志，最后生成离线报告。使用通用 Android 操作向导，目标包名可手动填写或从当前前台 App 识别。

## 启动

在 macOS 上，Finder 双击 **`启动内存验证台.command`**，首次运行会自动构建原生客户端；也可在终端运行 `npm start`。无需安装 npm 依赖。运行需要本机 Node.js 20+ 和 adb，首次构建需 Xcode Command Line Tools。

终端也可以运行：

```sh
cd <项目目录>
npm start
```

修改源码后，可执行 `./restart.sh`：正常退出当前工程的客户端并等待采集记录保存，然后重新构建并启动。

浏览器版：双击 **`启动浏览器版.command`**，或执行 `npm run web` 后打开 http://127.0.0.1:47831 。关闭终端会停止浏览器版服务，请先结束当前采集。

前提：macOS 或 Windows 10/11、Node.js 20+、Android Studio 的 Android SDK Platform-Tools（adb）、已授权 USB 调试的 Android 真机/模拟器。当前实际验证平台为 macOS Apple Silicon + Android 13 真机；其他平台可运行浏览器版，尚未实机验证。

原生客户端由 Swift / Cocoa / 系统 WebKit 构建。源码编译使用 `npm run build:mac`，需要 Xcode Command Line Tools；已生成的 `.app` 不需要 Xcode。当前产物为本机架构、采用本地 ad hoc 签名，未进行 Apple 公证。

### DMG 安装与团队分享

执行 `npm run build:dmg` 生成 `dist/Android-Memory-Lab-<版本号>-universal.dmg` 及 SHA-256 校验文件。构建需要 macOS、Xcode Command Line Tools、官方 macOS 通用版 Node.js 20+，并联网获取该 Node 版本的完整许可证。分发包独立构建，不覆盖开发中的 `.app`。

DMG 支持 macOS 14+，包含 Apple Silicon / Intel 通用客户端、Node.js 运行时、Applications 快捷入口及安装说明，不包含开发者的采集数据。打开 DMG 后将应用拖入 Applications，再推出 DMG 并从“应用程序”启动。接收者无需安装 Node.js 或 Xcode，采集设备数据仍需安装 Android Platform-Tools。Intel 版本已交叉编译，尚未进行 Intel 实机验证。

当前使用 ad hoc 签名，未获得 Apple 公证。从聊天或网盘下载后可能被系统拦截；确认来源后，在“系统设置 → 隐私与安全性”选择“仍要打开”。

ADB 自动查找 `ADB_PATH`、`ANDROID_HOME`、Android Studio 默认 SDK 路径、Homebrew 和 PATH。找不到时可设置：

```sh
ADB_PATH="$HOME/Library/Android/sdk/platform-tools/adb" npm start
```

## Windows 版

`npm run build:exe` 生成 `dist/Android-Memory-Lab-<版本号>-x64-setup.exe`（NSIS 安装包，Electron 打包，内置运行环境，无需安装 Node.js）及 SHA-256 校验文件。可在 Windows 或 macOS 上构建，首次运行会联网安装 `electron` 与 `electron-builder`。安装包未做代码签名；在 macOS 上构建时无法写入程序本体图标。

adb 自动查找 `ADB_PATH`、`ANDROID_HOME`、`ANDROID_SDK_ROOT`、`%LOCALAPPDATA%\Android\Sdk` 与 PATH。历史数据保存在 `%APPDATA%\AndroidMemoryLab\runs\`。`npm start` 在 Windows 上会优先用本机已安装的 Electron 打开桌面窗口（需先 `npm install`），否则打开浏览器版；也可双击 `启动内存验证台.bat`、`启动浏览器版.bat`，或双击 `构建EXE.bat` 生成安装包。开发时重启客户端用 `restart.bat`（对应 macOS 的 `restart.sh`）：先优雅退出当前工程的客户端并等待采集记录保存，再重新启动；Windows 版直接加载源码，无需重新构建。构建脚本会在打包后检查安装包内容是否完整。该安装包已在 macOS 上成功构建，尚未在 Windows 实机验证。

## QA 操作步骤

| 步骤 | 在工具中操作 | 在设备上操作 / 确认 |
|---|---|---|
| 1 | 打开采集工作台，点击刷新设备 | 连接 USB，开启 USB 调试，解锁并允许授权 |
| 2 | 选择设备与目标包名，读取设备信息 | 核对型号、Android、App 版本；多台设备必须明确选择 |
| 3 | 填写轮次与可选测试备注 | 确认目标包名，避免误选系统桌面或其他前台 App |
| 4 | 按需调整采样间隔，其他设备信息自动记录 | 自动读取 App 版本、配置标志和采样时的屏幕旋转 |
| 5 | 点击开始采集 | 此时只读取诊断信息；不会自动重启 App |
| 6 | 进入“启动与空闲”，按需点击冷启动 App | 按确认框执行强制停止/启动；到达可操作的首屏后记录检查点 |
| 7 | 依次验证核心业务、前后台恢复、持续使用 | 每个场景先点击开始此场景；用命名检查点说明实际路径与次数 |
| 8 | 填写人工结果与观察，点击保存 | 未执行项目保留未执行；内存降低不等于功能通过 |
| 9 | 点击结束采集并生成报告 | App 继续运行，工具停止采集 |
| 10 | 在历史与对比中选择基线，为另一轮生成报告 | 主按钮导出英文 HTML；右侧下拉选择其他格式或双语 ZIP 包 |
| 11 | 需要定位根因时单独采集 | 手动使用 Android Studio Profiler 等工具，并记录证据路径 |

工具是**自动采集与人工验证向导**。开始采集后会持续记录进程内存、系统可用 RAM、前台包名、屏幕旋转及 PID 变化。读取失败记为缺失，不补零。不会自动操作业务页面、修改 App 数据或配置 Profiler。

已删除测试模板、业务数据量字段、Commit / 构建标识、额外采集工具和测量类型。构建类型和方向也无需手填，改用实际配置标志与旋转观测。旧轮次 JSON 与场景快照保留，不作破坏性迁移；重新生成报告使用当前报告格式。

测试数据说明与自定义条件已合并为可选的「测试备注说明」，支持自由文本；采样间隔直接显示，无需展开，默认 1 秒，可设置为 1–60 秒。

自动报告的覆盖范围及仍需人工确认的内容，见下方「输出」和「指标与结论」。

## 删除历史记录

在「历史与对比」打开对应轮次导出按钮右侧的下拉菜单，点击「删除记录」，确认后永久删除该轮次目录，包括中英文报告、CSV/JSON、原始内存数据与日志。正在采集的轮次不能删除。取消确认不会改动数据。

删除后历史列表与基线选项自动刷新；如果删除的是当前选择的基线，会清空该选择。已另存的副本与其他轮次中已生成的对比报告保留，不会连带删除。

## 输出

结束采集会自动保存中英文报告。在「历史与对比」点击主按钮直接导出英文 HTML；右侧下拉可选中文 HTML、中英文 Markdown、双语报告 ZIP 包、CSV 或 JSON，并可打开输出目录或删除记录。选择格式后会直接下载，不再追加一排链接。导出语言不依赖界面语言，两个版本互不覆盖，人工备注保留原文。选择基线后，其他轮次导出对比报告；该基线本身仍导出单轮报告。`report.html/.md` 和 `comparison.html/.md` 保留为兼容入口。

原生客户端默认保存在 `~/Library/Application Support/AndroidMemoryLab/runs/<轮次ID>/`；浏览器版默认在工程的 `data/runs/<轮次ID>/`。实际路径显示在“验证说明”中。工程冒烟验证单独放在 `data/engineering-smoke/`，不会出现在正式历史中。

| 文件 | 内容 |
|---|---|
| `report.zh.html` / `report.en.html` | 独立的中文/英文离线报告，包含曲线、环境、指标、场景、备注、检查点、进程与限制；浏览器打印可另存 PDF |
| `report.zh.md` / `report.en.md` | 相同内容的中文/英文 Markdown，便于贴到任务/PR |
| `comparison.zh.html/.md` / `comparison.en.html/.md` | 选择基线后生成的中文/英文对比报告，附可比性提醒 |
| `report.bilingual.zip` / `comparison.bilingual.zip` | 包含中文/英文 HTML 和 Markdown 的四文件报告包 |
| `samples.csv` | 逐样本、逐 PID 的原始数值，单位 KiB；可用 Excel 打开 |
| `export.json` | 完整轮次、检查点、结果和样本 |
| `run.json` / `samples.ndjson` | 持续落盘元信息及采样；异常退出可恢复已落盘记录 |
| `raw/` | 逐 PID meminfo、进程列表、筛选标签的 logcat（最多 20 MiB） |

可通过 `MEMORY_LAB_DATA` 指定数据目录，通过 `PORT` 指定浏览器版端口。原生桌面版自动分配空闲本地端口。只监听 `127.0.0.1`，不向外部上传数据。报告不依赖在线字体或脚本；分享前仍需检查原始日志里的路径、设备序列号等信息。

## 指标与结论

- `Dalvik Heap Alloc` 是 `dumpsys meminfo` 中 Dalvik Heap 行的 Alloc；`Java Heap PSS` 是 App Summary 的记账值，两者不能互换。
- `javaHeapUsedKb` 只有目标主进程输出 `OOM-BASELINE` 埋点时才有；缺少时明确标记未获取。
- Total PSS / RSS 是整个进程的口径，达到 512 MiB 不能据此判断 Java heap 已达到 512 MiB。系统 heap 属性不是进程实测上限。
- 附属进程只匹配目标包名与 `包名:后缀`。其他名称的 renderer / 隔离进程不自动归属。合计仅使用同次采样中全部成功的已识别进程；逐 PID 采样存在时间差。
- 采样间隔是**一次采样完成后的等待时间**，实际起点间隔包含 ADB 耗时。时间戳及耗时均保存。短时峰值可能漏采，不计算伪精确 OOM 使用率。
- 断连、进程未启动/退出、解析失败记为缺失，不填零。重连同一 serial 后继续尝试，不自动切到其他设备。
- OOM 信号来自筛选后的 logcat，并依赖已观察到的 PID；采样前就退出的进程可能漏掉。没看到 OOM 不能证明没有崩溃。
- 对比按所选两个轮次生成，不伪造三轮统计、改善阈值或修复通过结论。每版至少三轮后结合分配调用栈、业务回归综合判断。


## 实现与开源组件

- macOS 系统 WebKit / Cocoa：原生桌面窗口，复用系统浏览引擎，无需下载 Electron。
- Windows 桌面版使用 Electron（MIT；内含 Chromium 及其第三方许可，随安装包附带 `LICENSES.chromium.html`）与 electron-builder，仅构建 exe 时作为 devDependencies 使用。
- Android SDK Platform-Tools / ADB：复用本机安装，不在项目内重新分发；遵循其许可。
- Node.js 内置 HTTP / child_process / 文件 API；原生 HTML/CSS/JS + SVG。没有 npm 运行时依赖（Electron 仅用于 Windows 打包），也没有云服务、付费 API 或 AI 服务运行时依赖。

本项目源码使用 MIT License，详见根目录 [`LICENSE`](./LICENSE)。第三方组件各自遵循其原有许可。

目录：`public/profiles.js` 定义通用和专项场景；`native/macos/main.swift`（macOS）与 `native/windows/main.cjs`（Windows）为桌面入口，`src/adb.mjs` 负责 ADB，`parsers.mjs` 负责指标解析与场景，`session.mjs` 负责采样与落盘，`report.mjs` 负责报告，`public/` 为客户端界面。

开发检查：`npm run check` 和 `npm test`。

## 中英文切换

窗口右上角的 **Language / 语言** 可选择 **简体中文** 或 **English**，即时切换导航、设置、场景步骤、指标说明、提示与报告界面。macOS 客户端的菜单、标题和操作确认框也会跟随切换。

- 语言偏好保存在当前数据目录的 `preferences.json`，关闭后再打开仍然有效，不依赖本地端口。
- 可以在采集中切换语言，采样继续，未保存的场景观察与整轮备注保留。
- 新轮次结束时按当前语言生成 HTML / Markdown；历史轮次点击“生成 / 对比报告”时使用当前语言。重新生成会更新该轮次已有报告文件，原始采样数据不变。
- 轮次名称、数据集别名、人工备注、手动检查点、路径和原始日志保留输入原文，不做机器翻译。旧版本未标记类型的历史事件保留原文；新版系统事件会随语言显示。
- CSV / JSON 的字段名、场景 ID 和结果存储值保持稳定，避免影响已有分析。人工结果显示为“未执行 / 通过 / 失败 / 跳过”或“Not run / Passed / Failed / Skipped”。

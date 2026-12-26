# KernelForge 内核工坊 — Android app

`com.zyuccb.kernelforge` · 显示名 **内核工坊** · v1.1.0（versionCode 2）· minSdk 26 / targetSdk 34 · 纯 Java，零第三方运行时依赖。

本目录是仓库的 Android 模块（仓库根 = Gradle 根）。运行时目录为 `/data/local/tmp/kernelforge`（后端脚本、rootfs 与构建日志）；构建产物另复制到 `/storage/emulated/0/Download/KernelForge/<build-id>/`。

## 它做什么

1. **启动自检**：应用启动后自动执行 root 检查（`id`，最长等待 90 秒）→ 释放 APK 内置后端到 `/data/local/tmp/kernelforge/host` → 调用 `kf status --json`。设备、环境与最近构建信息取自 `KF_STATUS`。root 被拒、后端缺失、释放或状态读取失败时显示诊断和重试入口，不进入工作台。
2. **编译环境**：读取 `assets/www/config.js` 的环境包 URL / SHA-256 / 大小。已安装时显示就绪；未安装且配置有效时自动下载、校验 SHA-256，再调用 `kf env-install <tar.gz>`。未安装且三项配置任一缺失或无效时只显示「环境包尚未发布」，不发起网络请求。
3. **工作台**：选择管理器（官方 KernelSU v0.9.5 / SukiSU-Nova + SUSFS）、内核源（内置 Chopin pinned 源 / 自定义 Git 仓库 + ref / 本机源码）和并发（1 或 2）。分别点选管理器和内核源（默认项也需点选一次）后，只要环境已就绪，就按 3 秒倒计时自动开始编译；可取消，取消后同一配置不会再次自动开始，也可随时手动开始。
4. **编译**：构造 `kf build --manager official|sukisu --source builtin|git|local [...] --jobs 1|2`；实时日志（节流刷新，界面最多保留 600 行），并解析 `KF_STAGE`（prepare / patch / build / image / package / done）、`KF_RESULT` 与 `KF_ERROR`。
5. **结果（编译成功后）**：展示 boot.img / Image.gz 路径与各自 SHA-256、输出目录，均可复制；boot.img 与 Image.gz 同时复制到公开目录。结果页只说明如何由用户自行刷入，应用不执行刷写。
6. **管理器**：管理器注册表由 `kf managers --json` 读取，管理中心展示 6 个条目。当前只有官方 KernelSU 与 SukiSU-Nova 接入内核路径；二者的管理器 APK（官方 v0.9.5、SukiSU-Nova v3.0.0）提供 HTTPS 直链、SHA-256 与大小，可在应用内下载、校验、复制到公开目录并尝试 `pm install -r`。SukiSU Ultra 是独立分支，本版仅提供发布页入口；BakaSU / KernelSU-Next / APatch 的管理器 APK 有完整校验信息时可在应用内安装，但内核路径尚未接入。管理器准备与内核编译互相独立，不写任何分区。
7. **恢复**：环境安装或编译进行中应用被回收时，重启后先重连仍在运行的后端会话；无法确认的进入恢复页，先做只读检查，由用户确认后才重新释放后端并继续。未知状态不会被显示为成功，应用也不会自动刷入或写入任何分区。

> **只生成 boot.img / Image.gz 与 SHA-256，不提供任何刷写/写分区功能；刷入由用户自行完成。** 应用没有刷写按钮、弹窗、操作页或预设；boot_a 仅作为只读打包模板。请先自行备份当前 boot 镜像，再用 TWRP 安装镜像或通过电脑 fastboot 刷入。

## 构建与产物

CI 在 GitHub Actions 上完成（`.github/workflows/android.yml`；push main / tags `v*` / 手动 dispatch）：JDK 17、Android SDK platform 34 / build-tools 34.0.0、Gradle 8.7。构建前 CI 会把仓库根 `backend/` 注入 `app/src/main/assets/backend/`（该目录不进 git）。

本机（有 JDK 17 + Android SDK 34）可运行：

```sh
gradle :app:assembleDebug :app:assembleRelease
```

仓库不带 Gradle wrapper，本机构建需自备 Gradle 8.7。

签名：

- 提供 `KEYSTORE_BASE64` / `KEYSTORE_PASSWORD` / `KEY_ALIAS`（可选 `KEY_PASSWORD`）secrets 时，release 使用该 keystore 签名。
- 未提供时 release 回退到 debug keystore，并在 `SIGNING.txt` 中明确标注；debug 固定使用 debug key，applicationId 加 `.debug` 后缀（`com.zyuccb.kernelforge.debug`），可与正式包共存。

CI 产物（GitHub Actions artifacts）：

- `kernelforge-release-apk`：`KernelForge-1.1.0.apk`（`com.zyuccb.kernelforge`）
- `kernelforge-debug-apk`：`KernelForge-1.1.0-debug.apk`（`com.zyuccb.kernelforge.debug`；支持 preview）
- 各含 `SHA256SUMS.txt` 与 `SIGNING.txt`。

## 配置（`app/src/main/assets/www/config.js`）

```js
window.KF_CONFIG = {
  APP_VERSION: "1.1.0",
  ENV_VERSION: "env-v1",
  ENV_URL: "https://github.com/zyuccb/kernelforge/releases/download/env-v1/kernelforge-env-arm64.tar.gz",
  ENV_SHA256: "937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35",
  ENV_SIZE: 220750537,
  OFFICIAL_KSU_VERSION: "v0.9.5",
  OFFICIAL_MANAGER_APK_URL: "https://github.com/tiann/KernelSU/releases/download/v0.9.5/KernelSU_v0.9.5_11872-release.apk",
  SUKISU_MANAGER_URL: "https://github.com/SukiSU-Nova/SukiSU-Nova/releases"
};
```

环境包三要素（HTTPS URL、64 位十六进制 SHA-256、>0 字节大小）任一未就绪时，环境页只显示「环境包尚未发布」，不发起下载请求。官方 KernelSU v0.9.5 release asset 没有官方公布的摘要，因此下载完成后展示原生桥计算出的真实 SHA-256（下载强制 HTTPS，失败可重试）。

## 预览模式（仅 debug）

```sh
adb shell am start -S -n com.zyuccb.kernelforge.debug/com.zyuccb.kernelforge.MainActivity --es kf_preview workbench
```

debug 包带 `kf_preview` 启动时进入预览：使用本地夹具与**模拟桥**（不执行真实 root 命令、不下载、不写 `/data/local/tmp/kernelforge`、不刷写），用于无后端或无环境包时检查界面与交互。可用 preset：

`boot` `recovery` `env` `env-unreleased` `env-ready` `env-run` `env-progress` `env-error` `workbench` `build` `build-ok` `build-error` `result` `manager` `settings` `error-root` `error-backend` `error-status`

预览时的环境包 URL/SHA/大小使用内置演示值（`env-unreleased` 除外），不会访问网络；没有刷写类预设。

release 包完全忽略 `kf_preview` extra：`MainActivity` 只在 `BuildConfig.DEBUG` 为真时才接受该 extra，原生桥 `getInfo().preview` 在 release 为空，JS 不会进入预览分支。预览代码与夹具虽仍随 assets 打包，但在 release 中不可达。

## 安全设计与边界

- **不提供刷写/写分区**：界面没有刷写按钮、弹窗、操作页或预设；页面不构造任何刷写或写分区命令；后端 `kf` 只有 `status` / `env-install` / `build` 三个子命令。
- `boot_a` 只作为只读模板：`build` 从它读出并重打包到构建目录，再复制到公开输出目录；应用不会向 boot_a、boot_b 或任何分区写入数据。
- 页面控制器只会构造：`id`、`kf status --json`、`kf env-install <abs>`、`kf build ...`，以及管理器安装所需的 `mkdir -p` / `cp` / `chmod 644` / `pm install -r`。恢复流程和自检只会重新释放后端或读取状态。
- 页面与后端全部随 APK 本地打包；WebView 禁止网络加载、文件访问、外部导航和明文流量，页面本身不联网；环境包/管理器下载只由原生桥的 HTTPS 请求完成，应用清单设置 `usesCleartextTraffic="false"`。
- 恢复流程：应用或界面被回收后，重启先重连仍在运行的后端会话；否则进入恢复页，只读检查后端状态，确认后才重新释放后端并继续；不把未知状态显示为成功。

## 当前状态

- 1.1.0 新增管理器中心（6 个条目：官方 KernelSU、SukiSU-Nova、SukiSU Ultra、BakaSU、KernelSU-Next、APatch）与 SukiSU-Nova / SukiSU Ultra 拆分；只有官方 KernelSU 与 SukiSU-Nova 接入内核路径，其余仅管理器 APK / 发布页入口，内核路径尚未接入。
- 编译流程（环境安装、源码准备、构建、结果展示）已在代码中实现，但尚未完成端到端真机验证：**本轮真机编译未完成，没有成功编译证据，也没有真机产出的 boot.img / Image.gz**。按用户要求，本轮优先交付 APK；SukiSU-Nova + SUSFS 编译已终止，官方 KernelSU 编译未启动。
- 应用只生成文件，不提供任何刷写/写分区功能；`boot_a` 仅作为只读打包模板；刷入由用户自行完成。

## 本机安装与预览命令

本机安装（设备已有 root）与预览命令示例：

```sh
su -c 'pm install -r /path/to/KernelForge-1.1.0-debug.apk'
adb shell am start -S -n com.zyuccb.kernelforge.debug/com.zyuccb.kernelforge.MainActivity --es kf_preview workbench
```

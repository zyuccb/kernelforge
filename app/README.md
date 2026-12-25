# KernelForge 内核工坊 — Android app

`com.zyuccb.kernelforge` · 显示名 **内核工坊** · v1.0.0 · minSdk 26 / targetSdk 34 · 纯 Java，零第三方运行时依赖。

本目录是仓库的 Android 模块（仓库根 = Gradle 根）。仓库布局与运行时目录见根目录 `SPEC.md`。

## 它做什么

1. 自检：root 授权 → 释放 APK 内置后端脚本到 `/data/local/tmp/kernelforge/host` → 调 `kf status --json`。
2. 环境：从 `assets/www/config.js` 读取环境包 URL / SHA-256 / 大小，原生桥下载、校验后调 `kf env-install <tar.gz>`（缺失/占位配置时显示「环境包尚未发布」，不发任何网络请求）。
3. 工作台：选择管理器（官方 KernelSU v0.9.5 / SukiSU Nova + SUSFS）、内核源（内置 Chopin pinned 源 / 自定义 Git / 本机源码）与并发（默认 1，可调 2）。
4. 编译：`kf build ...`，实时日志（节流、DOM 上限 600 行）、阶段进度、耗时；解析 `KF_STAGE` / `KF_RESULT` / `KF_ERROR`。
5. 结果：boot.img / Image.gz 路径、SHA-256、`/storage/emulated/0/Download/KernelForge/`。
6. 刷写：仅在用户勾选两项并逐字输入 `boot_a` 后调用 `kf flash --yes`；只写 boot_a，绝不触碰 boot_b；成功后展示备份与校验信息、重启引导、管理器安装引导。
7. 管理器：官方 KernelSU APK 应用内下载 + `pm install -r`（并复制到公开目录）；SukiSU 打开 releases 页面。

## 构建

CI 在 GitHub Actions 上完成（`.github/workflows/android.yml`）：JDK 17、Android SDK platform 34 / build-tools 34.0.0、Gradle 8.7。
CI 会在构建前把仓库根 `backend/` 复制到 `app/src/main/assets/backend/`（不提交进 git）。

```sh
# 本机（有 JDK 17 + Android SDK 34 时）
gradle :app:assembleDebug :app:assembleRelease
```

签名：

- 提供 `KEYSTORE_BASE64` / `KEYSTORE_PASSWORD` / `KEY_ALIAS`（可选 `KEY_PASSWORD`）secrets 时，release 用该 keystore 签名。
- 未提供时 release 回退为 debug keystore 签名；APK 产物内 `SIGNING.txt` 会明确标注。debug 构建固定用 debug key，并且 applicationId 加 `.debug` 后缀，可与正式包共存。

CI 产物：

- `kernelforge-release-apk`：`KernelForge-1.0.0.apk`（`com.zyuccb.kernelforge`）
- `kernelforge-debug-apk`：`KernelForge-1.0.0-debug.apk`（`com.zyuccb.kernelforge.debug`；支持 preview）
- 各含 `SHA256SUMS.txt` 与 `SIGNING.txt`。

## 配置（`app/src/main/assets/www/config.js`）

```js
window.KF_CONFIG = {
  APP_VERSION: "1.0.0",
  ENV_VERSION: "1.0.0",
  ENV_URL: "",            // 发布后填 https://... 的环境包地址
  ENV_SHA256: "TBD",      // 发布后填 64 位十六进制 SHA-256
  ENV_SIZE: 0,            // 发布后填精确字节数
  OFFICIAL_KSU_VERSION: "v0.9.5",
  OFFICIAL_MANAGER_APK_URL: "https://github.com/tiann/KernelSU/releases/download/v0.9.5/KernelSU_v0.9.5_11872-release.apk",
  SUKISU_MANAGER_URL: "https://github.com/SukiSU-Ultra/SukiSU-Ultra/releases"
};
```

环境包三要素（https URL、64-hex SHA-256、>0 字节大小）任一未就绪时，环境页只显示「环境包尚未发布」，不发起下载请求。
官方 KernelSU v0.9.5 的 release asset 没有官方公布的摘要，因此在下载完成后读取原生桥计算出的真实 SHA-256 并在界面展示（下载仍强制 HTTPS，失败可重试）。

## 预览模式（仅 debug）

```sh
adb shell am start -S -n com.zyuccb.kernelforge.debug/com.zyuccb.kernelforge.MainActivity --es kf_preview workbench
```

debug 包带 `kf_preview` 启动时进入预览：使用本地夹具与**模拟桥**（不执行真实 root 命令、不下载、不写 `/data/local/tmp/kernelforge`、不刷写），供无后端/无环境包时检查界面与交互。
release 包完全忽略该 extra。可用 preset：

`boot` `recovery` `env-unreleased` `env-ready` `env-run` `env-progress` `env-error` `workbench` `build` `build-error` `result` `flash-confirm` `flash-running` `flash-success` `flash-error` `manager` `settings` `error-root` `error-backend` `error-status`

预览时的环境包 URL/SHA/大小使用内置演示值（`env-unreleased` 除外），不会访问网络。

## 安全设计

- **刷写**：`kf flash --yes` 只在 `#flash-modal` 的确认按钮处理函数中、且两项勾选 + 输入框严格等于 `boot_a` 时才构造并执行。没有跳过/自动刷写开关。
- 刷写前再次校验 boot.img 路径与 64-hex SHA-256；设备必须是 chopin。
- 刷写命令固定为 `kf flash --yes`（后端只操作 boot_a）；命令文本中不存在 boot_b。
- 刷写中禁止返回/离开；失败或丢失会话时绝不显示“成功”，也不提供直接重试按钮。
- 刷写后必须收到并校验 `KF_FLASH`（slot=a、SHA 与启动前结果一致）才显示成功；缺失/不一致显示警告。
- 所有 root 命令都经 `su -c`；前端只拼装白名单命令（`id`、`kf status --json`、`kf env-install <abs>`、`kf build ...`、`kf flash --yes`、管理器安装/重启）。
- APK 内后端与页面全部本地打包；WebView 禁止网络加载、禁明文、禁文件访问、禁外部导航；联网只由原生桥 HTTPS 完成。
- 恢复流程：任务进行中应用/界面被回收时，重启后先显示只读检查与「我已确认，重新释放后端并继续」；不会自动续刷；未知状态不显示成功。

## 验证清单（真机）

```sh
# 安装
su -c 'pm install -r /path/to/KernelForge-1.0.0-debug.apk'
# 预览（示例）
adb shell am start -S -n com.zyuccb.kernelforge.debug/com.zyuccb.kernelforge.MainActivity --es kf_preview workbench
```

- 启动、root 授权、后端释放、`status`、环境页占位态、工作台、预览各屏。
- 真实环境安装/编译/刷写待后端与环境包发布后再做；**刷写测试永远不做真实分区写入**。

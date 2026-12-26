# KernelForge 内核工坊

在 Chopin（Redmi K40 Gaming / M2104K10AC，Android 13，4.14 系内核）手机上自动准备编译环境、本机编译内核并生成 boot.img / Image.gz 的 Android 工具。仅适配 Chopin（后端会校验设备）；目标系统为 Android 13 / 4.14 内核。

- 管理器：内核路径目前只有官方 KernelSU v0.9.5（4.14 非 GKI 最后一个官方版本）/ SukiSU-Nova + SUSFS；管理中心另收录 SukiSU Ultra（独立分支）、BakaSU、KernelSU-Next、APatch 的管理器 APK / 发布页入口，后四者的内核路径尚未接入
- 内核源：内置 Chopin pinned 源 / 自定义 Git 仓库 + ref / 本机源码
- 编译环境：arm64 Ubuntu 22.04 + clang-13 环境包；应用内下载、校验 SHA-256 后安装
- 工作台：分别选好管理器和内核源后按 3 秒倒计时自动开始编译（可取消，也可手动开始）；展示阶段进度与实时日志
- 产物（编译成功后）：boot.img / Image.gz 的路径与 SHA-256、输出目录；boot.img / Image.gz 同时复制到 `/storage/emulated/0/Download/KernelForge/<build-id>/`

**只生成 boot.img / Image.gz 与 SHA-256，不提供任何刷写/写分区功能；刷入由用户自行完成。** 应用没有刷写按钮、刷写弹窗、刷写操作页或刷写预设；后端 `kf` 只有 `status` / `env-install` / `build` 子命令，boot_a 仅作为只读打包模板。请先自行备份当前 boot 镜像，再用 TWRP 安装镜像或通过电脑 fastboot 刷入；重启后自行安装对应管理器确认 root。

APK 源码在 `app/`，构建、产物与预览模式见 `app/README.md`；后端脚本在 `backend/`。

## 当前状态

- 1.1.0 新增管理器中心与 SukiSU-Nova / SukiSU Ultra 拆分；SukiSU Ultra、BakaSU、KernelSU-Next、APatch 仅提供管理器 APK / 发布页入口，内核路径尚未接入，不能用于编译。
- 编译流程（环境安装、源码准备、构建、结果展示）已实现，但尚未完成端到端真机验证：**本轮真机编译未完成，没有成功编译证据，也没有真机产出的 boot.img / Image.gz**。按用户要求，本轮优先交付 APK；SukiSU-Nova + SUSFS 编译已终止，官方 KernelSU 编译未启动。
- 不提供任何刷写/写分区功能；`boot_a` 仅作为只读打包模板；刷入由用户自行完成。

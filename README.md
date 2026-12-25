# KernelForge 内核工坊

在 Chopin 手机上自动安装编译环境、本机编译内核并打包 boot.img 的 Android 工具。

- 管理器：官方 KernelSU v0.9.5（4.14 非 GKI 最后一个官方版本） / SukiSU Nova + SUSFS
- 内核源：内置 Chopin pinned 源 / 自定义 Git / 本机源码
- 仅本机编译；刷机前必须由用户明确确认，仅写 boot_a。

规格见 `SPEC.md`；APK 源码在 `app/`，后端脚本在 `backend/`。

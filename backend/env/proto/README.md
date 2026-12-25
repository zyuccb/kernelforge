# proto/ — KernelForge env-v1 原型脚本

这些脚本是构建/验证 env-v1 时实际使用的原型的整理版。后端可把它们作为 `backend/bin` 集成时的参考或起点；路径按 `W=/data/local/tmp/kernelforge` 布局设计，可用 `KF_WORK` 覆盖（`apt-install.sh` / `clone-source.sh` 仍写死默认路径）。

| 脚本 | 状态 | 用途 |
|---|---|---|
| `env-mount.sh` | 已验证（2026-12-25 18:57） | root 下挂载 `rootfs/{dev,proc,sys,kf}`；用 st_dev + `/kf` sentinel 做幂等检测，不依赖 mountinfo。运行时脚本，已复制到 `/data/local/tmp/kernelforge/host/bin/`。 |
| `env-umount.sh` | 已验证 | 卸载 `rootfs/{kf,sys,proc,dev}`；解压/打包 rootfs 前必须先执行。 |
| `kf-chroot.sh` | 已验证 | 先调用 `host/bin/env-mount.sh`，再 `chroot` + `env -i` 设置固定 PATH/环境；用法 `kf-chroot.sh /bin/bash -lc 'clang --version'`。 |
| `make-toolchain.sh` | 已执行 | 在 rootfs 的 `/opt/kf-toolchain/bin` 建立 57 个工具链符号链接（clang-13/lld-13/llvm-13 + aarch64/arm 交叉 binutils + aarch64-linux-gnu-gcc）。 |
| `apt-install.sh` | 已执行 | 在 chroot 内 `apt-get update` 并安装 202 个包（`--no-install-recommends`）。日志在 `../logs/apt-install.log`。 |
| `clone-source.sh` | **已废弃，未用于最终环境** | 原 Chopin 源码浅克隆原型。用户已取消“现在下载源码/本机编译”，最终环境不含源码，源码由 App 在构建时获取。仅保留作源码下载逻辑参考。 |

注意：
- env-v1 的 rootfs 与归档**不含** `host/`、源码、构建产物、日志；这些脚本也不在 rootfs 里。
- 运行 `env-mount.sh`/`env-umount.sh`/`kf-chroot.sh` 必须用 root（`su`）。
- 在 `/data/local/tmp/kernelforge` 设备上，`env-mount.sh` 与 `kf-chroot.sh` 已复制到 `host/bin/`，可直接运行：
  `su -c 'sh /data/local/tmp/kernelforge/host/bin/kf-chroot.sh /bin/bash -lc "clang --version"'`。

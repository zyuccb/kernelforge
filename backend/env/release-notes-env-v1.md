# KernelForge 本机编译环境 env-v1

在 Chopin（Redmi K40 游戏版 / M2104K10AC）手机上做本机内核编译用的 Ubuntu 22.04.5 arm64 chroot 环境。

- Base: `ubuntu-base-22.04.5-base-arm64.tar.gz`（Ubuntu 官方 cdimage，27,671,306 bytes）
- Toolchain（chroot 内 `/opt/kf-toolchain/bin`）:
  - `clang` → clang-13（Ubuntu clang 13.0.1-2ubuntu2.2）
  - `ld.lld` → lld-13（Ubuntu LLD 13.0.1）
  - `llvm-*` → llvm-13
  - `aarch64-linux-gnu-*`、`arm-linux-gnueabi-*` 交叉 binutils 2.38
  - 宿主 gcc 11.4（HOSTCC）
- Build deps: make, git, libssl-dev, libelf-dev, bc, bison, flex, python3, perl, cpio, xz-utils, curl, ca-certificates, patch, file
- Marker: `/etc/kf-env-version` 第一行 `env-v1`
- DNS: `/etc/resolv.conf` = 8.8.8.8 / 223.5.5.5 / 1.1.1.1

## 安装

root 下把压缩包解到 `/data/local/tmp/kernelforge/rootfs`（顶层条目为 `./...`）。
解压前先卸载 rootfs 下的 `/dev /proc /sys /kf`；解压用 `tar --numeric-owner -xzf`（Android toybox tar 实测可正确创建 /dev 设备节点并保留属主）。

```sh
su -c 'sh /data/local/tmp/kernelforge/host/bin/env-umount.sh'
su -c 'mkdir -p /data/local/tmp/kernelforge/rootfs && tar --numeric-owner -xzf /data/local/tmp/kernelforge-env-arm64.tar.gz -C /data/local/tmp/kernelforge/rootfs'
grep -q '^env-v1' /data/local/tmp/kernelforge/rootfs/etc/kf-env-version && echo KF_ENV_OK
```

运行时挂载 /dev、/proc、/sys 和 `$W/host → $W/rootfs/kf` 后 chroot：

```sh
su -c 'chroot /data/local/tmp/kernelforge/rootfs /usr/bin/env -i HOME=/root TERM=xterm PATH=/opt/kf-toolchain/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin /bin/bash -lc "clang --version"'
```

## 压缩包

- 文件：`kernelforge-env-arm64.tar.gz`
- 字节数：220,750,537
- SHA-256：`937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35`
- 内容：仅 rootfs（Ubuntu 22.04.5 + 工具链 + 最小 /dev 节点 + /kf 空挂载点）；不含内核源码、构建输出、日志、swap、apt 缓存
- 环境版本：`env-v1`

## 说明

- 本包只提供编译环境；内核源码由 App 在用户开始构建时下载/选择。
- 内核编译与 boot.img 打包验证由 App/后端在构建流程中完成；本环境包发布时未在环境内做过内核编译。

# KernelForge env-v1 环境报告

- 任务：task-2（envbuilder）
- 环境版本：**env-v1**（`/etc/kf-env-version`）
- 报告/收尾时间：2026-12-25 19:05 +08:00（Asia/Shanghai）
- 交付状态：**完成**——rootfs 已构建、打包、解压验证、chroot 验证，并发布为 GitHub release `env-v1`；release 资产已上传且 size/SHA-256 与本地一致。
- 明确未做：**内核源码下载/编译、boot.img 重打包、刷机/写分区**。用户 2026-12-25 指示改为：源码由 App 在用户点开始时自动下载，编译由 App 执行；本次只交付构建环境。按用户最新要求，后端只保留 `status` / `env-install` / `build`（产出 boot.img + Image.gz + SHA 到公开目录），**不含 `kf flash`，本环境包和原型脚本中也没有任何刷写或写分区的代码、测试或步骤**。
- 机器可读元数据：`backend/env/env.json`

---

## 1. 交付物

| 项 | 值 |
|---|---|
| 运行时 rootfs | `/data/local/tmp/kernelforge/rootfs`，681M（691,786,770 bytes） |
| 构建环境包（tar.gz） | `/data/local/tmp/kernelforge-env-arm64.tar.gz` |
| 环境包字节数 | **220,750,537** bytes（约 210.5 MiB） |
| 环境包 SHA-256 | **`937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35`** |
| 环境版本 | `env-v1`（`/etc/kf-env-version` 第一行） |
| 工具链路径（chroot 内） | **`/opt/kf-toolchain/bin`**（57 个符号链接） |
| GitHub release | https://github.com/zyuccb/kernelforge/releases/tag/env-v1 |
| release 资产 URL | https://github.com/zyuccb/kernelforge/releases/download/env-v1/kernelforge-env-arm64.tar.gz |
| release 资产校验 | `state=uploaded`，`size=220750537`，`digest=sha256:937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35`（`gh release view`，记录见 `logs/release-asset.json`） |
| apt 包列表 | `backend/env/apt-packages.txt`（202 个包，`dpkg-query` 导出；`logs/apt-packages.txt` 同内容） |
| 解压验证 | **通过**：Android toybox `tar --numeric-owner -xzf` 解到全新目录 rc=0（6 秒），`/dev/null` 为 char 1,3，chroot 内工具链/交叉编译/宿主 gcc/Kconfig 全部通过（`logs/env-extract-test.log`、`logs/sanity-fresh-rootfs.log`） |
| 内核编译验证 | **未做（NOT_RUN）**：用户取消；本环境未产生 Image.gz / Image.gz-dtb / boot.img |
| 原型脚本 | `backend/env/proto/`（mount/umount/chroot/toolchain/apt；已部署 `env-mount.sh`、`env-umount.sh`、`kf-chroot.sh` 到 `/data/local/tmp/kernelforge/host/bin/`） |
| 日志 | `backend/env/logs/`（见 §10） |

释放说明：release tag 由 envbuilder 创建；envbuilder 的首次资产上传在回合结束时被终止，**由 Lead 用同一文件补传完成**，envbuilder 未重复上传。GitHub 记录：`publishedAt=2026-12-25T10:47:25Z`，资产 `createdAt=10:51:08Z`、`updatedAt=10:52:43Z`。最终资产 `size`/`digest` 与本地文件一致。

---

## 2. 设备与主机事实

| 项 | 值 |
|---|---|
| 设备 | chopin / Redmi K40 游戏版 / M2104K10AC |
| Android / 内核 | Android 13；`4.14.186-build_QY-12.18`（`uname -r`） |
| ABI / CPU | arm64-v8a；8 核 |
| 内存 | MemTotal 5,629,444 kB；18:55 时 MemAvailable 1,194,708 kB |
| Swap | zram 4,194,300 kB；18:55 时 free 1,760,324 kB；**未额外创建 swapfile** |
| 权限 | 通过 `su` 获得 root（uid=0，`u:r:su:s0`）；普通 shell 是 untrusted_app，不能写 `/data/local/tmp`，所有环境操作都在 `su -c` 内执行 |
| 工作根目录 | `/data/local/tmp/kernelforge`（`rootfs/`、`host/`） |
| 网络（chroot 内） | DNS + HTTPS 正常；apt 镜像 `ports.ubuntu.com` 可用；`git ls-remote` 可访问 Chopin 仓库；GitHub git 克隆约 30KB/s（见 §8） |

未在 rootfs 内放入任何内核源码、构建产物、日志或 host 目录内容；`/data/local/tmp/kernelforge/host/` 是运行时挂载源，不在环境包内。

---

## 3. 构建过程（时间线，+08:00）

| 时间 | 事件 |
|---|---|
| 17:53 | 任务开始；检查设备/root/网络/挂载；确认 `su` 挂载命名空间 |
| 17:56 | 下载 `ubuntu-base-22.04.5-base-arm64.tar.gz`（17.8 秒，27,671,306 B）；SHA-256 与 Ubuntu 官方 `SHA256SUMS` 一致 |
| 17:57 | `tar --numeric-owner -xzf` 解压到 `rootfs`；创建 `/dev` 节点、`/etc/resolv.conf`、`/etc/hosts`、`/kf`、`/tmp` 等 |
| 18:02:45–18:09:05 | chroot 内 `apt-get update` + `apt-get install -y --no-install-recommends ...`，共安装 202 个包（6 分 20 秒） |
| 18:17–18:22 | 尝试 `git clone` Chopin 源码（~30KB/s，4 分钟约 10MB）；按 Lead 指示停止，未保留源码 |
| 18:22–18:31 | 曾短暂复制本地 Chopin 快照用于环境检查（2 分 14 秒，1.2GB）；用户明确改为 App 构建时下载后，已删除该副本；**最终环境与归档均不含源码** |
| 18:28 | 创建 `/opt/kf-toolchain/bin` 的 57 个符号链接（clang-13/lld-13/llvm-13、aarch64/arm 交叉 binutils、`aarch64-linux-gnu-gcc`） |
| 18:35–18:37 | 清理 apt 缓存/包列表/文档、`/tmp`、解压临时文件；写入 `/etc/kf-env-version`（env-v1）；重建 `/dev` 设备节点；卸载全部 host 挂载并用 `st_dev` 确认 rootfs 干净；首轮 sanity |
| 18:36–18:37 | chroot sanity：clang 13.0.1、LLD 13.0.1、gcc 11.4.0、make/git/bison/flex/bc/perl/python3；aarch64 交叉编译+链接；宿主 gcc；`git ls-remote` 命中 `0647a49c...` |
| 18:38 | 首次打包用 Android toybox tar 失败（`-I 'gzip -9 -n'` 被当作程序路径）；改用 chroot 内 GNU tar + GNU gzip |
| 18:41:39–18:43:37 | chroot 内 `tar --numeric-owner -I "gzip -9 -n"` 打包（118 秒）；得到 220,750,537 B、SHA-256 `937d9064...` |
| 18:43:51–18:43:57 | **全新目录解压验证**（toybox tar，6 秒）+ chroot 工具链/交叉编译验证：通过 |
| 18:46（10:47:25Z） | 创建 release `env-v1` 标签/说明；首次资产上传 18:47:33 开始，回合结束时被终止 |
| 18:51:08Z–18:52:43Z | Lead 补传资产完成；`gh release view`：state=uploaded，size/digest 与本地一致 |
| 18:52 | 在“解压出的全新 rootfs”上重跑 sanity（含 Kconfig host 工具 `conf --listnewconfig` → `CONFIG_KF_TEST`）：`FRESH_SANITY_OK` |
| 18:55 | 确认 release 资产、无上传/编译进程、rootfs 未挂载（`st_dev=64807`） |
| 18:57 | 验证 proto `env-mount.sh`/`kf-chroot.sh`/`env-umount.sh`：st_dev 64807→17/4/19，`/kf` sentinel 生效，幂等，卸载后恢复 64807（`logs/proto-mount-test.log`） |
| 19:05 | 本报告与 `env.json` 完成；rootfs 保持未挂载 |

---

## 4. 环境内容

### 4.1 基础镜像

- 名称：`ubuntu-base-22.04.5-base-arm64.tar.gz`
- 来源：https://cdimage.ubuntu.com/ubuntu-base/releases/22.04.5/release/
- 大小：27,671,306 bytes
- SHA-256：`075d4abd2817a5023ab0a82f5cb314c5ec0aa64a9c0b40fd3154ca3bfdae979f`
- 与 Ubuntu 官方 `SHA256SUMS` 对应行一致（官方清单副本：`logs/ubuntu-SHA256SUMS.txt`）
- 本地副本：`/data/local/tmp/kernelforge/host/downloads/ubuntu-base-22.04.5-base-arm64.tar.gz`

### 4.2 apt 包（202 个）

显式安装（`--no-install-recommends`）：

`clang-13 lld-13 llvm-13 binutils-aarch64-linux-gnu binutils-arm-linux-gnueabi gcc make git libssl-dev libelf-dev bc bison flex python3 perl cpio xz-utils gzip tar ca-certificates curl patch file`

关键版本：

| 包 | 版本 |
|---|---|
| clang-13 | 1:13.0.1-2ubuntu2.2（`Ubuntu clang version 13.0.1-2ubuntu2.2`，Target `aarch64-unknown-linux-gnu`） |
| lld-13 | 1:13.0.1-2ubuntu2.2（`Ubuntu LLD 13.0.1`） |
| llvm-13 | 1:13.0.1-2ubuntu2.2 |
| binutils-aarch64-linux-gnu | 2.38-4ubuntu2.14 |
| binutils-arm-linux-gnueabi | 2.38-4ubuntu2.14 |
| gcc / gcc-11 | 4:11.2.0-1ubuntu1 / 11.4.0-1ubuntu1~22.04.5 |
| make | 4.3-4.1build1 |
| git | 1:2.34.1-1ubuntu1.20 |
| libssl-dev / libelf-dev | 3.0.2-0ubuntu1.31 / 0.186-1ubuntu0.2 |
| bc / bison / flex | 1.07.1-3build1 / 2:3.8.2+dfsg-1ubuntu0.22.04.1 / 2.6.4-8build2 |
| python3 / python3.10 | 3.10.6-1~22.04.1 / 3.10.12-1~22.04.19 |
| perl / cpio / xz-utils | 5.34.0-3ubuntu1.13 / 2.13+dfsg-7ubuntu0.2 / 5.2.5-2ubuntu1.2 |
| gzip / tar | 1.10-4ubuntu4.2 / 1.34+dfsg-1ubuntu0.1.22.04.7 |
| ca-certificates / curl | 20261130ubuntu0.22.04.1 / 7.81.0-1ubuntu1.32 |
| patch / file | 2.7.6-7ubuntu0.22.04.2 / 1:5.41-3ubuntu0.1 |

完整 202 个包清单（含传递依赖）见 `apt-packages.txt`。

**未安装**：
- `g++`：`CONFIG_GCC_PLUGINS` 在已解析的 Chopin 配置中为 `# CONFIG_GCC_PLUGINS is not set`，4.14 Kbuild 的 `HOSTCXX=g++` 无 C++ 宿主工具目标，实际不调用；如后续需要可 `apt-get install -y g++`。
- `arm-linux-gnueabi-gcc`：Chopin 4.14 arm64 树无 `vdso32`，`arch/arm64`/`scripts` 中未发现 `CROSS_COMPILE_ARM32` 使用点；已安装 `binutils-arm-linux-gnueabi` 备用。
- `libncurses-dev`：未安装，`menuconfig` 不可用；`chopin_user_defconfig`、`merge_config.sh`、`olddefconfig`、`scripts/kconfig/conf` 可用并已验证。
- 已清理 apt 缓存/包列表、`/usr/share/doc`、man、临时文件；无 swapfile。

### 4.3 工具链（`/opt/kf-toolchain/bin`，57 个符号链接）

| 组 | 映射（chroot 内绝对路径） |
|---|---|
| LLVM/Clang | `clang`→`/usr/bin/clang-13`、`clang++`、`ld.lld`、`lld`、`llvm-ar/as/nm/objcopy/objdump/strip/readelf/readobj/size/symbolizer/strings/ranlib/cov/profdata/link`、`opt`、`llc`、`lli` |
| aarch64 binutils | `aarch64-linux-gnu-{addr2line,ar,as,c++filt,dwp,elfedit,gprof,ld,ld.bfd,nm,objcopy,objdump,ranlib,readelf,size,strings,strip}`，以及 `aarch64-linux-gnu-gcc`→`gcc-11` |
| arm binutils | `arm-linux-gnueabi-{addr2line,ar,as,c++filt,dwp,elfedit,gprof,ld,ld.bfd,nm,objcopy,objdump,ranlib,readelf,size,strings,strip}`（无 gcc） |

已实测：`clang --version` → 13.0.1；`ld.lld --version` → 13.0.1；`aarch64-linux-gnu-as`；`llvm-ar/objcopy/nm/strip`；`clang --target=aarch64-linux-gnu` 编译 + `ld.lld` 链接产出 aarch64 ELF；宿主 `gcc` 编译并运行成功；Kconfig 宿主工具 `fixdep`/`conf` 构建并运行成功。

**重要差异/风险**：本环境是 **Ubuntu 官方 clang-13（13.0.1-2ubuntu2.2）**，不是之前 `sukisu_plan` 里写的 **proton-clang 13**（`b62936c20dfd8fabd680b8879e2aa0a3cc1b024a`）。SPEC 只要求 clang-13/lld-13，但 Chopin 内核在该 clang 下的编译行为**未经本环境验证**。后端首次真实构建请先试 Ubuntu clang-13；若报错与 clang-13 实现差异相关，再获取 proton-clang（本环境未下载，GitHub 下载速度风险见 §8）。

### 4.4 标记与文件系统

`/etc/kf-env-version`（152 bytes）：

```
env-v1
KernelForge build environment
base=ubuntu-base-22.04.5-base-arm64
toolchain=/opt/kf-toolchain/bin (clang-13 / lld-13 / llvm-13)
built=2026-12-25
```

- `/etc/resolv.conf`：`nameserver 8.8.8.8` / `223.5.5.5` / `1.1.1.1`；`/etc/hosts` 含 localhost。
- `/dev`：`null`(1,3)、`zero`(1,5)、`full`(1,7)、`random`(1,8)、`urandom`(1,9)、`tty`(5,0)、`console`(5,1)；目录 `pts/`、`shm/`。
- `/tmp` 权限 1777；`/kf` 为空挂载点（运行时 bind 到 `host`）；`/mnt`、`/root` 为空；`sbin`/`bin`/`lib` 为 Ubuntu 默认的 `/usr` 合并符号链接。
- 归档不含源码、构建输出、日志、host 内容、proc/sys 内容、swap 文件、apt 缓存。

### 4.5 运行时挂载（必须）

| 目标（rootfs 内） | 来源 | 类型 |
|---|---|---|
| `/dev` | Android `/dev` | bind |
| `/proc` | `proc` | proc |
| `/sys` | `sysfs` | sysfs |
| `/kf` | `/data/local/tmp/kernelforge/host` | bind |

挂载与 chroot 需要 root，必须在 `su -c` 内执行。

---

## 5. 验证结果

| 检查 | 结果 | 证据 |
|---|---|---|
| base 镜像 SHA-256 vs Ubuntu 官方 | **PASS** | `logs/ubuntu-SHA256SUMS.txt`；`075d4abd...` 匹配 |
| chroot 启动 / uid / uname / `/proc` / `/sys` / `/dev` | **PASS** | `logs/env-sanity.log`；uid=0，uname=`4.14.186-build_QY-12.18` |
| clang-13 交叉编译 + `ld.lld` 链接 | **PASS** | `logs/sanity-fresh-rootfs.log`：`ELF 64-bit LSB executable, ARM aarch64` |
| `llvm-ar/objcopy/nm/strip`、`aarch64-linux-gnu-as` | **PASS** | `logs/env-sanity.log` |
| 宿主 gcc 编译运行 | **PASS** | `host_gcc_run_ok`（`logs/sanity-fresh-rootfs.log`） |
| Kconfig 宿主工具（`fixdep`、`conf`）构建 + 运行 | **PASS** | `conf --listnewconfig Kconfig.test` → `CONFIG_KF_TEST`；`FRESH_SANITY_OK`（`logs/sanity-fresh-rootfs.log`） |
| DNS / HTTPS / `git ls-remote` | **PASS** | apt 安装成功；`git ls-remote` 命中 Chopin 仓库 HEAD `0647a49c...`（随后源码被删除） |
| 环境包打包（GNU tar + gzip -9 -n） | **PASS** | `logs/env-tar.log`；rc=0；220,750,537 B；SHA `937d9064...`；10,545 条目；顶层仅 rootfs |
| 解压到**全新目录**（Android toybox tar） | **PASS** | `logs/env-extract-test.log`；rc=0，6 秒；`/dev/null`=char 1,3 root:root 666；`clang` 链接指向 `/usr/bin/clang-13` |
| 解压后 chroot 冒烟 | **PASS** | `logs/env-extract-test.log`：`FRESH_ROOTFS_OK`、clang 13.0.1、LLD 13.0.1、gcc 11.4.0、git 2.34.1、Make 4.3、aarch64 ELF；`FRESH_TEST_DONE` |
| 全新 rootfs 二次 sanity（含 Kconfig） | **PASS** | `logs/sanity-fresh-rootfs.log`：`FRESH_SANITY_OK` |
| 归档不含源/宿主/构建内容 | **PASS** | 条目检查：无 `./data`、`./host`、`./kf/*`、`./mnt/out/*`、`./proc/*`、`./sys/*`、`./tmp/kf-*`（仅 Ubuntu 默认 `/root/.bashrc`、`.profile`） |
| proto 挂载/chroot/卸载 | **PASS** | `logs/proto-mount-test.log`：dev 64807→17、proc→4、sys→19、kf sentinel yes；二次调用幂等；卸载后恢复 64807 |
| GitHub release `env-v1` 资产 | **PASS** | `logs/release-asset.json`；state=uploaded，size=220750537，digest 匹配 |
| **内核编译（chopin 4.14.186 + SukiSU-Nova + SUSFS）** | **NOT_RUN** | 用户取消；本环境未生成 Image.gz / Image.gz-dtb |
| **boot.img 重打包 / magiskboot / 刷机** | **NOT_RUN** | 未写任何 boot 分区或块设备；`boot_a_backup.img` 等旧文件未改动 |

**Kconfig 日志说明**：`logs/env-sanity.log` 里的 `KCONFIG_BUILD_FAIL` 是探针写法问题——`make -C scripts/kconfig conf` 把 kconfig 当独立外部模块，链接缺 `conf_set_all_new_symbols`/`rootmenu` 等（Kbuild 内置目标才带）；改用 Kbuild 的 `make -f scripts/Makefile.build obj=scripts/kconfig scripts/kconfig/conf HOSTCC=gcc srctree=. objtree=.` 重建后成功运行（见 `sanity-fresh-rootfs.log`）。**不是环境缺陷。**

**“解压即用”结论**：环境包解压到全新目录后，无需 apt、无需联网即可 mount + chroot 使用；clang/lld/gcc/make/git/Kconfig 宿主工具和 aarch64 交叉编译均通过。实际构建仍需网络（源码下载、KSU Makefile 的 git/curl 探测等，见 §7）。

---

## 6. 使用方式

### 6.1 安装/解压（App 的 `env-install` 可参考）

```sh
# root 下执行；先校验 SHA-256，再解压到全新 rootfs。不要边挂载边解压。
su -c '
T=/data/local/tmp/kernelforge-env-arm64.tar.gz
W=/data/local/tmp/kernelforge
R=$W/rootfs
[ "$(sha256sum "$T" | cut -d" " -f1)" = "937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35" ] || { echo KF_SHA_BAD; exit 1; }
for m in kf sys proc dev; do umount "$R/$m" 2>/dev/null; done
mkdir -p "$R"
tar --numeric-owner -xzf "$T" -C "$R"
grep -q "^env-v1$" "$R/etc/kf-env-version" && echo KF_ENV_OK
'
```

- 已实测的是**全新目录解压**；若覆盖已有 rootfs，务必先卸载 `rootfs/{dev,proc,sys,kf}`。更稳的做法是解到 `rootfs.new`，校验 marker 后再切换（部署时无并发构建）。
- `--numeric-owner` 必须保留；Android toybox tar 实测能创建 char 设备并保留 root:root。
- 环境包顶层条目是 `./...`，不是 `rootfs/` 前缀。

### 6.2 挂载 + chroot 启动

最小可用（也可直接用已部署的 `/data/local/tmp/kernelforge/host/bin/kf-chroot.sh`）：

```sh
su -c '
W=/data/local/tmp/kernelforge; R=$W/rootfs
mkdir -p $R/dev $R/proc $R/sys $R/kf $W/host
mount --bind /dev $R/dev
mount -t proc proc $R/proc
mount -t sysfs sysfs $R/sys
mount --bind $W/host $R/kf
chroot $R /usr/bin/env -i \
  HOME=/root TERM=xterm LC_ALL=C.UTF-8 \
  PATH=/opt/kf-toolchain/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  /bin/bash -lc "clang --version"
'
```

- **必须 `env -i` + 显式 PATH**：`chroot` 不重置环境，Android `su` 的 PATH 缺 `/usr/bin`，直接 `chroot ... /bin/bash -lc` 会出现命令找不到。
- rootfs 运行时布局：`/kf` = 宿主 `host/`（源码、patch、`ksu.config`、out、日志）；构建产物放在 `/kf/...` 才会落盘到公开目录。
- 每次构建前挂载、解压/打包前卸载（proto 的 `env-mount.sh` / `env-umount.sh`）。
- 原型已部署：`su -c 'sh /data/local/tmp/kernelforge/host/bin/kf-chroot.sh /bin/bash -lc "clang --version"'`；可用 `KF_WORK` 覆盖工作根。

### 6.3 建议的构建环境与命令（供 App 的 `build` 使用；**未在本环境实测**）

沿用 `sukisu_plan/build_chopin_sukisu.sh` 的环境（chroot 内）：

```sh
export ARCH=arm64 SUBARCH=arm64 LC_ALL=C
export PATH=/opt/kf-toolchain/bin:$PATH
export CC=clang
export CLANG_TRIPLE=aarch64-linux-gnu-
export CROSS_COMPILE=/opt/kf-toolchain/bin/aarch64-linux-gnu-
export CROSS_COMPILE_ARM32=/opt/kf-toolchain/bin/arm-linux-gnueabi-
export LD=ld.lld STRIP=llvm-strip AS=llvm-as AR=llvm-ar NM=llvm-nm
export OBJCOPY=llvm-objcopy OBJDUMP=llvm-objdump
export HOSTCC=gcc HOSTCXX=g++
export CONFIG_NO_ERROR_ON_MISMATCH=y
# 可选，与之前脚本一致：export KBUILD_BUILD_HOST=MARKxDEVS KBUILD_BUILD_USER=AbzRaider
```

```sh
make O=out ARCH=arm64 chopin_user_defconfig
bash scripts/kconfig/merge_config.sh -m -O out out/.config <ksu.config>
make O=out ARCH=arm64 olddefconfig
bash verify_chopin_config.sh out/.config    # 若采用 sukisu_plan 的校验脚本
make O=out ARCH=arm64 -j1 CONFIG_NO_ERROR_ON_MISMATCH=y
```

- 产出看 `out/arch/arm64/boot/Image.gz-dtb`（Chopin 默认 `CONFIG_BUILD_ARM64_APPENDED_KERNEL_IMAGE_NAME="Image.gz-dtb"`）；**单独的 `Image.gz` 缺失不一定是失败**。App 侧要求同时产出 `boot.img` + `Image.gz` + SHA，则 `Image.gz` 可能需要额外目标/从 Image.gz-dtb 处理，具体由 App 构建逻辑决定（本环境未验证）。
- `-j1` 为保守推荐：5.63GB RAM + 4GB zram，未加 swapfile；并发构建的内存/耗时**未测**。如试 `-j2`，先加 swap 并监控 OOM。
- 源码 baseline 用 `chopin_user_defconfig` 单独作为 base；不要叠加 stock/ares defconfig。
- 已知构建注意（沿用 `sukisu_plan` 结论）：KSU Makefile 解析时会探测 git/curl，无 `.git` 回退 41000，网络卡住会像编译卡住；`CONFIG_GCC_PLUGINS` 未开，SUSFS inline hook 模式等——这些是 App/构建脚本侧的事，本环境仅提供工具链。
- 工具链风险：Ubuntu clang-13 vs proton-clang 13（见 §4.3）。首次真机构建若失败，优先判断是否 clang 差异；必要时获取 proton-clang 后再试。

---

## 7. 与 App/后端的衔接建议

1. **范围**：后端只做 `status` / `env-install` / `build`（产出 boot.img + Image.gz + SHA 到公开目录）；不做 `kf flash`，不做任何写分区/刷写代码或测试。本环境包、proto 脚本均只挂载/chroot，不触碰块设备。
2. **env 下载与校验**：建议把 env-v1 的 `size=220750537` 和 `sha256=937d9064...` 固定进 App；从 release asset URL 下载后先校验再解压。GitHub download 速度未实测（上传已完成）；建议支持断点/重试或镜像。
3. **env-install**：校验 SHA → 卸载旧挂载 → 解压到全新 `rootfs`（或 `rootfs.new` 后切换）→ 校验 marker 第一行 `env-v1`；解压时保留 `--numeric-owner`。
4. **root**：mount/chroot 必须经 `su`；`env-mount` 每次构建前调用（`su` 命名空间内挂载可能消失），解压/打包前 `env-umount`。
5. **挂载检测**：不要只信 `mountinfo`（`/proc`、`/sys` 曾出现已挂载但 mountinfo 不可见）；proto 用 st_dev（rootfs=64807，/dev=17，/proc=4，/sys=19）与 `/kf` sentinel（`host/.kf-mounted` ↔ `rootfs/kf/.kf-mounted`）。这些数值是这台 chopin 的；其他设备/分区布局可能不同，App 应按实际 `stat -c %d` 探测或用 sentinel。
6. **chroot 环境**：固定 `env -i`、PATH、`LC_ALL=C.UTF-8`、HOME=/root；缺 PATH 会全命令失败。
7. **源码/输出位置**：源码、patch、`ksu.config`、`out/`、日志都放 `host/`，chroot 内经 `/kf` 访问；env 包内没有源码。
8. **构建并发**：先 `-j1`；记录真实构建耗时与内存峰值后再调整。
9. **env 版本**：App 状态里展示 `/etc/kf-env-version`；环境变化（加 g++/proton-clang/换 base 等）升 `env-v2` 并发布新 release。
10. **刷写**：按用户要求不实现、不测试。环境包和 rootfs 里没有刷写脚本、没有分区路径、没有 magiskboot 调用。

---

## 8. 已知问题与注意事项

1. **Ubuntu clang-13 ≠ proton-clang 13**：未做内核编译验证；这是 env-v1 最大的未验证风险。
2. **未做内核编译/boot 重打包**：用户取消；环境中没有 Image.gz / Image.gz-dtb / boot.img。`/storage/emulated/0/Download/chopin-sukisu-nova-susfs/` 下的旧 `Image.gz`、`Image.gz-dtb`、`boot.img` 是更早 Codespace 产物，不是 env-v1 产出，未改动。
3. **GitHub 克隆慢**：约 30KB/s，4 分钟约 10MB（`logs/github-clone-aborted.log` 记录中止的克隆）；App 获取源码需容忍慢速/断线或使用镜像。release 资产上传约 2 分钟完成；**下载速度未测**。
4. **toybox tar 限制**：`-I 'gzip -9 -n'` 会被当成程序路径而失败；env 打包改用 chroot 内 GNU tar/gzip。主机 toybox gzip 不支持 `-t`；校验请用 SHA-256 + 解压验证。
5. **mountinfo 不可靠**：`/proc`、`/sys` 曾已挂载但 mountinfo 不可见；用 st_dev。`su` 调用共享挂载命名空间；进程/会话被杀后挂载可能消失（观察到过一次）；不要假设挂载会一直存在。
6. **解压前先卸载** `/dev`、`/proc`、`/sys`、`/kf`；否则可能覆盖/冲突。已测的是全新目录解压，不是活 rootfs 上覆盖。
7. **未安装 g++ / arm-linux-gnueabi-gcc / libncurses-dev**：分别因 GCC_PLUGINS 关闭、无 vdso32/ARM32 需求、未做 menuconfig。若后续需要，`apt-get install -y`。
8. **locale/文档被裁剪**：`LC_ALL=C.UTF-8`/`C` 可用；无 man；apt 缓存/包列表已清，chroot 内再次 apt 需先 `apt-get update`。
9. **DNS 静态写死**：`/etc/resolv.conf` = 8.8.8.8/223.5.5.5/1.1.1.1；若网络环境限制，改 resolv.conf 或由 App 注入。chroot 网络已测可用。
10. **`/dev` 是 bind 挂载**，不包含 Android `/dev/pts` 子挂载；非交互式构建无需 PTY（已用 `bash -lc` 验证）。
11. **无额外 swapfile**：zram 4GB；基线 MemAvailable 约 0.96–1.19GB。构建并发未测，`-j1` 保守起步。
12. **`env-sanity.log` 中 KCONFIG_BUILD_FAIL 为探针写法问题**（见 §5 说明），不是环境问题。
13. **env 包与环境源目录**：本地 rootfs 与 tar 留在 `/data/local/tmp`；rootfs 已卸载（st_dev=64807），无后台上传/编译进程。`host/src` 为空（源码已删）。
14. **环境包文件权限**：压缩包 644 root:root；解压后保留 root:root 属主，App 必须以 root 解压/使用。
15. **发布资产**：第一次 envbuilder 上传被中断，由 Lead 补传；后续若更新资产请同步更新本报告/env.json 的 size/SHA。release 资产是构建机器上生成的那份文件，digest 与本地一致。

---

## 9. 未完成 / 下一步（由 Lead/App 负责）

- [ ] App/`build` 用 Ubuntu clang-13 在真机上跑一次真实 Chopin 4.14.186 + SukiSU-Nova + SUSFS 构建；若失败，判断是否需 proton-clang 13。
- [ ] 验证 `boot.img` 重打包（`Image.gz` + `Image.gz-dtb` + boot 原镜像）与产出 `boot.img` + `Image.gz` + SHA 的格式/路径（App 侧）；**不实现、不测试刷写**。
- [ ] 实测构建耗时、内存峰值、并发度；决定是否 `-j2`/加 swap。
- [ ] 实现 App 侧 env 下载/校验/`env-install`/`status`；如需 `menuconfig` 或 C++ 宿主工具，制作 `env-v2`（g++/libncurses-dev 等）。
- [ ] 若需要源码镜像/加速下载，作为 App 构建流程的独立事项（本环境已明确不下载源码）。
- [ ] 将 `backend/env/env.json` 的 env-v1 常量（size/SHA/URL）接入 App；新环境时更新。

---

## 10. 证据文件（均在 `backend/env/`）

| 文件 | 内容 |
|---|---|
| `env.json` | 机器可读元数据（工具链、挂载、chroot 命令、build 建议、验证状态） |
| `REPORT.md` | 本报告 |
| `apt-packages.txt` | 202 个已安装包的完整列表（`dpkg-query`） |
| `release-notes-env-v1.md` | GitHub release env-v1 说明 |
| `proto/README.md` | 原型脚本说明/状态 |
| `proto/env-mount.sh` | 幂等挂载（st_dev + `/kf` sentinel） |
| `proto/env-umount.sh` | 卸载 rootfs 下四个挂载点 |
| `proto/kf-chroot.sh` | 挂载 + `chroot` + `env -i` 启动封装 |
| `proto/make-toolchain.sh` | `/opt/kf-toolchain/bin` 57 个符号链接的创建脚本 |
| `proto/apt-install.sh` | 实际使用的 apt 安装脚本（202 包） |
| `proto/clone-source.sh` | 已废弃的源码克隆原型（未用于最终环境） |
| `logs/apt-install.log` | apt 安装全日志（18:02:45–18:09:05） |
| `logs/apt-packages.txt` | apt 包列表副本 |
| `logs/env-sanity.log` | 首轮 sanity（含 Kconfig 探针失败记录，见 §5 说明） |
| `logs/env-tar.log` | GNU tar/gzip 打包日志（大小、SHA、起止时间） |
| `logs/env-extract-test.log` | 全新目录解压 + chroot 冒烟（toybox tar） |
| `logs/sanity-fresh-rootfs.log` | 解压后全新 rootfs 的交叉编译/宿主 gcc/Kconfig 验证 |
| `logs/proto-mount-test.log` | proto 挂载/幂等/chroot/卸载测试 |
| `logs/ubuntu-SHA256SUMS.txt` | Ubuntu 官方 22.04.5 SHA256SUMS |
| `logs/release-asset.json` | `gh release view env-v1` 的资产元数据（size/digest/state/时间） |
| `logs/github-clone-aborted.log` | 已中止的 Chopin 源码克隆日志（GitHub ~30KB/s 证据） |

关键 SHA/大小（再次列出）：

- 环境包：`937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35`，220,750,537 bytes
- 基础镜像：`075d4abd2817a5023ab0a82f5cb314c5ec0aa64a9c0b40fd3154ca3bfdae979f`，27,671,306 bytes
- release：https://github.com/zyuccb/kernelforge/releases/tag/env-v1
- 资产：https://github.com/zyuccb/kernelforge/releases/download/env-v1/kernelforge-env-arm64.tar.gz

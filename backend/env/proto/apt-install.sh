#!/system/bin/sh
# Prototype: install KernelForge build dependencies into the Ubuntu 22.04 arm64 rootfs.
# Run as root: su -c 'sh .../apt-install.sh'
set -e
W=/data/local/tmp/kernelforge
LOG=$W/host/logs/apt-install.log
mkdir -p "$W/host/logs"
: > "$LOG"
CHROOT_ENV="HOME=/root TERM=xterm DEBIAN_FRONTEND=noninteractive PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8"
exec > "$LOG" 2>&1
echo "== apt install $(date -Iseconds 2>/dev/null || date) =="
chroot "$W/rootfs" /usr/bin/env -i $CHROOT_ENV /bin/bash -c '
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  clang-13 lld-13 llvm-13 \
  binutils-aarch64-linux-gnu binutils-arm-linux-gnueabi \
  gcc make git libssl-dev libelf-dev bc bison flex python3 perl \
  cpio xz-utils gzip tar ca-certificates curl patch file
echo "INSTALL_DONE"
clang-13 --version | head -2
ld.lld-13 --version
aarch64-linux-gnu-ld --version | head -1
aarch64-linux-gnu-gcc --version | head -1
arm-linux-gnueabi-ld --version | head -1
git --version
gcc --version | head -1
'
echo "== done $(date -Iseconds 2>/dev/null || date) =="

#!/system/bin/sh
# Prototype: run a command inside the KernelForge Ubuntu 22.04 arm64 chroot.
# Must run as root (su). Mounts runtime filesystems first (idempotent).
#
#   kf-chroot.sh [--no-mount] /bin/bash -lc 'clang --version'
#   kf-chroot.sh --no-mount sh /sanity/sanity.sh
#
# NOTE: chroot(8) does not reset the environment. The Android su shell's PATH
# does not contain /usr/bin, so always replace the environment (env -i) and
# pass an explicit PATH. Otherwise every command inside fails with
# "command not found".
set -e
W=${KF_WORK:-/data/local/tmp/kernelforge}
R=$W/rootfs
if [ "$1" = "--no-mount" ]; then
    shift
else
    sh "$W/host/bin/env-mount.sh"
fi
exec chroot "$R" /usr/bin/env -i \
    HOME=/root TERM=xterm LC_ALL=C.UTF-8 \
    PATH=/opt/kf-toolchain/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    "$@"

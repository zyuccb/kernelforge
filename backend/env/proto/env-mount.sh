#!/system/bin/sh
# Prototype: mount the runtime filesystems needed by the KernelForge chroot.
# Must run as root (su). Safe to call on every kf build invocation.
#
#   /dev  <- bind of Android /dev   (null/zero/urandom etc.)
#   /proc <- proc
#   /sys  <- sysfs
#   /kf   <- bind of $W/host  (kernel source, patches, output, logs)
#
# Mount detection: on this device Android's toybox `mount` can succeed while
# the /proc and /sys mounts are NOT listed in /proc/self/mountinfo, so
# mountinfo is NOT a reliable check. Instead compare st_dev values (rootfs
# /data = 64807, /dev = 17, /proc = 4, /sys = 19 on chopin) and, for the
# /kf bind (source and target both on /data, same st_dev), use a sentinel
# file .kf-mounted in $W/host: it is visible at $R/kf/.kf-mounted iff the
# bind mount is active. This makes the script idempotent without stacking
# duplicate mounts, and also unnecessary when called on every build.
set -e
W=${KF_WORK:-/data/local/tmp/kernelforge}
R=$W/rootfs

[ -d "$R/etc" ] || { echo "KF_MOUNT_ERROR=rootfs_missing:$R" >&2; exit 1; }
mkdir -p "$R/dev" "$R/proc" "$R/sys" "$R/kf" "$W/host"

if [ "$(stat -c %d "$R/dev")" != "$(stat -c %d /dev)" ]; then
    mount --bind /dev "$R/dev" || { echo "KF_MOUNT_ERROR=dev" >&2; exit 1; }
fi
if [ "$(stat -c %d "$R/proc")" != "$(stat -c %d /proc)" ]; then
    mount -t proc proc "$R/proc" || { echo "KF_MOUNT_ERROR=proc" >&2; exit 1; }
fi
if [ "$(stat -c %d "$R/sys")" != "$(stat -c %d /sys)" ]; then
    mount -t sysfs sysfs "$R/sys" || { echo "KF_MOUNT_ERROR=sys" >&2; exit 1; }
fi

# /kf: sentinel check (both ends live on /data, st_dev cannot distinguish).
if [ ! -e "$R/kf/.kf-mounted" ]; then
    : > "$W/host/.kf-mounted"
    mount --bind "$W/host" "$R/kf" || { echo "KF_MOUNT_ERROR=kf" >&2; exit 1; }
fi

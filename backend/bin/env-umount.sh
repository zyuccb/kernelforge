#!/system/bin/sh
# Prototype: unmount runtime filesystems under the KernelForge rootfs.
# Run before env extraction/packaging, or after a build. Ignore "not mounted".
W=${KF_WORK:-/data/local/tmp/kernelforge}
R=$W/rootfs
for m in kf sys proc dev; do
    umount "$R/$m" 2>/dev/null || true
done

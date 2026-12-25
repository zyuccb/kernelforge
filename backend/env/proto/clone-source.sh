#!/system/bin/sh
# Prototype: shallow-clone Chopin kernel at pinned commit into /kf/src/chopin.
# Run as root: su -c 'sh .../clone-source.sh'
set -e
W=/data/local/tmp/kernelforge
REV=0647a49c9557faa92b90c4ae188587787226be9e
REPO=https://github.com/ChopinKernels/android_kernel_chopin_android_T.git
LOG=$W/host/logs/clone-source.log
mkdir -p "$W/host/logs" "$W/host/src"
: > "$LOG"
exec > "$LOG" 2>&1
echo "== clone $(date -Iseconds 2>/dev/null || date) =="
chroot "$W/rootfs" /usr/bin/env -i HOME=/root TERM=xterm PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8 /bin/bash -c "
set -e
cd /kf/src
rm -rf chopin
git -c http.version=HTTP/1.1 clone --depth 1 --branch T --progress '$REPO' chopin
cd chopin
HEAD=\$(git rev-parse HEAD)
echo HEAD=\$HEAD
if [ \"\$HEAD\" != '$REV' ]; then
  echo 'HEAD differs; fetching pinned commit'
  git fetch --depth 1 origin '$REV'
  git checkout --detach '$REV'
fi
git rev-parse HEAD
git status --porcelain
git log -1 --format='%H %ad %s' --date=iso
du -sh .git
"
echo "== done $(date -Iseconds 2>/dev/null || date) =="

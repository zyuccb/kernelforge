#!/usr/bin/env bash
# env-v1 validation build: official KernelSU v0.9.5 (kprobes mode) on Chopin
# 4.14.186, Image.gz + modules only (dtbs deliberately skipped).
#
# Thin mirror of the official branch in backend/bin/kf-inner:
#   defconfig -> official ksu.config -> olddefconfig -> verify config ->
#   make Image.gz modules.
#
# Run INSIDE the env-v1 Ubuntu chroot as root. It uses the prepared tree at
# /kf/src/official-envtest and writes only under /kf/out/official-envtest.
#
# Usage: build_chopin_official_imgonly.sh [tree] [toolchain] [jobs]
# Env overrides: OUT, LOG, JOBS, KBUILD_BUILD_USER, KBUILD_BUILD_HOST.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
KSU_CONFIG="$ROOT/ksu.config"
TREE="${1:-/kf/src/official-envtest}"
TOOLCHAIN="${2:-/opt/kf-toolchain}"
JOBS="${3:-${JOBS:-1}}"
OUT="${OUT:-/kf/out/official-envtest/out}"
LOG="${LOG:-/kf/out/official-envtest/build-official.log}"

say() { printf '[official-envtest] %s\n' "$*"; }
die() { printf '[official-envtest][ERROR] %s\n' "$*" >&2; exit 1; }
on_exit() {
    local rc=$?
    if [ "$rc" -ne 0 ]; then
        printf '[official-envtest][ERROR] build failed (rc=%s); see %s\n' "$rc" "$LOG" >&2
    fi
}
trap on_exit EXIT

[ -x "$TOOLCHAIN/bin/clang" ] || die "missing executable $TOOLCHAIN/bin/clang"
[ -f "$KSU_CONFIG" ] || die "missing $KSU_CONFIG"
[ -d "$TREE" ] || die "missing source tree $TREE"
cd "$TREE"

# ---- preconditions (must match kf-inner's official integration) -------------
[ -f drivers/kernelsu/Kconfig ] || die "drivers/kernelsu/Kconfig missing"
[ -f drivers/kernelsu/Makefile ] || die "drivers/kernelsu/Makefile missing"
[ -f drivers/kernelsu/core_hook.c ] || die "drivers/kernelsu/core_hook.c missing"
grep -qF 'source "drivers/kernelsu/Kconfig"' drivers/Kconfig || die "drivers/Kconfig not wired"
grep -qF 'obj-$(CONFIG_KSU) += kernelsu/' drivers/Makefile || die "drivers/Makefile not wired"
grep -qF 'KSU_VERSION := 11872' drivers/kernelsu/Makefile || die "KSU_VERSION is not 11872"
[ -f arch/arm64/configs/chopin_user_defconfig ] || die "not a Chopin source tree"
[ -f kernel/gen_kheaders.sh ] || die "kernel/gen_kheaders.sh missing"
[ -f arch/arm64/kernel/hwconf_manager.c ] || die "arch/arm64/kernel/hwconf_manager.c missing"

# common env-v1 fixes must be present
grep -qF 'static char *hw_item_dump(void)' arch/arm64/kernel/hwconf_manager.c \
    || die "common fix 01 (hwconf strict-prototypes) missing"
grep -qE '^cpio=.*(\$\{KBUILD_CPIO:-|/usr/bin/cpio)' kernel/gen_kheaders.sh \
    || die "common fix 02 (gen_kheaders cpio) missing"
# this must be the official/kprobes path, not SukiSU inline hooks
if grep -qF 'ksu_handle_execveat_sucompat' fs/exec.c; then
    die "official validation tree has SukiSU inline hooks in fs/exec.c"
fi
[ ! -e fs/susfs.c ] || die "official validation tree unexpectedly contains SUSFS"

# ---- build environment (identical to kf-inner / env-v1 SukiSU validation) ---
export ARCH=arm64
export SUBARCH=arm64
export LC_ALL=C
export PATH="$TOOLCHAIN/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export CC=clang
export CLANG_TRIPLE=aarch64-linux-gnu-
export CROSS_COMPILE="$TOOLCHAIN/bin/aarch64-linux-gnu-"
export CROSS_COMPILE_ARM32="$TOOLCHAIN/bin/arm-linux-gnueabi-"
export LD=ld.lld
export STRIP=llvm-strip
export AS=llvm-as
export AR=llvm-ar
export NM=llvm-nm
export OBJCOPY=llvm-objcopy
export OBJDUMP=llvm-objdump
export KBUILD_BUILD_USER="${KBUILD_BUILD_USER:-KernelForge}"
export KBUILD_BUILD_HOST="${KBUILD_BUILD_HOST:-kernelforge}"
export GIT_TERMINAL_PROMPT=0

mkdir -p "$OUT" "$(dirname "$LOG")"
: > "$LOG"

start_epoch="$(date +%s)"

say "started $(date -u +%FT%TZ)"
say "tree=$TREE"
say "out=$OUT"
say "log=$LOG"
say "clang=$("$TOOLCHAIN/bin/clang" --version | head -n 1)"
say "jobs=$JOBS build_user=$KBUILD_BUILD_USER build_host=$KBUILD_BUILD_HOST"

run_logged() {
    { "$@"; } 2>&1 | tee -a "$LOG"
}

{
    echo "== official KernelSU v0.9.5 env-v1 validation build =="
    echo "started_utc=$(date -u +%FT%TZ)"
    echo "tree=$TREE"
    echo "toolchain=$TOOLCHAIN"
    echo "clang=$("$TOOLCHAIN/bin/clang" --version | head -n 1)"
    echo "out=$OUT"
    echo "jobs=$JOBS"
    echo "build_user=$KBUILD_BUILD_USER build_host=$KBUILD_BUILD_HOST"
    echo "target=Image.gz modules (dtbs skipped)"
    echo "manager=official KernelSU v0.9.5 (KSU_VERSION 11872, kprobes mode)"
    echo "ksu_config=$KSU_CONFIG"
} >> "$LOG"

# ---- 1. defconfig + official ksu fragment + olddefconfig --------------------
say "== chopin_user_defconfig =="
run_logged make O="$OUT" ARCH=arm64 chopin_user_defconfig

say "== merge official ksu.config =="
run_logged bash scripts/kconfig/merge_config.sh -m -O "$OUT" "$OUT/.config" "$KSU_CONFIG"

say "== olddefconfig =="
run_logged make O="$OUT" ARCH=arm64 olddefconfig

[ -f "$OUT/.config" ] || die "olddefconfig did not produce $OUT/.config"

# ---- 2. verify the resulting config (same required symbols as kf-inner) -----
for sym in CONFIG_KSU CONFIG_KPROBES CONFIG_MODULES CONFIG_KALLSYMS \
           CONFIG_OVERLAY_FS CONFIG_SECURITY_SELINUX; do
    if grep -qE "^${sym}=y$" "$OUT/.config"; then
        say "config: ${sym}=y"
    else
        die "required config not enabled: ${sym}=y"
    fi
done
if grep -qE '^CONFIG_KPROBE_EVENTS=y$' "$OUT/.config"; then
    say "config: CONFIG_KPROBE_EVENTS=y"
else
    say "WARN: CONFIG_KPROBE_EVENTS is not y (KSU itself depends on KPROBES; continuing)"
fi
if grep -qE '^CONFIG_KSU_DEBUG=y$' "$OUT/.config"; then
    die "CONFIG_KSU_DEBUG must not be enabled"
fi
say "KSU-relevant final config:"
grep -E '^CONFIG_(KSU|KPROBES|KPROBE_EVENTS|KALLSYMS|MODULES|OVERLAY_FS|SECURITY_SELINUX)' \
    "$OUT/.config" | tee -a "$LOG" || true

# ---- 3. build Image.gz + modules --------------------------------------------
say "== build: make O=$OUT ARCH=arm64 -j$JOBS CONFIG_NO_ERROR_ON_MISMATCH=y Image.gz modules =="
if ! run_logged make O="$OUT" ARCH=arm64 -j"$JOBS" CONFIG_NO_ERROR_ON_MISMATCH=y Image.gz modules; then
    die "official KernelSU Image.gz/modules build failed"
fi

ART="$OUT/arch/arm64/boot/Image.gz"
[ -f "$ART" ] || die "build finished but $ART is missing"
gzip -t "$ART" || die "$ART is not a valid gzip file"
SHA="$(sha256sum "$ART" | awk '{print $1}')"
SIZE="$(stat -c %s "$ART")"

end_epoch="$(date +%s)"
{
    echo ""
    echo "== result =="
    echo "BUILD_OK=1"
    echo "finished_utc=$(date -u +%FT%TZ)"
    echo "elapsed_sec=$((end_epoch - start_epoch))"
    echo "image=$ART"
    echo "image_bytes=$SIZE"
    echo "image_sha256=$SHA"
    echo "modules_dir=$OUT"
} | tee -a "$LOG"

say "Build OK: $ART ($SIZE bytes)"
say "SHA-256: $SHA"
say "Elapsed: $((end_epoch - start_epoch)) s"

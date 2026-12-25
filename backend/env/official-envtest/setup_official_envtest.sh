#!/usr/bin/env bash
# Prepare a fresh Chopin 4.14.186 source tree for the official KernelSU v0.9.5
# env-v1 validation build. This script DOES NOT run make (config generation and
# compilation are started separately, only after the lead says go).
#
# Run INSIDE the env-v1 Ubuntu chroot as root.
# It only writes:
#   /kf/src/official-envtest   (fresh source + integration + common fixes)
#   /kf/tools/official-envtest/ksu.config (copy of the official fragment)
#   /kf/out/official-envtest/prep-summary.txt
# It reads but never modifies /kf/patches, /kf/bin, /kf/config.env or the rootfs.
set -euo pipefail

EXPECTED_SRC_SHA256=1b7cf89608b2e15d234f72b3dd7bfdd71a99a7fed249cd230ae2501f465a6fec
TREE=/kf/src/official-envtest
OUT=/kf/out/official-envtest
TOOLS=/kf/tools/official-envtest
SRC_TAR=/kf/downloads/chopin-4.14.186-pure-src.tar.gz
KSU_SRC=/kf/patches/official/kernelsu
KSU_FRAG=/kf/patches/official/ksu.config
COMMON=/kf/patches/common

say() { printf '[prep] %s\n' "$*"; }
die() { printf '[prep][ERROR] %s\n' "$*" >&2; exit 1; }

say "started $(date -u +%FT%TZ)"
[ "$(id -u)" = "0" ] || die "must run as root inside the env-v1 chroot"
for f in "$SRC_TAR" "$KSU_SRC/Kconfig" "$KSU_SRC/Makefile" "$KSU_FRAG" \
         "$COMMON/01_hwconf_manager_prototype.patch" \
         "$COMMON/02_gen_kheaders_cpio.patch"; do
    [ -f "$f" ] || die "required input missing: $f"
done
[ -d "$TREE" ] || die "missing target directory: $TREE"
[ -x /opt/kf-toolchain/bin/clang ] || die "missing env-v1 toolchain"
[ -d "$COMMON" ] || die "missing $COMMON"

got="$(sha256sum "$SRC_TAR" | awk '{print $1}')"
[ "$got" = "$EXPECTED_SRC_SHA256" ] || die "source tarball SHA-256 mismatch: $got"
say "source tarball SHA-256 OK: $got"

mkdir -p "$OUT" "$TOOLS"
if [ -n "$(ls -A "$TREE")" ]; then
    die "$TREE is not empty; refuse to prepare over an existing tree"
fi
[ ! -e "$TREE/.git" ] || die "unexpected .git in fresh tree"

say "extracting clean pinned Chopin source (215 MB -> ~1.2 GB), no network"
tar -xzf "$SRC_TAR" -C "$TREE" --strip-components=1 --numeric-owner
for f in "$TREE/Makefile" \
         "$TREE/arch/arm64/configs/chopin_user_defconfig" \
         "$TREE/kernel/gen_kheaders.sh" \
         "$TREE/arch/arm64/kernel/hwconf_manager.c" \
         "$TREE/drivers/Kconfig" \
         "$TREE/drivers/Makefile"; do
    [ -f "$f" ] || die "extracted tree is incomplete: missing $f"
done
[ ! -e "$TREE/drivers/kernelsu" ] || die "source tree is not clean: drivers/kernelsu exists"
say "source extracted; kernel version lines: $(sed -n '1,4p' "$TREE/Makefile" | tr '\n' ' ')"

cd "$TREE"
if grep -qF 'drivers/kernelsu/Kconfig' drivers/Kconfig; then
    die "drivers/Kconfig is not a clean baseline"
fi
if grep -qF 'obj-$(CONFIG_KSU) += kernelsu/' drivers/Makefile; then
    die "drivers/Makefile is not a clean baseline"
fi
[ "$(tail -n 1 drivers/Kconfig)" = "endmenu" ] || die "drivers/Kconfig does not end with endmenu"

# ---- official KernelSU v0.9.5 integration (same steps as kf-inner) ----------
say "integrating official KernelSU v0.9.5 (kprobes mode) into drivers/kernelsu"
cp -a "$KSU_SRC" drivers/kernelsu
printf '\nobj-$(CONFIG_KSU) += kernelsu/\n' >> drivers/Makefile
sed -i '$i source "drivers/kernelsu/Kconfig"' drivers/Kconfig
cp -f "$KSU_FRAG" "$TOOLS/ksu.config"

[ -f drivers/kernelsu/Kconfig ] || die "KernelSU Kconfig missing"
[ -f drivers/kernelsu/Makefile ] || die "KernelSU Makefile missing"
[ -f drivers/kernelsu/core_hook.c ] || die "KernelSU core_hook.c missing"
[ -f drivers/kernelsu/sucompat.c ] || die "KernelSU sucompat.c missing"
grep -qF 'KSU_VERSION := 11872' drivers/kernelsu/Makefile || die "KSU_VERSION is not pinned to 11872"
grep -qF 'source "drivers/kernelsu/Kconfig"' drivers/Kconfig || die "drivers/Kconfig wiring failed"
grep -qF 'obj-$(CONFIG_KSU) += kernelsu/' drivers/Makefile || die "drivers/Makefile wiring failed"
[ "$(tail -n 1 drivers/Kconfig)" = "endmenu" ] || die "drivers/Kconfig wiring changed its last line"
say "KSU integration wired: drivers/kernelsu ($(find drivers/kernelsu -type f | wc -l) files)"

# ---- env-v1 common fixes (01 hwconf strict-prototypes, 02 cpio path) --------
for p in "$COMMON/01_hwconf_manager_prototype.patch" \
         "$COMMON/02_gen_kheaders_cpio.patch"; do
    say "applying $(basename "$p")"
    git apply --check --whitespace=nowarn "$p" || die "patch check failed: $(basename "$p")"
    git apply --whitespace=nowarn "$p" || die "patch apply failed: $(basename "$p")"
done

grep -qF 'static char *hw_item_dump(void)' arch/arm64/kernel/hwconf_manager.c \
    || die "common fix 01 did not take effect"
grep -qE '^cpio=.*(\$\{KBUILD_CPIO:-|/usr/bin/cpio)' kernel/gen_kheaders.sh \
    || die "common fix 02 did not take effect"
git apply --reverse --check --whitespace=nowarn "$COMMON/01_hwconf_manager_prototype.patch" \
    || die "reverse-check failed for common fix 01"
git apply --reverse --check --whitespace=nowarn "$COMMON/02_gen_kheaders_cpio.patch" \
    || die "reverse-check failed for common fix 02"
say "common fixes 01/02 verified"

# Confirm this is the kprobes/official path, not the SukiSU inline-hook path.
if grep -qF 'ksu_handle_execveat_sucompat' fs/exec.c; then
    die "unexpected SukiSU inline hook in fs/exec.c"
fi
[ ! -e fs/susfs.c ] || die "unexpected SUSFS file in official tree"

# Save exact provenance and make sure no make has run.
{
    echo "prepared_utc=$(date -u +%FT%TZ)"
    echo "source_tarball=$SRC_TAR"
    echo "source_sha256=$got"
    echo "source_commit=0647a49c9557faa92b90c4ae188587787226be9e"
    echo "tree=$TREE"
    echo "manager=official KernelSU v0.9.5 (KSU_VERSION 11872, kprobes mode)"
    echo "ksu_driver_source=$KSU_SRC"
    echo "ksu_config=$TOOLS/ksu.config"
    echo "common_fixes=01_hwconf_manager_prototype.patch 02_gen_kheaders_cpio.patch"
    echo "driver_files=$(find drivers/kernelsu -type f | wc -l)"
    echo "tree_bytes=$(du -sb . | awk '{print $1}')"
    echo "make_run=NO"
} > "$OUT/prep-summary.txt"
cat "$OUT/prep-summary.txt"
say "PREP_OK (no make executed, no build started)"

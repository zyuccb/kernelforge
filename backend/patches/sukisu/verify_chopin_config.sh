#!/usr/bin/env bash
# Verify the final Chopin .config for the locked SukiSU-Nova configuration:
#   KSU=y, KSU_SUSFS=y, KSU_SUSFS_INLINE_HOOK=y, KSU_LSM_SECURITY_HOOKS=y,
#   KPM=n, TAMPER=n, SELINUX=y, KALLSYMS=y, MODULES=y.
#
# Usage: ./verify_chopin_config.sh /path/to/out/.config
set -euo pipefail

[ "$#" -eq 1 ] || { echo "usage: $0 /path/to/out/.config" >&2; exit 2; }
C="$1"
[ -f "$C" ] || { echo "ERROR: no such config: $C" >&2; exit 2; }

fail=0
req() {
    if grep -qE "$1" "$C"; then
        printf 'OK    %s\n' "$2"
    else
        printf 'FAIL  %s  (expected /%s/)\n' "$2" "$1" >&2
        fail=1
    fi
}
forbid() {
    if grep -qE "$1" "$C"; then
        printf 'FAIL  %s  (forbidden /%s/ found)\n' "$2" "$1" >&2
        fail=1
    else
        printf 'OK    %s (not set)\n' "$2"
    fi
}
note() { printf 'INFO  %s\n' "$*"; }

echo "Verifying $C"

req '^CONFIG_KSU=y$' 'CONFIG_KSU=y'
req '^CONFIG_KSU_LSM_SECURITY_HOOKS=y$' 'CONFIG_KSU_LSM_SECURITY_HOOKS=y'
req '^CONFIG_SECURITY_SELINUX=y$' 'CONFIG_SECURITY_SELINUX=y'
req '^CONFIG_KALLSYMS=y$' 'CONFIG_KALLSYMS=y'
req '^CONFIG_MODULES=y$' 'CONFIG_MODULES=y'
req '^# CONFIG_KPM is not set$' '# CONFIG_KPM is not set'

# Every SUSFS feature in the locked overlay must be present and enabled.
for sym in \
    KSU_SUSFS \
    KSU_SUSFS_INLINE_HOOK \
    KSU_SUSFS_SUS_PATH \
    KSU_SUSFS_SUS_MOUNT \
    KSU_SUSFS_SUS_KSTAT \
    KSU_SUSFS_SPOOF_UNAME \
    KSU_SUSFS_ENABLE_LOG \
    KSU_SUSFS_HIDE_KSU_SUSFS_SYMBOLS \
    KSU_SUSFS_SPOOF_CMDLINE_OR_BOOTCONFIG \
    KSU_SUSFS_OPEN_REDIRECT \
    KSU_SUSFS_SUS_MAP \
    KSU_SUSFS_PRIORITY_UID_FILTER
do
    req "^CONFIG_${sym}=y$" "CONFIG_${sym}=y"
done

# SUSFS and TAMPER/ARM64-branch-link are mutually exclusive in KSU's Kconfig.
# With SUSFS=y both symbols have visibility 0 and are normally omitted from
# .config entirely; either "not set" or absent is acceptable, =y is not.
forbid '^CONFIG_KSU_TAMPER_SYSCALL_TABLE=y$' 'CONFIG_KSU_TAMPER_SYSCALL_TABLE'
forbid '^CONFIG_KSU_HACK_ARM64_BRANCH_LINK=y$' 'CONFIG_KSU_HACK_ARM64_BRANCH_LINK'
forbid '^CONFIG_KPM=y$' 'CONFIG_KPM'

# Context / board facts (not hard failures).
if grep -qE '^# CONFIG_JUMP_LABEL is not set$' "$C"; then
    note 'CONFIG_JUMP_LABEL is not set (expected on chopin; static keys still compile)'
else
    note 'CONFIG_JUMP_LABEL is not "not set"; check board config if unexpected'
fi
if grep -qE '^# CONFIG_KALLSYMS_ALL is not set$' "$C"; then
    note 'CONFIG_KALLSYMS_ALL is not set (expected with KPM off)'
fi
if grep -qE '^CONFIG_KSU_TAMPER_SYSCALL_TABLE=' "$C"; then
    note 'TAMPER line present; must not be =y (checked above)'
else
    note 'TAMPER symbol absent from .config (visibility 0 under SUSFS)'
fi
if grep -qE '^CONFIG_KSU_HACK_ARM64_BRANCH_LINK=' "$C"; then
    note 'HACK_ARM64_BRANCH_LINK line present; must not be =y (checked above)'
else
    note 'HACK_ARM64_BRANCH_LINK symbol absent from .config (visibility 0 under SUSFS)'
fi

if [ "$fail" -ne 0 ]; then
    echo "RESULT: FAIL" >&2
    exit 1
fi
echo "RESULT: PASS"

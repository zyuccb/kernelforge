#!/system/bin/sh
# Prototype: create /opt/kf-toolchain/bin inside the KernelForge rootfs.
# Run as root. Re-runnable.
# Maps Ubuntu arm64 clang-13/lld-13/llvm-13 and cross binutils to the tool
# names expected by the Chopin vendor build (CC=clang, LD=ld.lld,
# CROSS_COMPILE=aarch64-linux-gnu-, CROSS_COMPILE_ARM32=arm-linux-gnueabi-).
set -e
W=${KF_WORK:-/data/local/tmp/kernelforge}
R=$W/rootfs
B=$R/opt/kf-toolchain/bin
mkdir -p "$B"
cd "$B"

# clang / lld / llvm-13 tools (links are absolute *inside* the chroot)
for t in clang clang++ ld.lld lld llvm-ar llvm-nm llvm-objcopy llvm-objdump \
         llvm-strip llvm-as llvm-readelf llvm-readobj llvm-size \
         llvm-symbolizer llvm-strings llvm-ranlib llvm-cov llvm-profdata \
         llvm-link opt llc lli; do
    if [ -e "$R/usr/bin/$t-13" ]; then
        ln -sf "/usr/bin/$t-13" "$B/$t"
    fi
done

# cross binutils
for p in aarch64-linux-gnu arm-linux-gnueabi; do
    for t in addr2line ar as c++filt dwp elfedit gprof ld ld.bfd nm objcopy \
             objdump ranlib readelf size strings strip; do
        if [ -e "$R/usr/bin/$p-$t" ]; then
            ln -sf "/usr/bin/$p-$t" "$B/$p-$t"
        fi
    done
done

# Native Ubuntu gcc already provides /usr/bin/aarch64-linux-gnu-gcc -> gcc-11.
# (It is NOT needed by the Chopin 4.14 build: CC=clang is used for target code
#  and HOSTCC=gcc for host tools. It is linked for completeness.)
if [ -x "$R/usr/bin/aarch64-linux-gnu-gcc" ]; then
    ln -sf /usr/bin/aarch64-linux-gnu-gcc "$B/aarch64-linux-gnu-gcc"
fi
ls -1 "$B" | wc -l

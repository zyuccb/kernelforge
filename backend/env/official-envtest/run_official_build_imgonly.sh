#!/usr/bin/env bash
# Wrapper: official KernelSU v0.9.5 env-v1 validation build (Image.gz + modules,
# dtbs skipped). Records wall-clock start/end, log, and copies the final
# Image.gz + config + SHA256SUMS into /kf/out/official-envtest for handoff.
#
# Run INSIDE the env-v1 chroot as root, only after the lead says go:
#   bash /kf/tools/official-envtest/run_official_build_imgonly.sh
set -u
export JOBS=1
export OUT=/kf/out/official-envtest/out
export LOG=/kf/out/official-envtest/build-official.log
OUTDIR=/kf/out/official-envtest
TREE=/kf/src/official-envtest

mkdir -p "$OUTDIR"
start=$(date -u +%s)
date -u +%FT%TZ > "$OUTDIR/build.start"
echo "$start" > "$OUTDIR/build.start_epoch"

rc=0
bash /kf/tools/official-envtest/build_chopin_official_imgonly.sh \
    "$TREE" /opt/kf-toolchain 1 || rc=$?

end=$(date -u +%s)
date -u +%FT%TZ > "$OUTDIR/build.end"
echo "$end" > "$OUTDIR/build.end_epoch"

if [ "$rc" -eq 0 ]; then
    ART="$OUT/arch/arm64/boot/Image.gz"
    if [ -f "$ART" ] && [ -f "$OUT/.config" ]; then
        cp -f "$ART" "$OUTDIR/Image.gz"
        cp -f "$OUT/.config" "$OUTDIR/config-official-envtest"
        ( cd "$OUTDIR" && sha256sum Image.gz config-official-envtest > SHA256SUMS )
        echo "ARTIFACT=$OUTDIR/Image.gz"
        cat "$OUTDIR/SHA256SUMS"
    else
        echo "ERROR: build rc=0 but Image.gz/.config missing under $OUT" >&2
        rc=1
    fi
fi

echo "BUILD_RC=$rc ELAPSED_SEC=$((end-start))" | tee "$OUTDIR/build.rc"
exit "$rc"

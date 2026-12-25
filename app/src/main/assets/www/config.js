/*
 * KernelForge 内核工坊 · build-time configuration.
 *
 * This app only builds kernel artifacts (boot.img / Image.gz) on-device and
 * shows their paths and SHA-256. It never writes to any partition: flashing is
 * left to the user (TWRP / fastboot) after backing up the current boot image.
 *
 * env pack: URL + SHA-256 + exact byte size are published by the project.
 * When any of the three is missing/invalid the app shows "环境包尚未发布" and
 * does NOT hit the network.
 *
 * managers: the official KernelSU v0.9.5 release asset is public and has no
 * published digest; the APK is downloaded over HTTPS and its real SHA-256 is
 * shown after download. SukiSU only offers a releases page (external link).
 */
window.KF_CONFIG = {
  APP_VERSION: "1.0.0",

  ENV_VERSION: "env-v1",
  ENV_URL: "https://github.com/zyuccb/kernelforge/releases/download/env-v1/kernelforge-env-arm64.tar.gz",
  ENV_SHA256: "937d90649bd947cfa499b7a37e088e5c0402b0b2b1274bd8d4d9c65107e31f35",
  ENV_SIZE: 220750537,

  OFFICIAL_KSU_VERSION: "v0.9.5",
  OFFICIAL_MANAGER_APK_URL:
    "https://github.com/tiann/KernelSU/releases/download/v0.9.5/KernelSU_v0.9.5_11872-release.apk",
  SUKISU_MANAGER_URL: "https://github.com/SukiSU-Ultra/SukiSU-Ultra/releases"
};

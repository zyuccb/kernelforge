/*
 * KernelForge 内核工坊 · build-time configuration.
 *
 * env pack: lead publishes URL + SHA-256 + exact byte size after the
 * environment archive is frozen. Until all three are real, the app shows
 * "环境包尚未发布" and does NOT hit the network.
 *
 * managers: the official KernelSU v0.9.5 release asset is public and has no
 * published digest; the APK is downloaded over HTTPS and its real SHA-256 is
 * shown after download. SukiSU only offers a releases page (external link).
 */
window.KF_CONFIG = {
  APP_VERSION: "1.0.0",

  ENV_VERSION: "1.0.0",
  // TODO(lead): real https URL of the frozen env tarball for chopin/arm64.
  ENV_URL: "",
  // TODO(lead): 64-hex SHA-256 of the frozen env tarball, or "TBD".
  ENV_SHA256: "TBD",
  // TODO(lead): exact byte size of the frozen env tarball, or 0.
  ENV_SIZE: 0,

  OFFICIAL_KSU_VERSION: "v0.9.5",
  OFFICIAL_MANAGER_APK_URL:
    "https://github.com/tiann/KernelSU/releases/download/v0.9.5/KernelSU_v0.9.5_11872-release.apk",
  SUKISU_MANAGER_URL: "https://github.com/SukiSU-Ultra/SukiSU-Ultra/releases"
};

# KernelForge does not enable minification. The bridge is driven by
# @JavascriptInterface annotations; keep these rules as a safety net in case
# shrinking is ever turned on.
-keepclassmembers class com.zyuccb.kernelforge.KFBridge {
    public *;
}
-keep class com.zyuccb.kernelforge.KFBridge { *; }
-keep class com.zyuccb.kernelforge.KFShell { *; }
-keep class com.zyuccb.kernelforge.KFDownloader { *; }

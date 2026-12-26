package com.zyuccb.kernelforge;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.net.Uri;
import android.os.Build;
import android.os.StatFs;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * The only bridge between the local WebView UI and Android/root. All methods
 * are called from JavaScript; root commands and downloads run on background
 * threads and are polled by the UI.
 *
 * Safety notes:
 *  - Preview mode (debug builds only, launched with the kf_preview extra)
 *    refuses every operation that touches root, network, or notifications.
 *  - This class never writes partitions and never runs any flash command.
 *    The UI only builds boot.img / Image.gz and reports paths and SHA-256;
 *    the user backs up and flashes with TWRP / fastboot on their own.
 */
public final class KFBridge {

    private static final String TAG = "KernelForge";
    public static final String WORK_DIR = "/data/local/tmp/kernelforge";
    public static final String HOST_DIR = WORK_DIR + "/host";
    public static final String PUBLIC_DIR = "/storage/emulated/0/Download/KernelForge";

    private final Activity activity;
    private final boolean previewMode;
    private final String previewName;
    private final String workDir;
    private final String hostDir;
    private final String publicDir;
    private String managersCache;

    public KFBridge(Activity activity, boolean previewMode, String previewName) {
        this.activity = activity;
        this.previewMode = previewMode;
        this.previewName = previewName == null ? "" : previewName;
        this.workDir = WORK_DIR;
        this.hostDir = HOST_DIR;
        this.publicDir = PUBLIC_DIR;
    }

    // ------------------------------------------------------------------ info

    @JavascriptInterface
    public String getInfo() {
        JSONObject o = new JSONObject();
        try {
            PackageManager pm = activity.getPackageManager();
            PackageInfo pi = pm.getPackageInfo(activity.getPackageName(), 0);
            o.put("appVersion", pi.versionName == null ? "1.1.0" : pi.versionName);
            o.put("versionCode", pi.versionCode);
            o.put("packageName", activity.getPackageName());
            o.put("sdkInt", Build.VERSION.SDK_INT);
            o.put("android", Build.VERSION.RELEASE);
            o.put("device", Build.DEVICE);
            o.put("model", Build.MODEL);
            o.put("manufacturer", Build.MANUFACTURER);
            o.put("kernel", System.getProperty("os.version", ""));
            String[] abis = Build.SUPPORTED_ABIS;
            o.put("abi", abis != null && abis.length > 0 ? abis[0] : "");
            o.put("workDir", workDir);
            o.put("hostDir", hostDir);
            o.put("hostBinary", hostDir + "/bin/kf");
            o.put("publicDir", publicDir);
            o.put("filesDir", activity.getFilesDir().getAbsolutePath());
            File ext = activity.getExternalFilesDir(null);
            o.put("externalFilesDir", ext != null ? ext.getAbsolutePath() : activity.getFilesDir().getAbsolutePath());
            o.put("downloadsDir", KFDownloader.getDownloadsDir(activity).getAbsolutePath());
            o.put("debug", BuildConfig.DEBUG);
            o.put("preview", previewMode ? previewName : "");
            o.put("notificationPermission", hasNotificationPermission());
            o.put("activeSessions", new JSONArray(KFShell.getInstance().activeSessionsJson()));
            o.put("activeDownloads", new JSONArray(KFDownloader.getInstance().activeDownloadsJson()));
            o.put("keepAlive", KeepAliveService.isRunning());
            try {
                File probe = ext != null ? ext : activity.getFilesDir();
                StatFs sf = new StatFs(probe.getAbsolutePath());
                o.put("freeBytes", sf.getAvailableBytes());
                o.put("totalBytes", sf.getTotalBytes());
            } catch (Exception ignored) {
            }
        } catch (Exception e) {
            Log.w(TAG, "getInfo failed", e);
            try {
                o.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return o.toString();
    }

    // --------------------------------------------------------------- managers

    /**
     * Read the manager/version registry synchronously for the Manager Hub.
     * The registry is the single source of truth in backend/managers/**; this
     * method only shells out to the bundled `kf managers --json` and returns
     * the KF_MANAGERS payload (or a safe error object). It never installs or
     * flashes anything. A successful result is cached for this process.
     */
    @JavascriptInterface
    public String getManagers() {
        if (managersCache != null) {
            return managersCache;
        }
        try {
            JSONObject err = new JSONObject();
            err.put("ok", false);
            err.put("managers", new JSONArray());
            if (previewMode) {
                err.put("error", "预览模式不读取真机管理器注册表");
                return err.toString();
            }
            File kf = new File(hostDir, "bin/kf");
            if (!kf.isFile()) {
                err.put("error", "后端尚未释放，请先完成自检");
                return err.toString();
            }
            KFUtil.SuResult r = KFUtil.runSuSync("sh " + KFUtil.shq(kf.getAbsolutePath()) + " managers --json", 12);
            String out = r.output == null ? "" : r.output;
            if (r.timedOut) {
                err.put("error", "读取管理器注册表超时");
                err.put("output", KFUtil.tail(out, 400));
                return err.toString();
            }
            String payload = null;
            String[] lines = out.split("\r?\n");
            for (String line : lines) {
                if (line.startsWith("KF_MANAGERS=")) {
                    payload = line.substring("KF_MANAGERS=".length()).trim();
                    break;
                }
            }
            if (payload == null) {
                String trimmed = out.trim();
                if (trimmed.startsWith("{")) {
                    payload = trimmed;
                }
            }
            if (payload != null) {
                JSONObject parsed = new JSONObject(payload);
                managersCache = parsed.toString();
                return managersCache;
            }
            err.put("error", "管理器注册表输出中缺少 KF_MANAGERS 标记");
            err.put("output", KFUtil.tail(out, 600));
            return err.toString();
        } catch (Exception e) {
            Log.w(TAG, "getManagers failed", e);
            try {
                JSONObject o = new JSONObject();
                o.put("ok", false);
                o.put("managers", new JSONArray());
                o.put("error", String.valueOf(e.getMessage()));
                return o.toString();
            } catch (Exception ignored) {
                return "{\"ok\":false,\"managers\":[]}";
            }
        }
    }

    @JavascriptInterface
    public void setSystemBars(final String mode) {
        activity.runOnUiThread(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).applySystemBars(mode);
            }
        });
    }

    // --------------------------------------------------------------- exec/poll

    @JavascriptInterface
    public void exec(String id, String command) {
        if (previewMode) {
            Log.w(TAG, "exec refused: preview mode");
            KFShell.getInstance().reject(id, "预览模式已禁用命令执行");
            return;
        }
        if (id == null || command == null || command.trim().isEmpty()) {
            KFShell.getInstance().reject(id, "命令为空或未启动");
            return;
        }
        if (!KFShell.getInstance().start(id, command)) {
            // If the same id is still running, keep polling that session;
            // otherwise expose a clear error instead of hanging forever.
            KFShell.getInstance().reject(id, "命令未启动：会话标识重复或非法");
        }
    }

    @JavascriptInterface
    public String poll(String id, int sinceSeq) {
        return KFShell.getInstance().poll(id, sinceSeq);
    }

    @JavascriptInterface
    public boolean cancel(String id) {
        if (previewMode) {
            return false;
        }
        return KFShell.getInstance().cancel(id);
    }

    // --------------------------------------------------------------- download

    @JavascriptInterface
    public void download(String id, String url, String name, String sha256, double expectedSize) {
        if (previewMode) {
            KFDownloader.getInstance().reject(id, "预览模式已禁用下载");
            return;
        }
        long size = Double.isNaN(expectedSize) || expectedSize < 0 ? 0 : (long) expectedSize;
        KFDownloader.getInstance().start(activity, id, url, name, sha256, size);
    }

    @JavascriptInterface
    public String pollDownload(String id) {
        return KFDownloader.getInstance().poll(id);
    }

    // ---------------------------------------------------------------- backend

    /**
     * Extract the bundled backend scripts and copy them into
     * /data/local/tmp/kernelforge/host. Only adds/overwrites backend files;
     * src/, out/, logs/, meta/ and downloads/ already on the device are never
     * removed. Returns {ok, files, ...} or {ok:false, code, error}.
     */
    @JavascriptInterface
    public String installBackend() {
        JSONObject o = new JSONObject();
        try {
            if (previewMode) {
                o.put("ok", false);
                o.put("code", "preview");
                o.put("error", "预览模式已禁用后端释放");
                return o.toString();
            }
            File stage = new File(activity.getFilesDir(), "backend-stage");
            int count = stageBackend(stage);
            if (count <= 0) {
                o.put("ok", false);
                o.put("code", "no_backend");
                o.put("error", "此安装包未内置后端脚本（assets/backend 为空）");
                return o.toString();
            }
            String qHost = KFUtil.shq(hostDir);
            String qStage = KFUtil.shq(stage.getAbsolutePath());
            String cmd = "set -e\n"
                    + "mkdir -p " + qHost + "\n"
                    + "cp -R " + qStage + "/. " + qHost + "/\n"
                    + "chmod 755 " + KFUtil.shq(hostDir + "/bin") + " " + KFUtil.shq(hostDir + "/tools") + " 2>/dev/null || true\n"
                    + "find " + KFUtil.shq(hostDir + "/bin") + " " + KFUtil.shq(hostDir + "/tools") + " -type f -exec chmod 755 {} + 2>/dev/null || true\n"
                    + "find " + KFUtil.shq(hostDir + "/patches") + " -type f -name '*.sh' -exec chmod 755 {} + 2>/dev/null || true\n"
                    + "echo KF_BACKEND_INSTALLED=1\n";
            KFUtil.SuResult r = KFUtil.runSuSync(cmd, 180);
            String out = r.output == null ? "" : r.output;
            boolean marker = out.contains("KF_BACKEND_INSTALLED=1");
            if (r.timedOut) {
                o.put("ok", false);
                o.put("code", "timeout");
                o.put("error", "释放后端脚本超时（root 命令 180 秒未完成）");
                o.put("output", KFUtil.tail(out, 600));
            } else if (r.code != 0 || !marker) {
                String hint = "释放后端脚本失败（退出码 " + r.code + "）";
                if (out.toLowerCase().contains("permission denied") || out.toLowerCase().contains("not allowed")) {
                    hint = "root 拒绝写入 /data/local/tmp/kernelforge：请在 Root 管理器中允许内核工坊获取 root 权限";
                } else if (r.code == 127) {
                    hint = "无法获得 root：设备上可能没有 su，或 Root 管理器拒绝了授权";
                }
                o.put("ok", false);
                o.put("code", "copy_failed");
                o.put("error", hint);
                o.put("output", KFUtil.tail(out, 800));
            } else {
                o.put("ok", true);
                o.put("files", count);
                o.put("hostDir", hostDir);
                o.put("output", KFUtil.tail(out, 600));
                Log.i(TAG, "backend installed: " + count + " files");
            }
        } catch (Exception e) {
            Log.w(TAG, "installBackend failed", e);
            try {
                o.put("ok", false);
                o.put("code", "exception");
                o.put("error", "释放后端脚本时出错：" + e.getMessage());
            } catch (Exception ignored) {
            }
        } finally {
            try {
                KFUtil.deleteRecursive(new File(activity.getFilesDir(), "backend-stage"));
            } catch (Exception ignored) {
            }
        }
        return o.toString();
    }

    private static void collectAssets(AssetManager am, String path, List<String> out) throws IOException {
        String[] children = am.list(path);
        if (children == null) {
            return;
        }
        if (children.length == 0) {
            out.add(path);
            return;
        }
        for (String child : children) {
            collectAssets(am, path + "/" + child, out);
        }
    }

    /** Copy assets/backend/** into the private stage directory; returns file count. */
    private int stageBackend(File stage) throws IOException {
        AssetManager am = activity.getAssets();
        List<String> files = new ArrayList<>();
        collectAssets(am, "backend", files);
        if (files.isEmpty()) {
            return 0;
        }
        KFUtil.deleteRecursive(stage);
        if (!stage.exists() && !stage.mkdirs()) {
            throw new IOException("无法创建临时目录");
        }
        int copied = 0;
        final String prefix = "backend/";
        for (String path : files) {
            if (!path.startsWith(prefix)) {
                continue;
            }
            String rel = path.substring(prefix.length());
            if (rel.isEmpty()) {
                continue;
            }
            File out = new File(stage, rel);
            File parent = out.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                throw new IOException("无法创建目录：" + parent.getName());
            }
            try (InputStream in = am.open(path); FileOutputStream fos = new FileOutputStream(out)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) {
                    fos.write(buf, 0, n);
                }
            }
            copied++;
        }
        return copied;
    }

    // --------------------------------------------------------------- keepalive

    @JavascriptInterface
    public void keepAlive(boolean on, String text) {
        if (previewMode) {
            return;
        }
        if (on) {
            KeepAliveService.start(activity, text);
        } else {
            KeepAliveService.stop(activity);
        }
    }

    // ------------------------------------------------------------ misc helpers

    @JavascriptInterface
    public boolean openUrl(final String url) {
        if (url == null) {
            return false;
        }
        final String u = url.trim();
        if (!(u.startsWith("https://") || u.startsWith("http://"))) {
            return false;
        }
        try {
            final Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.runOnUiThread(() -> {
                try {
                    activity.startActivity(i);
                } catch (Exception e) {
                    Log.w(TAG, "openUrl failed", e);
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean copyText(final String text) {
        try {
            final ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) {
                return false;
            }
            activity.runOnUiThread(() -> {
                try {
                    cm.setPrimaryClip(ClipData.newPlainText("KernelForge", text == null ? "" : text));
                } catch (Exception ignored) {
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @JavascriptInterface
    public void requestNotificationPermission() {
        if (previewMode) {
            return;
        }
        activity.runOnUiThread(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).requestNotificationPermission();
            }
        });
    }

    public boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) {
            return true;
        }
        try {
            return activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                    == PackageManager.PERMISSION_GRANTED;
        } catch (Exception e) {
            return false;
        }
    }
}

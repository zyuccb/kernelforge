package com.zyuccb.kernelforge;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.os.StatFs;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

import javax.net.ssl.SSLException;

/**
 * HTTPS downloader with strict SHA-256 verification. Files are written to
 * {@code <externalFilesDir>/downloads/<name>.part}, verified, then atomically
 * renamed. Runs on its own thread so it survives Activity recreation; progress
 * is exposed through {@link #poll(String)}.
 */
public final class KFDownloader {

    private static final String TAG = "KernelForge";
    private static final int MAX_SESSIONS = 12;
    private static final int MAX_REDIRECTS = 8;
    private static final long RESERVE_BYTES = 64L * 1024L * 1024L;
    private static final Pattern ID_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Pattern NAME_PATTERN = Pattern.compile("^[A-Za-z0-9._-]{1,128}$");

    private static final KFDownloader INSTANCE = new KFDownloader();

    public static KFDownloader getInstance() {
        return INSTANCE;
    }

    private KFDownloader() {
    }

    public static File getDownloadsDir(Context ctx) {
        File base = ctx.getExternalFilesDir(null);
        if (base == null) {
            base = ctx.getFilesDir();
        }
        File dir = new File(base, "downloads");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static final class DS {
        final String id;
        final String name;
        final String path;
        final long startedAt;
        final long expectedSize;
        volatile String state = "running";
        volatile long bytes = 0;
        volatile long total = -1;
        volatile String error;
        volatile String computedSha = "";
        volatile String finalPath = "";
        volatile String urlHost = "";

        DS(String id, String name, String path, long expectedSize, long startedAt) {
            this.id = id;
            this.name = name;
            this.path = path;
            this.expectedSize = expectedSize;
            this.startedAt = startedAt;
        }
    }

    private final Map<String, DS> sessions = new LinkedHashMap<>();

    private void trimLocked() {
        while (sessions.size() > MAX_SESSIONS) {
            String victim = null;
            for (Map.Entry<String, DS> e : sessions.entrySet()) {
                DS d = e.getValue();
                if (!"running".equals(d.state)) {
                    victim = e.getKey();
                    break;
                }
            }
            if (victim == null) {
                victim = sessions.keySet().iterator().next();
            }
            sessions.remove(victim);
        }
    }

    private synchronized DS addSessionLocked(String id, String name, String path, long expectedSize) {
        DS old = sessions.get(id);
        if (old != null) {
            sessions.remove(id);
        }
        trimLocked();
        DS ds = new DS(id, name, path, expectedSize, System.currentTimeMillis());
        sessions.put(id, ds);
        return ds;
    }

    public void reject(String id, String message) {
        if (id == null || !ID_PATTERN.matcher(id).matches()) {
            return;
        }
        synchronized (this) {
            DS ds = addSessionLocked(id, "", "", 0);
            ds.error = message == null ? "下载未启动" : message;
            ds.state = "error";
        }
    }

    public void start(Context ctx, String id, String url, String name, String sha256, long expectedSize) {
        if (id == null || !ID_PATTERN.matcher(id).matches()) {
            return;
        }
        final String fid = id;
        String cleanSha = (sha256 == null ? "" : sha256.trim().toLowerCase());
        // ---- validation (reject into a pollable error session) ----
        String bad = null;
        URL parsedUrl = null;
        try {
            parsedUrl = new URL(url == null ? "" : url);
            if (!"https".equalsIgnoreCase(parsedUrl.getProtocol())) {
                bad = "仅支持 HTTPS 下载地址";
            } else if (parsedUrl.getHost() == null || parsedUrl.getHost().isEmpty()) {
                bad = "下载地址缺少域名";
            }
        } catch (Exception e) {
            bad = "下载地址无效";
        }
        if (bad == null && (name == null || !NAME_PATTERN.matcher(name).matches() || name.contains(".."))) {
            bad = "下载文件名不合法";
        }
        if (bad == null && !cleanSha.isEmpty() && !KFUtil.isSha256(cleanSha)) {
            bad = "校验值格式不正确（需要 64 位 SHA-256 十六进制）";
        }
        if (bad == null) {
            File dir = getDownloadsDir(ctx);
            File target = new File(dir, name);
            if (target.exists() && target.isDirectory()) {
                bad = "下载目标是一个目录：" + name;
            }
            if (bad == null) {
                // Reject a second concurrent download of the same file name.
                synchronized (this) {
                    for (DS d : sessions.values()) {
                        if ("running".equals(d.state) && name.equals(d.name) && !fid.equals(d.id)) {
                            bad = "同名文件正在下载中（" + name + "），请稍候";
                            break;
                        }
                    }
                }
                if (bad == null) {
                    // Reuse a previously completed download when its hash matches (or none was supplied).
                    if (target.exists() && target.length() > 0) {
                        try {
                            String existingSha = KFUtil.sha256(target);
                            if (cleanSha.isEmpty() || cleanSha.equalsIgnoreCase(existingSha)) {
                                DS done = addSessionLocked(fid, name, target.getAbsolutePath(), expectedSize);
                                done.bytes = target.length();
                                done.total = target.length();
                                done.computedSha = existingSha;
                                done.finalPath = target.getAbsolutePath();
                                done.state = "done";
                                return;
                            }
                        } catch (Exception ignored) {
                            // Fall through and re-download.
                        }
                    }
                    long free;
                    try {
                        StatFs sf = new StatFs(dir.getAbsolutePath());
                        free = sf.getAvailableBytes();
                    } catch (Exception e) {
                        free = Long.MAX_VALUE;
                    }
                    if (expectedSize > 0 && free < expectedSize + RESERVE_BYTES) {
                        bad = "存储空间不足：需要约 " + (expectedSize / 1024 / 1024) + " MB，可用 " + (free / 1024 / 1024) + " MB";
                    }
                }
            }
        }
        if (bad != null) {
            reject(fid, bad);
            return;
        }
        final URL finalUrl = parsedUrl;
        final String finalName = name;
        final String finalSha = cleanSha;
        final File dir = getDownloadsDir(ctx);
        final File target = new File(dir, finalName);
        DS ds = addSessionLocked(fid, finalName, target.getAbsolutePath(), expectedSize);
        ds.urlHost = finalUrl.getHost();
        Thread t = new Thread(() -> run(ds, finalUrl, finalName, finalSha, expectedSize, ctx.getApplicationContext()),
                "kf-download-" + fid);
        t.setDaemon(true);
        t.start();
    }

    private static String friendlyError(Throwable e) {
        if (e == null) {
            return "下载失败";
        }
        if (e instanceof UnknownHostException) {
            return "无法解析下载域名，请检查网络连接后重试";
        }
        if (e instanceof SocketTimeoutException) {
            return "下载超时，请检查网络后重试";
        }
        if (e instanceof SSLException) {
            return "HTTPS 证书校验失败：" + e.getMessage();
        }
        String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        if (msg.startsWith("HTTP ")) {
            return msg;
        }
        return "下载失败：" + msg;
    }

    private static String httpErrorText(HttpURLConnection conn, int code) {
        String base;
        if (code == 404) {
            base = "HTTP 404：文件不存在或尚未发布";
        } else if (code == 403) {
            base = "HTTP 403：访问被拒绝（可能触发了限流，请稍后重试）";
        } else if (code == 429) {
            base = "HTTP 429：请求过于频繁，请稍后重试";
        } else if (code >= 500) {
            base = "HTTP " + code + "：服务器暂时不可用，请稍后重试";
        } else {
            base = "HTTP " + code + "：下载失败";
        }
        try {
            InputStream es = conn.getErrorStream();
            if (es != null) {
                String body = KFUtil.readAll(es);
                body = body.replaceAll("\\s+", " ").trim();
                if (!body.isEmpty()) {
                    base += "（" + KFUtil.tail(body, 160) + "）";
                }
            }
        } catch (Exception ignored) {
        }
        return base;
    }

    private void run(DS ds, URL url, String name, String shaExpected, long expectedSize, Context ctx) {
        HttpURLConnection conn = null;
        File part = new File(ds.path + ".part");
        try {
            // Fail fast with a clear message when the device has no network.
            try {
                ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
                NetworkInfo ni = cm == null ? null : cm.getActiveNetworkInfo();
                if (ni != null && !ni.isConnected()) {
                    throw new IOException("当前没有可用的网络连接，请连接网络后重试");
                }
            } catch (IOException e) {
                throw e;
            } catch (Exception ignored) {
            }

            URL current = url;
            for (int redirect = 0; ; redirect++) {
                if (redirect > MAX_REDIRECTS) {
                    throw new IOException("重定向次数过多（超过 " + MAX_REDIRECTS + " 次）");
                }
                if (!"https".equalsIgnoreCase(current.getProtocol())) {
                    throw new IOException("重定向目标不是 HTTPS 地址，已拒绝");
                }
                HttpURLConnection c = (HttpURLConnection) current.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(30000);
                c.setReadTimeout(60000);
                c.setRequestProperty("User-Agent", "KernelForge/1.0.0 (Android)");
                c.setRequestProperty("Accept", "application/octet-stream, */*");
                int code = c.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = c.getHeaderField("Location");
                    c.disconnect();
                    if (loc == null || loc.trim().isEmpty()) {
                        throw new IOException("HTTP " + code + "：服务器重定向缺少 Location 头");
                    }
                    URL next = new URL(current, loc.trim());
                    if (!"https".equalsIgnoreCase(next.getProtocol())) {
                        throw new IOException("下载被重定向到非 HTTPS 地址，已拒绝");
                    }
                    current = next;
                    continue;
                }
                if (code != 200) {
                    String msg = httpErrorText(c, code);
                    c.disconnect();
                    throw new IOException(msg);
                }
                conn = c;
                break;
            }

            long contentLength = -1;
            try {
                contentLength = conn.getContentLengthLong();
            } catch (Exception ignored) {
            }
            long totalEstimate = contentLength > 0 ? contentLength : expectedSize;
            if (totalEstimate > 0) {
                ds.total = totalEstimate;
            }
            if (ds.path == null || ds.path.isEmpty()) {
                throw new IOException("下载路径无效");
            }
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            long written = 0;
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (Thread.currentThread().isInterrupted()) {
                        throw new IOException("下载被中断");
                    }
                    out.write(buf, 0, n);
                    md.update(buf, 0, n);
                    written += n;
                    ds.bytes = written;
                }
                out.flush();
            } finally {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
            String computed = KFUtil.hex(md.digest());
            ds.computedSha = computed;
            if (expectedSize > 0 && written != expectedSize) {
                throw new IOException("下载大小不符：期望 " + expectedSize + " 字节，实际 " + written + " 字节");
            }
            if (shaExpected != null && !shaExpected.isEmpty() && !shaExpected.equalsIgnoreCase(computed)) {
                throw new IOException("SHA-256 校验失败：期望 " + shaExpected + "，实际 " + computed + "。文件可能损坏或被篡改，已丢弃。");
            }
            File dest = new File(ds.path);
            if (dest.exists() && !dest.delete()) {
                throw new IOException("无法覆盖已存在的文件：" + name);
            }
            if (!part.renameTo(dest)) {
                throw new IOException("无法将下载文件保存到目标位置（" + name + "）");
            }
            ds.finalPath = dest.getAbsolutePath();
            ds.bytes = written;
            ds.total = written;
            ds.state = "done";
            Log.i(TAG, "download done: " + name + " " + written + " bytes");
        } catch (Throwable e) {
            Log.w(TAG, "download failed: " + name, e);
            ds.error = friendlyError(e);
            ds.state = "error";
            //noinspection ResultOfMethodCallIgnored
            part.delete();
        }
    }

    public String activeDownloadsJson() {
        JSONArray arr = new JSONArray();
        synchronized (this) {
            for (DS d : sessions.values()) {
                if (!"running".equals(d.state)) {
                    continue;
                }
                try {
                    JSONObject o = new JSONObject();
                    o.put("id", d.id);
                    o.put("name", d.name);
                    o.put("bytes", d.bytes);
                    o.put("total", d.total);
                    o.put("startedAt", d.startedAt);
                    arr.put(o);
                } catch (Exception ignored) {
                }
            }
        }
        return arr.toString();
    }

    public boolean hasRunning() {
        synchronized (this) {
            for (DS d : sessions.values()) {
                if ("running".equals(d.state)) {
                    return true;
                }
            }
        }
        return false;
    }

    public String poll(String id) {
        JSONObject o = new JSONObject();
        try {
            DS d;
            synchronized (this) {
                d = sessions.get(id);
            }
            if (d == null) {
                o.put("lost", true);
                o.put("state", "error");
                o.put("error", "下载会话不存在或已过期，请重新开始");
                o.put("bytes", 0);
                o.put("total", -1);
                return o.toString();
            }
            o.put("lost", false);
            o.put("id", d.id);
            o.put("name", d.name);
            o.put("state", d.state);
            o.put("bytes", d.bytes);
            o.put("total", d.total);
            o.put("error", d.error == null ? JSONObject.NULL : d.error);
            o.put("sha256", d.computedSha);
            o.put("path", d.finalPath);
            o.put("startedAt", d.startedAt);
        } catch (Exception e) {
            try {
                o.put("lost", true);
                o.put("state", "error");
                o.put("error", "读取下载状态失败：" + e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return o.toString();
    }
}

package com.zyuccb.kernelforge;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.TimeUnit;

/** Small shared helpers for the root bridge. No Android framework dependencies. */
public final class KFUtil {

    private KFUtil() {
    }

    /** POSIX single-quote escaping: every argument we build a shell command with goes through this. */
    public static String shq(String s) {
        if (s == null) {
            return "''";
        }
        return "'" + s.replace("'", "'\\''") + "'";
    }

    public static String hex(byte[] data) {
        StringBuilder sb = new StringBuilder(data.length * 2);
        for (byte b : data) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    public static boolean isSha256(String s) {
        return s != null && s.matches("^[0-9a-fA-F]{64}$");
    }

    public static String sha256(File file) throws IOException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new FileInputStream(file)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) {
                    md.update(buf, 0, n);
                }
            }
            return hex(md.digest());
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException("无法计算 SHA-256: " + e.getMessage(), e);
        }
    }

    public static String readAll(InputStream in) throws IOException {
        try (InputStream input = in) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = input.read(buf)) > 0) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /**
     * Launch {@code su -c command}. Tries the PATH entry first, then common
     * absolute locations used by KernelSU / Magisk, so a sparse app PATH does
     * not break root access.
     */
    public static Process startSu(String command, boolean mergeOutput) throws IOException {
        IOException last = null;
        String[] bins = new String[]{"su", "/system/bin/su", "/data/adb/ksu/bin/su", "/data/adb/magisk/su"};
        for (String bin : bins) {
            try {
                ProcessBuilder pb = new ProcessBuilder(bin, "-c", command);
                pb.redirectErrorStream(mergeOutput);
                Process p = pb.start();
                try {
                    p.getOutputStream().close();
                } catch (Exception ignored) {
                }
                return p;
            } catch (IOException e) {
                last = e;
            }
        }
        throw last != null ? last : new IOException("su executable not found");
    }

    public static String describeExecError(Throwable e) {
        if (e == null) {
            return "未知错误";
        }
        String msg = e.getMessage() == null ? "" : e.getMessage();
        if (e instanceof IOException
                && (msg.contains("Cannot run program") || msg.contains("ENOENT") || msg.contains("No such file") || msg.contains("error=2"))) {
            return "无法执行 su：设备上没有找到 root（su）可执行文件。请确认已刷入 KernelSU/SukiSU 并在管理器中授权。";
        }
        return msg.isEmpty() ? e.getClass().getSimpleName() : msg;
    }

    public static final class SuResult {
        public final int code;
        public final String output;
        public final boolean timedOut;

        SuResult(int code, String output, boolean timedOut) {
            this.code = code;
            this.output = output;
            this.timedOut = timedOut;
        }
    }

    /** Run a root command to completion, capturing merged stdout/stderr. Used for backend staging. */
    public static SuResult runSuSync(String command, int timeoutSeconds) {
        Process p = null;
        StringBuilder sb = new StringBuilder();
        boolean timedOut = false;
        int code = -1;
        try {
            p = startSu(command, true);
            final Process fp = p;
            Thread reader = new Thread(() -> {
                try (Reader r = new InputStreamReader(fp.getInputStream(), StandardCharsets.UTF_8)) {
                    char[] buf = new char[4096];
                    int n;
                    while ((n = r.read(buf)) != -1) {
                        synchronized (sb) {
                            sb.append(buf, 0, n);
                            if (sb.length() > 40000) {
                                sb.delete(0, sb.length() - 40000);
                            }
                        }
                    }
                } catch (IOException ignored) {
                }
            }, "kf-su-sync-reader");
            reader.setDaemon(true);
            reader.start();
            boolean finished = p.waitFor(timeoutSeconds, TimeUnit.SECONDS);
            if (!finished) {
                timedOut = true;
                p.destroy();
                if (!p.waitFor(2, TimeUnit.SECONDS)) {
                    p.destroyForcibly();
                }
                reader.join(1000);
                code = -1;
            } else {
                code = p.exitValue();
                reader.join(3000);
            }
        } catch (Exception e) {
            synchronized (sb) {
                sb.append("\n[内核工坊] ").append(describeExecError(e)).append("\n");
            }
            if (p != null) {
                try {
                    p.destroyForcibly();
                } catch (Exception ignored) {
                }
            }
            code = 127;
        }
        String out;
        synchronized (sb) {
            out = sb.toString();
        }
        return new SuResult(code, out, timedOut);
    }

    public static String tail(String s, int maxChars) {
        if (s == null) {
            return "";
        }
        if (s.length() <= maxChars) {
            return s;
        }
        return "…" + s.substring(s.length() - maxChars);
    }

    public static void deleteRecursive(File f) {
        if (f == null || !f.exists()) {
            return;
        }
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) {
                    deleteRecursive(c);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}

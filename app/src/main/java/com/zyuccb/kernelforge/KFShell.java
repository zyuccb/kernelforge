package com.zyuccb.kernelforge;

import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Root command runner. Each command gets an id; output (stdout and stderr kept
 * apart) is buffered in a bounded ring so the WebView can poll for progress at
 * any time, even after being backgrounded or recreated. There is deliberately
 * no timeout on build/flash commands — a kernel build can run for hours.
 */
public final class KFShell {

    private static final String TAG = "KernelForge";
    /** Keep the most recent ~2M characters of a session for display. */
    private static final int MAX_CHARS = 2_000_000;
    private static final int MAX_SESSIONS = 12;
    private static final int POLL_MAX_CHARS = 400_000;
    private static final int POLL_MAX_CHUNKS = 300;
    private static final Pattern ID_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Pattern KF_TAG_PATTERN =
            Pattern.compile("bin/kf'?\\s+(build|flash|env-install|status)\\b");

    private static final KFShell INSTANCE = new KFShell();

    public static KFShell getInstance() {
        return INSTANCE;
    }

    private KFShell() {
    }

    private static final class Chunk {
        final int seq;
        final String stream;
        String text;

        Chunk(int seq, String stream, String text) {
            this.seq = seq;
            this.stream = stream;
            this.text = text;
        }
    }

    private static final class Session {
        final String id;
        final String tag;
        final long startedAt;
        final ArrayDeque<Chunk> chunks = new ArrayDeque<>();
        int nextSeq = 1;
        int firstSeq = 1;
        long totalChars = 0;
        long droppedChars = 0;
        boolean done = false;
        boolean cancelled = false;
        int exitCode = Integer.MIN_VALUE;
        String error;
        Process process;

        Session(String id, String tag, long startedAt) {
            this.id = id;
            this.tag = tag;
            this.startedAt = startedAt;
        }
    }

    private final Map<String, Session> sessions = new LinkedHashMap<>();

    private static String detectTag(String command) {
        Matcher m = KF_TAG_PATTERN.matcher(command);
        if (m.find()) {
            return m.group(1);
        }
        return "exec";
    }

    private static String q(String s) {
        // Never let a command string break the su -c argument; su itself gets
        // the whole command as one argv element, this is only a safety net.
        return s == null ? "''" : "'" + s.replace("'", "'\\''") + "'";
    }

    /**
     * Start a command. Returns false when the id is invalid or already running.
     * The caller may then call {@link #reject(String, String)} for a pollable error.
     */
    public boolean start(String id, String command) {
        if (id == null || !ID_PATTERN.matcher(id).matches() || command == null || command.trim().isEmpty()) {
            return false;
        }
        synchronized (sessions) {
            Session old = sessions.get(id);
            if (old != null && !old.done) {
                return false;
            }
            if (old != null) {
                sessions.remove(id);
            }
            trimSessionsLocked();
            Session s = new Session(id, detectTag(command), System.currentTimeMillis());
            sessions.put(id, s);
            Thread t = new Thread(() -> run(s, command), "kf-exec-" + id);
            t.setDaemon(true);
            t.start();
            return true;
        }
    }

    /** Create a finished session with an error so a failed start is still pollable. */
    public void reject(String id, String message) {
        if (id == null || !ID_PATTERN.matcher(id).matches()) {
            return;
        }
        synchronized (sessions) {
            Session old = sessions.get(id);
            if (old != null && !old.done) {
                return;
            }
            if (old != null) {
                sessions.remove(id);
            }
            trimSessionsLocked();
            Session s = new Session(id, "exec", System.currentTimeMillis());
            sessions.put(id, s);
            synchronized (s) {
                appendChunk(s, "e", "[内核工坊] " + (message == null ? "命令未启动" : message) + "\n");
                s.done = true;
                s.exitCode = 1;
                s.error = message;
            }
        }
    }

    private void trimSessionsLocked() {
        while (sessions.size() > MAX_SESSIONS) {
            String victim = null;
            for (Map.Entry<String, Session> e : sessions.entrySet()) {
                Session s = e.getValue();
                synchronized (s) {
                    if (s.done) {
                        victim = e.getKey();
                        break;
                    }
                }
            }
            if (victim == null) {
                // All sessions are still running; drop the oldest one anyway so memory stays bounded.
                victim = sessions.keySet().iterator().next();
            }
            sessions.remove(victim);
        }
    }

    private void run(Session s, String command) {
        Process p = null;
        try {
            p = KFUtil.startSu(command, false);
            synchronized (s) {
                s.process = p;
                if (s.cancelled) {
                    p.destroy();
                }
            }
            final Process proc = p;
            Thread outT = new Thread(() -> pump(s, proc, true), "kf-out-" + s.id);
            Thread errT = new Thread(() -> pump(s, proc, false), "kf-err-" + s.id);
            outT.setDaemon(true);
            errT.setDaemon(true);
            outT.start();
            errT.start();
            int code = p.waitFor();
            outT.join(3000);
            errT.join(3000);
            finish(s, code, null);
        } catch (IOException e) {
            finish(s, 127, KFUtil.describeExecError(e));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            if (p != null) {
                try {
                    p.destroy();
                } catch (Exception ignored) {
                }
            }
            finish(s, -3, "命令被中断");
        } catch (Throwable t) {
            Log.w(TAG, "exec failed for " + s.id, t);
            finish(s, 1, "内部错误：" + t);
        }
    }

    private void pump(Session s, Process proc, boolean stdout) {
        String stream = stdout ? "o" : "e";
        try (InputStream in = stdout ? proc.getInputStream() : proc.getErrorStream();
             InputStreamReader reader = new InputStreamReader(in, StandardCharsets.UTF_8)) {
            char[] buf = new char[4096];
            int n;
            while ((n = reader.read(buf)) != -1) {
                if (n == 0) {
                    continue;
                }
                String text = new String(buf, 0, n);
                synchronized (s) {
                    appendChunk(s, stream, text);
                }
            }
        } catch (IOException ignored) {
            // Stream closes when the process dies; that is expected.
        }
    }

    private void appendChunk(Session s, String stream, String text) {
        if (text == null || text.isEmpty()) {
            return;
        }
        Chunk c = new Chunk(s.nextSeq++, stream, text);
        s.chunks.addLast(c);
        s.totalChars += text.length();
        while (s.totalChars > MAX_CHARS && !s.chunks.isEmpty()) {
            Chunk first = s.chunks.peekFirst();
            long excess = s.totalChars - MAX_CHARS;
            if (first.text.length() <= excess) {
                s.chunks.removeFirst();
                s.totalChars -= first.text.length();
                s.droppedChars += first.text.length();
            } else {
                first.text = first.text.substring((int) excess);
                s.totalChars -= excess;
                s.droppedChars += excess;
            }
        }
        s.firstSeq = s.chunks.isEmpty() ? s.nextSeq : s.chunks.peekFirst().seq;
    }

    private void finish(Session s, int code, String error) {
        synchronized (s) {
            if (s.done) {
                return;
            }
            if (error != null) {
                appendChunk(s, "e", "\n[内核工坊] " + error + "\n");
            }
            s.error = error;
            s.exitCode = code;
            s.done = true;
            s.process = null;
        }
    }

    public boolean cancel(String id) {
        Session s;
        synchronized (sessions) {
            s = sessions.get(id);
        }
        if (s == null) {
            return false;
        }
        Process p;
        synchronized (s) {
            if (s.done) {
                return false;
            }
            s.cancelled = true;
            appendChunk(s, "e", "\n[内核工坊] 已请求取消，正在结束进程…\n");
            p = s.process;
        }
        if (p != null) {
            try {
                p.destroy();
            } catch (Exception ignored) {
            }
        }
        return true;
    }

    /**
     * Poll chunks after {@code sinceSeq}. Returns a JSON object:
     * {chunks:[[seq,"o"|"e",text]], hasMore, done, exitCode, error, lost, ...}.
     */
    public String poll(String id, int sinceSeq) {
        Session s;
        synchronized (sessions) {
            s = sessions.get(id);
        }
        JSONObject o = new JSONObject();
        try {
            if (s == null) {
                o.put("lost", true);
                o.put("done", true);
                o.put("exitCode", -2);
                o.put("error", "会话不存在或已过期（应用可能被系统回收），请重新开始");
                o.put("chunks", new JSONArray());
                o.put("hasMore", false);
                return o.toString();
            }
            JSONArray arr = new JSONArray();
            int chars = 0;
            boolean more = false;
            int lastSeq = sinceSeq;
            int nextSeq;
            int firstSeq;
            boolean done;
            int exitCode;
            String error;
            long dropped;
            boolean cancelled;
            long startedAt;
            String tag;
            synchronized (s) {
                for (Chunk c : s.chunks) {
                    if (c.seq <= sinceSeq) {
                        continue;
                    }
                    if (arr.length() >= POLL_MAX_CHUNKS || chars >= POLL_MAX_CHARS) {
                        more = true;
                        break;
                    }
                    JSONArray item = new JSONArray();
                    item.put(c.seq);
                    item.put(c.stream);
                    item.put(c.text);
                    arr.put(item);
                    chars += c.text.length();
                    lastSeq = c.seq;
                }
                nextSeq = s.nextSeq;
                firstSeq = s.firstSeq;
                done = s.done;
                exitCode = s.exitCode;
                error = s.error;
                dropped = s.droppedChars;
                cancelled = s.cancelled;
                startedAt = s.startedAt;
                tag = s.tag;
            }
            o.put("lost", false);
            o.put("chunks", arr);
            o.put("hasMore", more);
            o.put("lastSeq", lastSeq);
            o.put("firstSeq", firstSeq);
            o.put("nextSeq", nextSeq);
            o.put("done", done);
            o.put("exitCode", exitCode);
            o.put("error", error == null ? JSONObject.NULL : error);
            o.put("dropped", dropped);
            o.put("cancelled", cancelled);
            o.put("startedAt", startedAt);
            o.put("tag", tag);
        } catch (Exception e) {
            try {
                o.put("lost", true);
                o.put("done", true);
                o.put("exitCode", -1);
                o.put("error", "读取会话失败：" + e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return o.toString();
    }

    /** Running build/env/flash sessions, for re-attaching after the WebView is recreated. */
    public String activeSessionsJson() {
        JSONArray arr = new JSONArray();
        synchronized (sessions) {
            for (Session s : sessions.values()) {
                synchronized (s) {
                    if (s.done) {
                        continue;
                    }
                    if (!("build".equals(s.tag) || "flash".equals(s.tag) || "env-install".equals(s.tag))) {
                        continue;
                    }
                    try {
                        JSONObject o = new JSONObject();
                        o.put("id", s.id);
                        o.put("tag", s.tag);
                        o.put("startedAt", s.startedAt);
                        arr.put(o);
                    } catch (Exception ignored) {
                    }
                }
            }
        }
        return arr.toString();
    }

    public boolean hasRunning() {
        synchronized (sessions) {
            for (Session s : sessions.values()) {
                synchronized (s) {
                    if (!s.done) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
}

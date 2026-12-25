/* KernelForge 内核工坊 — WebView UI controller (v1.0.0)
 *
 * Build-only workbench. This controller NEVER constructs or executes a
 * flash / dd / partition-write command. It only drives:
 *   kf status --json   (read-only)
 *   kf env-install …   (extract the compile environment)
 *   kf build …         (compile and package boot.img / Image.gz)
 * plus the optional manager APK download/install. Flashing is left entirely to
 * the user (TWRP / fastboot) after backing up their current boot image.
 */
(function () {
  'use strict';

  var CFG = (window.KF_CONFIG && typeof window.KF_CONFIG === 'object') ? window.KF_CONFIG : {};
  var B = null;
  var NATIVE = (typeof window.KF !== 'undefined' && window.KF) ? window.KF : null;
  var CFG_KEY = 'kf.cfg', PENDING_KEY = 'kf.pending', LOG_CAP = 600, AUTO_MS = 3000;

  var S = {
    info: {}, preview: '', backendReady: false, bootError: false, bootToken: 0,
    bootLog: [], bootDiagText: '',
    status: null, env: { installed: false, version: '', clang: '', rootfs: '' }, latest: null,
    result: null, resultOrigin: 'build', resultDuration: 0,
    cfg: null, touched: { manager: false, source: false },
    auto: { sig: '', deadline: 0 }, autoDoneSig: '', autoOffSig: '',
    task: null, build: null, lastBuildCfg: null,
    envFlow: null, envAutoStarted: false,
    mgr: null,
    screen: 'boot', nav: [], recPending: null, recBusy: false, recStatus: null,
    pendingMem: null, resumeDownload: null, settingsOpen: false,
    toastTimer: 0, tickTimer: 0, seq: 0, initDone: false
  };

  // ------------------------------------------------------------------ helpers
  function $(id) { return document.getElementById(id); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function shq(v) { return "'" + String(v == null ? '' : v).replace(/'/g, "'\\''") + "'"; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtBytes(n) {
    n = Number(n);
    if (!isFinite(n) || n < 0) return '—';
    if (n < 1024) return n + ' B';
    var u = ['KB', 'MB', 'GB', 'TB'], i = -1, v = n;
    do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
    return v.toFixed(v >= 100 ? 0 : 1) + ' ' + u[i];
  }
  function fmtDur(ms) {
    ms = Math.max(0, Number(ms) || 0);
    var s = Math.floor(ms / 1000);
    return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60);
  }
  function fmtShort(ms) {
    ms = Math.max(0, Number(ms) || 0);
    var s = Math.floor(ms / 1000);
    if (s >= 3600) return fmtDur(ms);
    return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
  }
  function fmtTime(ts) { var d = new Date(Number(ts) || Date.now()); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  function fmtDateTime(ts) {
    var d = new Date(Number(ts) || Date.now());
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function isSha256(v) { return /^[0-9a-f]{64}$/i.test(String(v || '')); }
  function tail(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(s.length - n) : s; }
  function stripAnsi(s) {
    return String(s == null ? '' : s)
      .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
      .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\u001b[()][A-Za-z0-9]/g, '');
  }
  function nextId(prefix) {
    S.seq += 1;
    return prefix + '_' + Date.now().toString(36) + '_' + S.seq;
  }
  function defaultsCfg() { return { manager: 'official', source: 'builtin', jobs: '1', repo: '', ref: '', path: '' }; }
  function loadCfg() {
    if (S.preview) return defaultsCfg();
    var c = defaultsCfg(), o = null;
    try { o = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch (e) { o = null; }
    if (o && typeof o === 'object') {
      if (o.manager === 'official' || o.manager === 'sukisu') c.manager = o.manager;
      if (o.source === 'builtin' || o.source === 'git' || o.source === 'local') c.source = o.source;
      if (o.jobs === '1' || o.jobs === '2') c.jobs = o.jobs;
      if (typeof o.repo === 'string') c.repo = o.repo;
      if (typeof o.ref === 'string') c.ref = o.ref;
      if (typeof o.path === 'string') c.path = o.path;
    }
    return c;
  }
  function saveCfg() {
    if (S.preview) return;
    try { localStorage.setItem(CFG_KEY, JSON.stringify(S.cfg)); } catch (e) { /* ignore */ }
  }
  function normalizeCfg(c) {
    var d = defaultsCfg(), o = c || {};
    if (o.manager === 'official' || o.manager === 'sukisu') d.manager = o.manager;
    if (o.source === 'builtin' || o.source === 'git' || o.source === 'local') d.source = o.source;
    if (o.jobs === '1' || o.jobs === '2' || o.jobs === 1 || o.jobs === 2) d.jobs = String(o.jobs);
    if (typeof o.repo === 'string') d.repo = o.repo;
    if (typeof o.ref === 'string') d.ref = o.ref;
    if (typeof o.path === 'string') d.path = o.path;
    return d;
  }

  function getPending() {
    if (S.preview) return S.pendingMem;
    try {
      var p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
      if (!p || (p.kind !== 'build' && p.kind !== 'env')) return null;
      return p;
    } catch (e) { return null; }
  }
  function setPending(p) {
    var o = { kind: p.kind, startedAt: p.startedAt || Date.now() };
    if (p.cfg) o.cfg = p.cfg;
    o.savedAt = Date.now();
    S.pendingMem = o;
    if (!S.preview) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(o)); } catch (e) { /* ignore */ } }
  }
  function clearPending() {
    S.pendingMem = null;
    if (!S.preview) { try { localStorage.removeItem(PENDING_KEY); } catch (e) { /* ignore */ } }
  }

  function managerLabel(m) {
    if (m === 'sukisu') return 'SukiSU Nova + SUSFS';
    return '官方 KernelSU ' + String(CFG.OFFICIAL_KSU_VERSION || 'v0.9.5');
  }
  function sourceLabel(c) {
    c = c || S.cfg;
    if (c.source === 'git') return '自定义 Git · ' + (c.repo || '未填') + ' @ ' + (c.ref || '未填');
    if (c.source === 'local') return '本机源码 · ' + (c.path || '未填');
    return '内置 Chopin 源 · pinned';
  }
  function cfgSummary(c) { return managerLabel(c.manager) + ' · ' + sourceLabel(c) + ' · ' + c.jobs + ' 并发'; }
  function stageLabel(name) {
    return ({ prepare: '准备源码', patch: '应用补丁', build: '编译内核', image: '生成镜像', package: '打包产物', done: '完成' })[name] || name;
  }
  function deviceInfo() {
    var d = (S.status && S.status.device) || {};
    return {
      device: d.device || S.info.device || '',
      model: d.model || S.info.model || '',
      android: d.android || S.info.android || '',
      slot: String(d.slot || 'a'),
      boot_a: d.boot_a || ''
    };
  }
  function publicDir() { return S.info.publicDir || '/storage/emulated/0/Download/KernelForge'; }
  function hostBin() { return S.info.hostBinary || '/data/local/tmp/kernelforge/host/bin/kf'; }
  function cmdStatus() { return 'sh ' + shq(hostBin()) + ' status --json'; }

  function toast(msg, kind) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'show' + (kind === 'err' ? ' err' : (kind === 'ok' ? ' ok' : ''));
    clearTimeout(S.toastTimer);
    S.toastTimer = setTimeout(function () { t.className = ''; }, 3000);
  }

  // ------------------------------------------------------------ marker parsing
  function markerValues(text, name) {
    var out = [], re = new RegExp('^[ \\t]*' + name + '=(.*)$', 'gm'), m;
    while ((m = re.exec(String(text || ''))) !== null) out.push(m[1]);
    return out;
  }
  function extractMarker(text, name) {
    var vals = markerValues(text, name);
    if (!vals.length) return { present: false, value: null, raw: '', parseError: false };
    var raw = vals[vals.length - 1].trim(), value = null, err = false;
    if (name !== 'KF_ERROR') {
      try { value = JSON.parse(raw); } catch (e) { err = true; }
    }
    return { present: true, value: value, raw: raw, parseError: err };
  }

  // ------------------------------------------------------------- terminal view
  function Term(el, metaEl, jumpEl, opts) {
    this.el = el;
    this.metaEl = metaEl || null;
    this.jumpEl = jumpEl || null;
    this.opts = opts || {};
    this.count = 0;
    this.dropped = 0;
    this.buf = '';
    this.bufKind = '';
    this.stick = true;
    this.emptyEl = null;
    el.innerHTML = '';
    this.emptyEl = document.createElement('div');
    this.emptyEl.className = 'term-empty';
    this.emptyEl.textContent = this.opts.empty || '等待输出…';
    el.appendChild(this.emptyEl);
    if (this.jumpEl) { this.jumpEl.hidden = true; }
    var self = this;
    el.onscroll = function () {
      self.stick = (el.scrollHeight - el.scrollTop - el.clientHeight) < 40;
      if (self.jumpEl) self.jumpEl.hidden = self.stick || self.count === 0;
    };
    this.setMeta();
  }
  Term.prototype.setMeta = function () {
    if (this.metaEl) {
      this.metaEl.textContent = this.count + ' 行' + (this.dropped > 0 ? ' · 已丢弃 ' + this.dropped : '');
    }
  };
  Term.prototype._append = function (text, kind) {
    var el = this.el;
    if (this.emptyEl && this.emptyEl.parentNode === el) { el.removeChild(this.emptyEl); }
    var div = document.createElement('div');
    div.className = 'ln' + (kind === 'e' ? ' e' : (kind === 'note' ? ' note' : ''));
    div.textContent = text;
    el.appendChild(div);
    this.count += 1;
    while (this.count > LOG_CAP) {
      var first = el.firstChild;
      if (!first) break;
      el.removeChild(first);
      this.count -= 1;
      this.dropped += 1;
    }
    if (this.stick) { el.scrollTop = el.scrollHeight; }
    else if (this.jumpEl) { this.jumpEl.hidden = false; }
  };
  Term.prototype._emit = function (line, kind) {
    var consumed = false;
    if (this.opts.onLine) {
      try { consumed = !!this.opts.onLine(line, kind); } catch (e) { consumed = false; }
    }
    if (!consumed) this._append(line, kind);
  };
  Term.prototype._flush = function () {
    if (!this.buf) return;
    var line = this.buf.replace(/\r$/, '');
    var kind = this.bufKind || 'o';
    this.buf = '';
    this._emit(line, kind);
  };
  Term.prototype.feed = function (kind, text) {
    if (text == null || text === '') return;
    var clean = stripAnsi(String(text)).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (this.buf && this.bufKind !== kind) this._flush();
    this.bufKind = kind;
    this.buf += clean;
    var idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      var line = this.buf.slice(0, idx).replace(/\r$/, '');
      this.buf = this.buf.slice(idx + 1);
      this._emit(line, kind);
    }
    if (this.buf.length > 8000) this._flush();
    this.setMeta();
  };
  Term.prototype.addChunks = function (chunks) {
    for (var i = 0; i < chunks.length; i++) {
      var c = chunks[i];
      this.feed(c[1] === 'e' ? 'e' : 'o', c[2] == null ? '' : c[2]);
    }
    this.setMeta();
  };
  Term.prototype.note = function (text) {
    this._flush();
    this._append('── ' + text + ' ──', 'note');
    this.setMeta();
  };
  Term.prototype.finish = function () { this._flush(); this.setMeta(); };
  Term.prototype.jump = function () {
    this.stick = true;
    this.el.scrollTop = this.el.scrollHeight;
    if (this.jumpEl) this.jumpEl.hidden = true;
  };
  Term.prototype.clear = function () {
    this.el.innerHTML = '';
    this.buf = '';
    this.count = 0;
    this.dropped = 0;
    this.stick = true;
    if (this.emptyEl) this.el.appendChild(this.emptyEl);
    if (this.jumpEl) this.jumpEl.hidden = true;
    this.setMeta();
  };

  // -------------------------------------------------------- preview fixtures
  var PV = {
    boot: '/storage/emulated/0/Download/KernelForge/20261225-181500-official/boot.img',
    image: '/storage/emulated/0/Download/KernelForge/20261225-181500-official/Image.gz',
    outDir: '/data/local/tmp/kernelforge/host/out/20261225-181500-official',
    sha: '3f9c7a1b2d4e6f80'.repeat(4),
    imageSha: '8e1d5c3b7a9f2046'.repeat(4),
    builtAt: '2026-12-25 18:15:00',
    durationMs: 1661000,
    commit: '0647a49c9557faa92b90c4ae188587787226be9e'
  };
  function previewResult(manager, source) {
    var m = manager === 'sukisu' ? 'sukisu' : 'official';
    return {
      boot: PV.boot, image: PV.image, sha256: PV.sha, image_sha256: PV.imageSha,
      manager: m, manager_label: managerLabel(m), source: source || 'builtin',
      out_dir: PV.outDir, built_at: PV.builtAt
    };
  }
  function previewLatest() { return previewResult('official', 'builtin'); }

  /**
   * Preview bridge: debug-build only. It never calls native exec/download/
   * installBackend and never touches the device; every session is simulated in
   * JS so the whole flow (boot -> env -> build -> result) can be reviewed
   * safely. Preview presets that describe removed features (flash) are gone.
   */
  function makePreviewBridge(preset, info) {
    var base = {};
    try { base = JSON.parse(NATIVE.getInfo()); } catch (e) { base = info || {}; }
    var downloadsDir = base.downloadsDir || (base.filesDir || '/data/user/0/com.zyuccb.kernelforge.debug/files') + '/kf-downloads';
    var envPreset = /^env-/.test(preset);
    var errorPreset = /^error-/.test(preset);
    var state = {
      envInstalled: !envPreset && !errorPreset,
      latest: null
    };
    if (['workbench', 'build', 'build-ok', 'build-error', 'result', 'manager', 'settings', 'recovery'].indexOf(preset) >= 0) {
      state.latest = previewLatest();
    }
    var sessions = {};
    var downloads = {};

    function previewInfo() {
      var o = {};
      for (var k in base) { if (Object.prototype.hasOwnProperty.call(base, k)) o[k] = base[k]; }
      o.preview = preset;
      o.activeSessions = [];
      o.activeDownloads = [];
      o.debug = true;
      o.notificationPermission = true;
      o.keepAlive = false;
      return JSON.stringify(o);
    }
    function statusObj() {
      return {
        ok: true,
        backend_version: '1.0.0 (preview)',
        work_dir: base.workDir || '/data/local/tmp/kernelforge',
        device: {
          model: base.model || 'M2104K10AC', device: base.device || 'chopin',
          android: base.android || '13', slot: 'a', boot_a: ''
        },
        source: { commit: PV.commit, branch: 'T' },
        env: {
          installed: !!state.envInstalled,
          version: state.envInstalled ? String(CFG.ENV_VERSION || 'env-v1') : '',
          clang: state.envInstalled ? '13.0.0 (preview)' : ''
        },
        latest: state.latest || null,
        public_dir: base.publicDir || '/storage/emulated/0/Download/KernelForge'
      };
    }
    function previewStatusLine() { return 'KF_STATUS=' + JSON.stringify(statusObj()) + '\n'; }

    function makeSession(id, command, startedAt) {
      var lines = [];
      var finishAt = 50, exitCode = 0, error = '', tag = 'exec', onDone = null;
      function add(at, text, kind) { lines.push({ at: at, kind: kind || 'o', text: text }); }
      function stage(at, name) { add(at, 'KF_STAGE=' + name + '\n'); }
      var cmd = String(command || '');
      var isRoot = /^id(?:\s|$)/.test(cmd);
      var isStatus = /bin\/kf'?\s+status\b/.test(cmd);
      var isEnv = /bin\/kf'?\s+env-install\b/.test(cmd);
      var isBuild = /bin\/kf'?\s+build\b/.test(cmd);
      var isPm = /pm\s+install/.test(cmd);

      if (isBuild) tag = 'build';
      else if (isEnv) tag = 'env-install';
      else if (isStatus) tag = 'status';

      if (isRoot) {
        tag = 'exec';
        if (preset === 'boot') {
          finishAt = Infinity;
        } else if (preset === 'error-root') {
          add(30, 'uid=2000(u0_a0) gid=2000(u0_a0) groups=2000(u0_a0) context=u:r:untrusted_app:s0\n');
          finishAt = 90;
        } else {
          add(30, 'uid=0(root) gid=0(root) groups=0(root) context=u:r:su:s0\n');
          finishAt = 90;
        }
      } else if (isStatus) {
        if (preset === 'error-status') {
          add(40, '[kf] 读取后端状态失败：rootfs 标记不可读\n', 'e');
          add(80, 'KF_ERROR=后端状态读取失败（预览模拟）\n');
          finishAt = 160; exitCode = 1; error = 'status failed (preview)';
        } else {
          add(20, previewStatusLine());
          finishAt = 60;
        }
      } else if (isEnv) {
        add(120, '[env] 校验环境包 SHA-256 …\n');
        add(380, '[env] 解压到 /data/local/tmp/kernelforge/rootfs（约 1–3 分钟）\n');
        add(820, '[env] 写入环境标记与 clang 配置\n');
        add(1050, '[env] 校验工具链 …\n');
        add(1250, 'KF_ENV=' + JSON.stringify({
          ok: true, version: String(CFG.ENV_VERSION || 'env-v1'),
          tar_sha256: 'd'.repeat(64), rootfs: '/data/local/tmp/kernelforge/rootfs'
        }) + '\n');
        add(1300, '[env] 环境已就绪，可开始编译\n');
        finishAt = 1450;
        onDone = function () { state.envInstalled = true; };
      } else if (isBuild) {
        var mm = /--manager\s+'?([A-Za-z0-9_-]+)/.exec(cmd);
        var sm = /--source\s+'?([A-Za-z0-9_-]+)/.exec(cmd);
        var mgr = (mm && mm[1] === 'sukisu') ? 'sukisu' : 'official';
        var src = sm ? sm[1] : 'builtin';
        add(120, 'KF_STAGE=prepare\n');
        add(160, '[kf] 准备源码（' + (src === 'builtin' ? '内置 Chopin 源 · pinned ' + PV.commit.slice(0, 12) : src === 'git' ? '自定义 Git 仓库' : '本机源码路径') + '）\n');
        add(320, '[kf] 工作目录 /data/local/tmp/kernelforge/host/src\n');
        add(600, 'KF_STAGE=patch\n');
        add(640, '[kf] 应用 ' + managerLabel(mgr) + ' 补丁集 …\n');
        add(880, '[kf] 补丁全部应用成功\n');
        if (preset === 'build-error') {
          add(1100, 'KF_STAGE=build\n');
          add(1180, '[kf] 开始编译 · jobs=1 · clang 13\n');
          add(1500, '[ 1/14] CC kernel/sched/core.o\n');
          add(1800, '  LD      vmlinux\n', 'e');
          add(1900, 'make: *** [Makefile:1189: vmlinux] Error 2\n', 'e');
          add(1980, 'KF_ERROR=编译失败：vmlinux 链接错误（预览模拟）\n');
          finishAt = 2100; exitCode = 1; error = 'build failed (preview)';
        } else if (preset === 'build') {
          stage(1100, 'build');
          add(1180, '[kf] 开始编译 · jobs=1 · clang 13\n');
          for (var i = 0; i < 90; i++) {
            add(1400 + i * 430, '[ ' + (i + 1) + '/120] CC drivers/' + (i % 3 === 0 ? 'gpu' : (i % 3 === 1 ? 'power' : 'input')) + '/mod_' + (i + 1) + '.o\n');
          }
          finishAt = Infinity;
        } else {
          stage(1100, 'build');
          add(1180, '[kf] 开始编译 · jobs=' + (src ? '' : '') + '1 · clang 13\n');
          add(1500, '[ 1/14] CC kernel/sched/core.o\n');
          add(1800, '[ 2/14] CC kernel/fork.o\n');
          add(2050, '[ 3/14] CC mm/memory.o\n');
          add(2300, '  LD      vmlinux\n');
          add(2500, '  OBJCOPY arch/arm64/boot/Image.gz\n');
          stage(2850, 'image');
          add(2920, '[kf] 生成 Image.gz 与 dtb\n');
          stage(3250, 'package');
          add(3320, '[kf] 打包 boot.img（Android boot header v2）\n');
          stage(3600, 'done');
          add(3680, '[kf] 计算 SHA-256 并写入结果\n');
          var result = previewResult(mgr, src);
          add(3820, 'KF_RESULT=' + JSON.stringify(result) + '\n');
          finishAt = 3950;
          onDone = function () { state.latest = result; };
        }
      } else if (isPm) {
        tag = 'exec';
        add(120, '[pm] 检测安装包签名…\n');
        add(420, '[pm] 安装到当前用户 0 …\n');
        add(820, 'Success\n');
        add(900, '[pm] 已安装 KernelSU v0.9.5 管理器（预览模拟）\n');
        finishAt = 980;
      } else {
        add(30, '[preview] ' + cmd + '\n');
        finishAt = 60;
      }

      sessions[id] = {
        id: id, cmd: cmd, tag: tag, start: startedAt, lines: lines,
        finishAt: finishAt, exitCode: exitCode, error: error, onDone: onDone, doneFired: false
      };
    }

    function fakePoll(id, sinceSeq) {
      var s = sessions[id];
      if (!s) {
        return JSON.stringify({
          lost: true, done: true, exitCode: -2,
          error: '会话不存在或已过期（应用可能被系统回收），请重新开始',
          chunks: [], hasMore: false
        });
      }
      var now = Date.now();
      var elapsed = now - s.start;
      var chunks = [];
      var lastSeq = sinceSeq || 0;
      for (var i = 0; i < s.lines.length; i++) {
        var ln = s.lines[i], seq = i + 1, at = ln.at;
        if (at > elapsed) break;
        if (seq <= (sinceSeq || 0)) continue;
        chunks.push([seq, ln.kind, ln.text]);
        lastSeq = seq;
      }
      var done = elapsed >= s.finishAt;
      if (done && !s.doneFired) {
        s.doneFired = true;
        if (s.onDone) { try { s.onDone(); } catch (e) { /* ignore */ } }
      }
      return JSON.stringify({
        lost: false, chunks: chunks, hasMore: false, lastSeq: lastSeq,
        firstSeq: s.lines.length ? 1 : 0, nextSeq: s.lines.length + 1,
        done: done, exitCode: done ? s.exitCode : null,
        error: done ? s.error : '', dropped: 0, cancelled: false,
        startedAt: s.start, tag: s.tag
      });
    }

    function fakePollDownload(id) {
      var d = downloads[id];
      if (!d) {
        return JSON.stringify({
          lost: true, state: 'error', error: '下载会话不存在或已过期，请重新开始',
          bytes: 0, total: -1
        });
      }
      var now = Date.now();
      var elapsed = now - d.start;
      var total = d.total;
      var ratio;
      if (d.mode === 'hold') ratio = 0.42 * Math.min(1, elapsed / 1400);
      else if (d.mode === 'error') ratio = 0.62 * Math.min(1, elapsed / d.dur);
      else ratio = Math.min(1, elapsed / d.dur);
      var bytes = Math.max(0, Math.floor(total * ratio));
      var stateName = 'running', error = null, sha = null, path = null;
      if (d.mode === 'done' && elapsed >= d.dur) {
        stateName = 'done'; bytes = total; sha = d.sha || 'e'.repeat(64); path = d.path;
      } else if (d.mode === 'error' && elapsed >= d.dur) {
        stateName = 'error'; error = d.fail || '下载失败（预览模拟）';
      }
      return JSON.stringify({
        lost: false, id: d.id, name: d.name, state: stateName, bytes: bytes, total: total,
        error: error, sha256: sha, path: path, startedAt: d.start
      });
    }

    return {
      getInfo: previewInfo,
      exec: function (id, command) {
        makeSession(id, command, Date.now());
      },
      poll: function (id, sinceSeq) { return fakePoll(id, sinceSeq); },
      download: function (id, url, name, sha, expectedSize) {
        var now = Date.now();
        var total = Number(expectedSize) > 0 ? Number(expectedSize) : (/env/i.test(String(name)) ? 18874368 : 8527498);
        var mode = 'done', dur = 1200;
        if (/env/i.test(String(name))) {
          if (preset === 'env-progress') { mode = 'hold'; dur = 1500; }
          else if (preset === 'env-error') { mode = 'error'; dur = 2600; }
          else if (preset === 'env-run') { dur = 2100; }
          else if (preset === 'env-ready') { dur = 850; }
        }
        downloads[id] = {
          id: id, name: name, total: total, sha: sha || '', mode: mode, dur: dur,
          start: now, path: downloadsDir + '/' + name,
          fail: '下载内容校验失败：SHA-256 与 config.js 不一致（预览模拟）'
        };
      },
      pollDownload: function (id) { return fakePollDownload(id); },
      cancel: function (id) {
        var s = sessions[id];
        if (s) { s.finishAt = 0; s.exitCode = 130; s.error = '已取消'; return true; }
        return false;
      },
      installBackend: function () {
        if (preset === 'error-backend') {
          return JSON.stringify({ ok: false, code: 'no_backend', error: '此安装包未内置后端脚本（assets/backend 为空）' });
        }
        return JSON.stringify({
          ok: true, files: 47,
          hostDir: base.hostDir || '/data/local/tmp/kernelforge/host',
          output: 'KF_BACKEND_INSTALLED=1'
        });
      },
      keepAlive: function () { /* preview: no foreground service */ },
      requestNotificationPermission: function () { /* preview: no-op */ },
      hasNotificationPermission: function () { return true; },
      openUrl: function () { return false; },
      copyText: function (text) {
        if (text == null) return false;
        try { return !!NATIVE.copyText(String(text)); } catch (e) { return false; }
      }
    };
  }

  // ---------------------------------------------------------- topbar / screen
  function updateTopbar() {
    var chip = $('status-chip'), txt = $('status-chip-text');
    if (!chip || !txt) return;
    var st = 'idle', label = '待机';
    if (S.screen === 'boot') {
      st = S.bootError ? 'error' : 'busy';
      label = S.bootError ? '自检未通过' : '自检中';
    } else if (S.screen === 'recovery') {
      st = 'warn'; label = '待恢复';
    } else if (S.task) {
      st = 'busy';
      label = S.task.kind === 'build' ? '编译中' : (S.task.kind === 'env' ? '装环境中' : '准备管理器');
    } else if (S.screen === 'build' && S.build && S.build.done && !S.build.ok) {
      st = 'error'; label = '编译失败';
    } else if (S.screen === 'result') {
      st = 'ok'; label = '已构建';
    } else if (S.screen === 'manager' && S.mgr && S.mgr.done && S.mgr.ok) {
      st = 'ready'; label = '管理器就绪';
    } else if (!S.env.installed && S.envFlow && S.envFlow.phase === 'error') {
      st = 'error'; label = '环境安装失败';
    } else if (S.env.installed) {
      st = 'ready'; label = '就绪';
    } else {
      st = 'warn'; label = '环境未就绪';
    }
    chip.setAttribute('data-state', st);
    txt.textContent = label;
    var pb = $('preview-badge');
    if (pb) pb.hidden = !S.preview;
  }

  function updateBackBtn() {
    var b = $('btn-back');
    if (!b) return;
    var hide = true;
    if (S.screen === 'boot' || S.screen === 'recovery' || S.screen === 'workbench') hide = true;
    else if (S.screen === 'env') hide = false;
    else if (S.screen === 'build') hide = false;
    else if (S.screen === 'result') hide = false;
    else if (S.screen === 'manager') hide = false;
    b.hidden = hide;
  }

  function setScreen(name, nav) {
    S.screen = name;
    if (nav !== undefined) S.nav = nav.slice();
    $$('.screen').forEach(function (el) {
      el.classList.toggle('active', el.getAttribute('data-screen') === name);
    });
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
    updateBackBtn();
    if (name === 'env') { renderEnv(); }
    if (name === 'result') { renderResult(); }
    if (name === 'manager') { renderManager(); }
    if (name === 'workbench') { syncCfgUI(); renderWorkbench(); tickAutoBuild(); }
    if (name === 'recovery') { /* handled by showRecovery */ }
    updateTopbar();
    renderDock();
  }

  // ------------------------------------------------------------ dock / CTA
  function envEffective() {
    var url = String(CFG.ENV_URL || '').trim();
    var sha = String(CFG.ENV_SHA256 || '').trim().toLowerCase();
    var size = Number(CFG.ENV_SIZE || 0) || 0;
    var version = String(CFG.ENV_VERSION || '1.0.0');
    if (S.preview) {
      if (S.preview === 'env-unreleased') return { ready: false, version: version, url: '', sha: '', size: 0 };
      return {
        ready: true, version: version,
        url: 'https://example.invalid/kernelforge-env-arm64-' + version + '.tar.gz',
        sha: 'd'.repeat(64), size: 18874368
      };
    }
    return {
      ready: /^https:\/\//i.test(url) && /^[0-9a-f]{64}$/.test(sha) && size > 0,
      version: version, url: url, sha: sha, size: size
    };
  }

  function tickAutoBuild() {
    if (S.screen !== 'workbench') { S.auto.sig = ''; S.auto.deadline = 0; return; }
    if (!autoEligible()) { S.auto.sig = ''; S.auto.deadline = 0; return; }
    var sig = buildSig();
    if (S.autoDoneSig === sig || S.autoOffSig === sig) { S.auto.sig = ''; S.auto.deadline = 0; return; }
    if (!validateBuildConfig(S.cfg, false).ok) { S.auto.sig = ''; S.auto.deadline = 0; return; }
    var now = Date.now();
    if (S.auto.sig !== sig || !S.auto.deadline) {
      S.auto.sig = sig;
      S.auto.deadline = now + AUTO_MS;
    }
    if (now >= S.auto.deadline) {
      S.auto.sig = ''; S.auto.deadline = 0;
      S.autoDoneSig = sig;
      startBuild();
    }
  }

  function renderCta() {
    var bar = $('cta-bar'), btn = $('cta-start'), label = $('cta-label');
    var kicker = $('cta-kicker'), state = $('cta-state'), cancel = $('cta-cancel');
    if (!bar || !btn || !label || !kicker || !state) return;
    bar.hidden = true;
    if (cancel) cancel.hidden = true;
    if (S.screen !== 'workbench') return;
    bar.hidden = false;
    btn.dataset.mode = 'build';
    if (S.task) {
      btn.disabled = true;
      kicker.textContent = '任务进行中';
      if (S.task.kind === 'env') {
        label.textContent = '环境安装中…';
        state.textContent = '正在下载并安装编译环境，可在底部状态条查看进度';
      } else if (S.task.kind === 'manager') {
        label.textContent = '管理器安装中…';
        state.textContent = '正在下载并安装官方管理器 APK，完成后可继续编译';
      } else {
        label.textContent = '编译中…';
        state.textContent = '请等待当前任务完成，可在底部状态条查看进度';
      }
      return;
    }
    if (!S.env.installed) {
      var e = envEffective();
      var envErr = S.envFlow && S.envFlow.phase === 'error';
      btn.dataset.mode = 'env';
      btn.disabled = false;
      kicker.textContent = envErr ? '环境未完成' : '编译环境';
      label.textContent = e.ready ? (envErr ? '重试环境安装' : '安装编译环境') : '重新检测环境';
      state.textContent = envErr
        ? (S.envFlow.error || '环境安装未完成，点击重试')
        : (e.ready
          ? '环境尚未安装；完成安装后才能编译'
          : '环境包尚未发布；当前只能准备管理器与查看状态');
      return;
    }
    var sig = buildSig();
    if (!validateBuildConfig(S.cfg, false).ok) {
      btn.disabled = true;
      kicker.textContent = '配置未完成';
      label.textContent = '开始编译';
      state.textContent = validateBuildConfig(S.cfg, true).message || '请补全编译配置';
      return;
    }
    var counting = S.auto.sig === sig && S.auto.deadline && Date.now() < S.auto.deadline && autoEligible();
    if (counting) {
      var left = Math.max(1, Math.ceil((S.auto.deadline - Date.now()) / 1000));
      btn.disabled = false;
      kicker.textContent = '即将自动编译';
      label.textContent = '立即开始';
      state.textContent = left + ' 秒后自动开始';
      if (cancel) { cancel.hidden = false; cancel.textContent = '取消自动开始'; }
    } else if (S.autoDoneSig === sig) {
      btn.disabled = false;
      kicker.textContent = '相同配置';
      label.textContent = '重新编译';
      state.textContent = '此配置已编译；修改选项后会重新自动编译';
    } else if (S.autoOffSig === sig) {
      btn.disabled = false;
      kicker.textContent = '已取消自动';
      label.textContent = '开始编译';
      state.textContent = '已取消自动开始；点此开始，或修改选项重新倒计时';
    } else {
      btn.disabled = false;
      kicker.textContent = '准备就绪';
      label.textContent = '开始编译';
      state.textContent = (S.touched.manager && S.touched.source)
        ? '配置就绪，3 秒后自动开始…'
        : '选好管理器与内核源，3 秒后自动编译';
    }
  }

  function renderDock() {
    var dock = $('dock'), ab = $('active-bar'), cb = $('cta-bar'), at = $('active-bar-text');
    if (!dock) return;
    if (S.screen === 'boot' || S.screen === 'recovery') { dock.hidden = true; return; }
    var showActive = false, text = '';
    if (S.task) {
      var taskScreen = S.task.kind === 'env' ? 'env' : (S.task.kind === 'build' ? 'build' : 'manager');
      if (S.screen !== taskScreen) {
        showActive = true;
        if (S.task.kind === 'build') {
          text = '正在编译内核 · ' + fmtShort(Date.now() - S.task.startedAt) + ' · 查看';
        } else if (S.task.kind === 'env') {
          var flow = S.envFlow || {};
          if (flow.phase === 'download') {
            var pct = (flow.total > 0) ? Math.min(100, Math.floor((flow.bytes || 0) * 100 / flow.total)) + '%' : '…';
            text = '正在下载编译环境 · ' + pct + ' · 查看';
          } else if (flow.phase === 'verify') {
            text = '正在核对环境安装结果 · 查看';
          } else {
            text = '正在安装编译环境 · 查看';
          }
        } else {
          text = '正在准备管理器 APK · 查看';
        }
      }
    }
    if (!showActive && S.screen !== 'workbench') { dock.hidden = true; return; }
    dock.hidden = false;
    if (ab) ab.hidden = !showActive;
    if (at) at.textContent = text;
    if (cb) cb.hidden = S.screen !== 'workbench';
    if (S.screen === 'workbench') renderCta();
  }

  // ------------------------------------------------------ backend / task helpers
  function parseJ(v) {
    if (typeof v === 'string') {
      try { return JSON.parse(v); } catch (e) { return null; }
    }
    return v;
  }
  function refreshInfo() {
    try {
      var o = parseJ(B.getInfo());
      if (o && typeof o === 'object') {
        for (var k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) S.info[k] = o[k]; }
        S.lastInfoAt = Date.now();
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  function keepAliveOn(text) {
    try { B.keepAlive(true, String(text || '内核工坊任务进行中').slice(0, 80)); } catch (e) { /* ignore */ }
  }
  function keepAliveOff() {
    try { B.keepAlive(false, ''); } catch (e) { /* ignore */ }
  }
  function applyStatus(st) {
    if (!st || typeof st !== 'object' || st.ok === false) return false;
    S.status = st;
    if (st.env && typeof st.env === 'object') {
      S.env.installed = !!st.env.installed;
      S.env.version = String(st.env.version || S.env.version || '');
      S.env.clang = String(st.env.clang || '');
      S.env.rootfs = String(st.env.rootfs || '');
    }
    if (st.latest && typeof st.latest === 'object') S.latest = st.latest;
    else if (st.latest === null) S.latest = null;
    if (typeof st.public_dir === 'string' && st.public_dir) S.info.publicDir = st.public_dir;
    if (typeof st.work_dir === 'string' && st.work_dir) S.info.workDir = st.work_dir;
    return true;
  }
  function buildSig(c) {
    c = c || S.cfg || defaultsCfg();
    var extra = c.source === 'git'
      ? ('git:' + String(c.repo || '').trim() + '#' + String(c.ref || '').trim())
      : (c.source === 'local' ? ('local:' + String(c.path || '').trim()) : 'builtin');
    return [c.manager, c.source, c.jobs, extra].join('~');
  }
  function focusField(id) {
    var el = $(id);
    if (!el) return;
    try { el.focus(); } catch (e) { /* ignore */ }
    try { if (el.scrollIntoView) el.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
  }
  function validateBuildConfig(cfg, interactive) {
    cfg = cfg || S.cfg;
    if (cfg.manager !== 'official' && cfg.manager !== 'sukisu') {
      return { ok: false, field: null, message: '请选择管理器（官方 KernelSU 或 SukiSU）。' };
    }
    if (cfg.source !== 'builtin' && cfg.source !== 'git' && cfg.source !== 'local') {
      return { ok: false, field: null, message: '请选择内核源（内置 / Git / 本机路径）。' };
    }
    if (cfg.jobs !== '1' && cfg.jobs !== '2') {
      return { ok: false, field: null, message: '请选择并发数（1 或 2）。' };
    }
    if (cfg.source === 'git') {
      var repo = String(cfg.repo || '').trim(), ref = String(cfg.ref || '').trim();
      if (!/^https?:\/\/\S+$/i.test(repo)) {
        if (interactive) focusField('in-repo');
        return { ok: false, field: 'in-repo', message: '请填写以 http:// 或 https:// 开头的仓库地址。' };
      }
      if (!ref || /\s/.test(ref)) {
        if (interactive) focusField('in-ref');
        return { ok: false, field: 'in-ref', message: '请填写 Ref（分支、标签或 commit，不能含空格）。' };
      }
    }
    if (cfg.source === 'local') {
      var p = String(cfg.path || '').trim();
      if (!p || p.charAt(0) !== '/' || /[\r\n]/.test(p)) {
        if (interactive) focusField('in-path');
        return { ok: false, field: 'in-path', message: '请填写以 / 开头的本机绝对路径。' };
      }
    }
    return { ok: true, field: null, message: '' };
  }
  function buildCmd(cfg) {
    var cmd = 'sh ' + shq(hostBin()) + ' build --manager ' + shq(cfg.manager) + ' --source ' + shq(cfg.source);
    if (cfg.source === 'git') cmd += ' --repo ' + shq(String(cfg.repo || '').trim()) + ' --ref ' + shq(String(cfg.ref || '').trim());
    else if (cfg.source === 'local') cmd += ' --path ' + shq(String(cfg.path || '').trim());
    cmd += ' --jobs ' + shq(String(cfg.jobs));
    return cmd;
  }
  function autoEligible() {
    if (!S.env.installed || S.task || S.settingsOpen) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    return !!(S.touched.manager && S.touched.source);
  }

  // --------------------------------------------------------------- simple exec
  function execSimple(command, timeoutMs, cb) {
    var id = nextId('x'), start = Date.now(), since = 0, stdout = '', stderr = '';
    var done = false, fails = 0;
    function finish(res) {
      if (done) return;
      done = true;
      clearInterval(timer);
      cb(res);
    }
    try { B.exec(id, command); } catch (e) {
      finish({ ok: false, id: id, exitCode: -1, error: '无法启动命令：' + ((e && e.message) || e), stdout: '', stderr: '', timedOut: false, lost: false });
      return;
    }
    var timer = setInterval(function () {
      if (done) { clearInterval(timer); return; }
      var p = null;
      try { p = parseJ(B.poll(id, since)); } catch (e) { p = null; }
      if (!p || typeof p !== 'object') {
        fails += 1;
        if (fails >= 10) finish({ ok: false, id: id, exitCode: -1, error: '无法读取命令状态', stdout: stdout, stderr: stderr, timedOut: false, lost: false });
        return;
      }
      fails = 0;
      if (p.lost) {
        finish({ ok: false, id: id, exitCode: -2, error: p.error || '会话不存在或已过期', stdout: stdout, stderr: stderr, timedOut: false, lost: true });
        return;
      }
      if (p.chunks && p.chunks.length) {
        for (var i = 0; i < p.chunks.length; i++) {
          var c = p.chunks[i], txt = String(c[2] == null ? '' : c[2]);
          if (c[1] === 'e') { stderr = tail(stderr + txt, 60000); }
          else { stdout = tail(stdout + txt, 400000); }
        }
      }
      if (p.lastSeq != null && p.lastSeq > since) since = p.lastSeq;
      if (p.done && !p.hasMore) {
        finish({
          ok: p.exitCode === 0, id: id,
          exitCode: p.exitCode == null ? -1 : p.exitCode,
          error: p.error || '', stdout: stdout, stderr: stderr,
          timedOut: false, lost: false
        });
        return;
      }
      if (Date.now() - start > timeoutMs) {
        try { B.cancel(id); } catch (e) { /* ignore */ }
        finish({ ok: false, id: id, exitCode: -3, error: '操作超时', stdout: stdout, stderr: stderr, timedOut: true, lost: false });
      }
    }, 150);
  }

  // ----------------------------------------------------------------- boot flow
  function fillBootInfo() {
    var d = deviceInfo();
    var bd = $('boot-device'), bo = $('boot-os'), bk = $('boot-kernel');
    if (bd) bd.textContent = [S.info.model, d.device].filter(Boolean).join(' · ') || '—';
    if (bo) bo.textContent = S.info.android ? ('Android ' + S.info.android + (S.info.sdkInt ? ' · SDK ' + S.info.sdkInt : '')) : '—';
    if (bk) bk.textContent = S.info.kernel || '—';
  }
  function bootSetCheck(name, state, detail, stateText) {
    var li = document.querySelector('#boot-checks .check[data-check="' + name + '"]');
    if (!li) return;
    li.setAttribute('data-state', state || '');
    var stEl = li.querySelector('.check-state');
    if (stEl) stEl.textContent = stateText || ({ run: '进行', ok: '通过', fail: '失败', warn: '警告' })[state] || '等待';
    var dEl = li.querySelector('.check-detail');
    if (dEl && detail != null) dEl.textContent = detail;
  }
  function resetBootUI() {
    var err = $('boot-error'), hint = $('boot-hint'), actions = $('boot-actions');
    if (err) err.hidden = true;
    if (hint) { hint.hidden = true; hint.textContent = ''; }
    if (actions) actions.hidden = true;
    ['root', 'backend', 'status', 'env'].forEach(function (n) { bootSetCheck(n, '', '等待中…', '等待'); });
    var pre = $('boot-diag');
    if (pre) pre.textContent = '';
    var box = $('boot-diag-box');
    if (box) box.open = false;
    var retry = $('boot-retry');
    if (retry) retry.disabled = false;
  }
  function bootDiag(line) {
    S.bootLog.push(String(line));
    S.bootDiagText = tail(S.bootLog.join('\n'), 10000);
    var pre = $('boot-diag');
    if (pre) pre.textContent = S.bootDiagText;
  }
  function bootFail(title, msg, diag) {
    S.bootError = true;
    if (diag != null) S.bootDiagText = String(diag);
    var err = $('boot-error');
    if (err) err.hidden = false;
    if ($('boot-error-title')) $('boot-error-title').textContent = title || '自检未通过';
    if ($('boot-error-msg')) $('boot-error-msg').textContent = msg || '';
    if ($('boot-error-diag')) $('boot-error-diag').textContent = S.bootDiagText;
    if ($('boot-diag')) $('boot-diag').textContent = S.bootDiagText;
    var hint = $('boot-hint'), actions = $('boot-actions'), box = $('boot-diag-box');
    if (hint) hint.hidden = true;
    if (actions) actions.hidden = true;
    if (box) box.open = false;
    updateTopbar();
  }
  function execDiag(cmd, r) {
    var s = '$ ' + cmd + '\n';
    s += 'exit=' + (r.exitCode == null ? '—' : r.exitCode) + (r.timedOut ? ' (超时，已取消)' : '') + (r.lost ? ' (会话丢失)' : '') + '\n';
    if (r.error) s += 'error: ' + r.error + '\n';
    if (r.stderr) s += 'stderr:\n' + tail(r.stderr, 2000) + '\n';
    if (r.stdout) s += 'stdout:\n' + tail(r.stdout, 2000) + '\n';
    return s;
  }

  function runBoot() {
    if (S.task) { toast('当前有任务正在进行，稍后再试'); return; }
    if (S.settingsOpen) closeSettings();
    S.bootToken += 1;
    var token = S.bootToken;
    S.bootError = false;
    S.backendReady = false;
    S.bootLog = [];
    S.bootDiagText = '';
    S.auto.sig = ''; S.auto.deadline = 0;
    S.touched = { manager: false, source: false };
    S.envFlow = null;
    S.envAutoStarted = false;
    S.recPending = null;
    S.recStatus = null;
    S.recBusy = false;
    S.recBenchRow = false;
    S.mgr = null;
    resetBootUI();
    fillBootInfo();
    setScreen('boot', []);
    updateTopbar();
    bootSetCheck('root', 'run', '等待 root 授权（最长 90 秒）…');
    bootDiag('$ id');
    execSimple('id', 90000, function (r) {
      if (token !== S.bootToken) return;
      if (r.timedOut || r.lost || !r.ok || !/\buid=0\b/.test(r.stdout || '')) {
        var title = '无法获取 root 权限';
        var msg;
        if (r.timedOut) msg = '等待 root 授权超时（90 秒）。请在 root 管理器中允许本应用后重试；若已拒绝，请重新打开应用。';
        else if (r.lost) msg = 'root 检查会话丢失：' + (r.error || '会话不存在或已过期') + '。请重新自检。';
        else if (r.ok) msg = '当前进程不是 root（未检测到 uid=0）。请在 root 管理器中授予本应用 root 权限后重试。';
        else msg = 'root 检查失败：' + (r.error || ('退出码 ' + r.exitCode)) + '。请确认 root 可用后重试。';
        bootSetCheck('root', 'fail', r.timedOut ? '等待超时（90 秒）' : (r.lost ? '会话丢失' : '未获得 uid=0'));
        bootFail(title, msg, S.bootLog.join('\n') + '\n\n' + execDiag('id', r));
        return;
      }
      bootSetCheck('root', 'ok', 'uid=0 · root 已授权');
      bootDiag('  → uid=0');
      setTimeout(function () { if (token === S.bootToken) backendStep(token); }, 80);
    });
  }

  function backendErrInfo(res) {
    var code = (res && res.code) || '';
    if (code === 'no_backend') return { title: '安装包未内置后端脚本', msg: '此安装包未内置后端脚本（assets/backend 为空），无法继续。请安装包含完整后端的 APK。' };
    if (code === 'copy_failed') return { title: '释放后端脚本失败', msg: ((res && res.error) || '无法把后端脚本写入 host/') + '。请确认 root 正常、存储可用后重试。' };
    if (code === 'timeout') return { title: '释放后端脚本超时', msg: ((res && res.error) || '写入后端脚本超时') + '。请重试；若反复超时，请重启设备后再试。' };
    if (code === 'preview') return { title: '预览模式已禁用后端释放', msg: '当前为预览模式，原生层不会释放后端。请从正常入口启动应用。' };
    return { title: '释放后端脚本失败', msg: (res && res.error) || ('未知错误' + (code ? '（' + code + '）' : '')) };
  }

  function backendStep(token) {
    bootSetCheck('backend', 'run', '正在写入 host/ …');
    bootDiag('$ installBackend()');
    setTimeout(function () {
      if (token !== S.bootToken) return;
      var raw = '', res = null, parseErr = false;
      try {
        raw = B.installBackend();
        res = (typeof raw === 'string') ? JSON.parse(raw) : raw;
      } catch (e) {
        parseErr = true;
        res = null;
        raw = raw || String((e && e.message) || e);
      }
      bootDiag('  → ' + tail(String(raw == null ? '' : raw), 3000));
      if (parseErr || !res || typeof res !== 'object') {
        bootSetCheck('backend', 'fail', '返回无法解析');
        bootFail('释放后端脚本失败', '释放后端的返回无法解析，无法继续。请重新安装 APK 或重试。', S.bootLog.join('\n') + '\n\n$ installBackend()\nraw: ' + tail(String(raw), 2000));
        return;
      }
      if (!res.ok) {
        var info = backendErrInfo(res);
        bootSetCheck('backend', 'fail', res.code || '失败');
        bootFail(info.title, info.msg, S.bootLog.join('\n') + '\n\n$ installBackend()\ncode=' + (res.code || '—') + '\n' + tail(String(res.output || ''), 2000));
        return;
      }
      S.backendReady = true;
      bootSetCheck('backend', 'ok', (Number(res.files) || 0) + ' 个文件已写入 host/');
      setTimeout(function () { if (token === S.bootToken) statusStep(token); }, 80);
    }, 70);
  }

  function statusFail(token, title, msg, r, extra) {
    if (token !== S.bootToken) return;
    bootSetCheck('status', 'fail', '读取失败');
    var diag = S.bootLog.join('\n') + '\n\n' + (r ? execDiag(cmdStatus(), r) : '') + (extra || '');
    bootFail(title || '无法读取后端状态', msg || '读取后端状态失败，请重试。', diag);
  }

  function statusStep(token) {
    bootSetCheck('status', 'run', 'kf status --json');
    bootDiag('$ sh ' + hostBin() + ' status --json');
    execSimple(cmdStatus(), 25000, function (r) {
      if (token !== S.bootToken) return;
      if (r.timedOut) {
        statusFail(token, '读取后端状态超时', '后端未在 25 秒内返回状态。请确认 root 有效后重新自检。', r);
        return;
      }
      if (r.lost) { statusFail(token, '无法读取后端状态', '读取状态的会话丢失：' + (r.error || '会话不存在或已过期') + '。请重新自检。', r); return; }
      bootDiag('  → exit=' + r.exitCode + (r.error ? ' · ' + r.error : ''));
      var m = extractMarker(r.stdout, 'KF_STATUS');
      if (!m.present) {
        var errM = extractMarker(r.stdout, 'KF_ERROR');
        statusFail(token, '无法读取后端状态', '后端输出中没有 KF_STATUS 标记（退出码 ' + r.exitCode + '）。' + (errM.present ? ' ' + errM.raw : ''), r);
        return;
      }
      if (m.parseError || !m.value || typeof m.value !== 'object') {
        statusFail(token, '无法读取后端状态', 'KF_STATUS 无法解析为 JSON。请查看诊断输出或重试。', r, '\nKF_STATUS raw: ' + tail(m.raw, 1500));
        return;
      }
      var st = m.value;
      if (st.ok === false) {
        statusFail(token, '后端状态异常', '后端返回 ok=false：' + (st.error || '未知原因') + '。请重新自检。', r, '\nKF_STATUS: ' + tail(m.raw, 1500));
        return;
      }
      if (!applyStatus(st)) {
        statusFail(token, '后端状态异常', '后端状态对象无效，无法读取环境信息。', r, '\nKF_STATUS: ' + tail(m.raw, 1500));
        return;
      }
      bootSetCheck('status', 'ok', '后端 ' + (st.backend_version || '—') + ' · 只读');
      var eff = envEffective();
      var hint = $('boot-hint');
      if (S.env.installed) {
        bootSetCheck('env', 'ok', '版本 ' + (S.env.version || eff.version || '—') + (S.env.clang ? ' · clang ' + S.env.clang : ''));
        if (hint) { hint.hidden = true; hint.textContent = ''; }
      } else if (eff.ready) {
        bootSetCheck('env', 'warn', '未安装 · 将自动下载并安装（' + fmtBytes(eff.size) + '）');
        if (hint) {
          hint.hidden = false;
          hint.textContent = '编译环境尚未安装：进入后将自动下载并安装（' + fmtBytes(eff.size) + '），无需手动点击开始。';
        }
      } else {
        bootSetCheck('env', 'warn', '未安装 · 环境包尚未发布');
        if (hint) {
          hint.hidden = false;
          hint.textContent = '环境包尚未发布：当前可先进入工作台准备管理器 APK；环境包发布后再安装编译环境。';
        }
      }
      S.bootError = false;
      S.touched = { manager: false, source: false };
      S.autoDoneSig = '';
      S.autoOffSig = '';
      S.auto.sig = '';
      S.auto.deadline = 0;
      S.envAutoStarted = false;
      setTimeout(function () {
        if (token !== S.bootToken) return;
        if (S.env.installed) setScreen('workbench', []);
        else setScreen('env', ['workbench']);
      }, 420);
    });
  }

  // ---------------------------------------------------------------- recovery
  function showRecovery(pending) {
    S.bootToken += 1;
    S.task = null;
    S.recPending = pending || null;
    S.recStatus = null;
    S.recBusy = false;
    S.recBenchRow = false;
    S.bootError = false;
    if (S.settingsOpen) closeSettings();
    var p = pending || null;
    var kindTxt = p ? (p.kind === 'build' ? '内核编译' : '编译环境安装') : '未知（会话记录缺失）';
    if ($('rec-kind')) $('rec-kind').textContent = kindTxt;
    if ($('rec-since')) $('rec-since').textContent = (p && p.startedAt) ? fmtDateTime(p.startedAt) : '—';
    var explain = '为避免覆盖可能仍在使用的后端脚本，本次启动没有自动释放后端。';
    if (p && p.kind === 'build' && p.cfg) {
      explain = '上次配置：' + cfgSummary(normalizeCfg(p.cfg)) + '。' + explain;
    }
    if ($('rec-explain')) $('rec-explain').textContent = explain;
    if ($('rec-status')) { $('rec-status').hidden = true; $('rec-status').className = 'panel'; }
    if ($('rec-status-in')) $('rec-status-in').innerHTML = '';
    if ($('rec-check')) {
      $('rec-check').disabled = false;
      $('rec-check').textContent = '检查后端状态（只读）';
      $('rec-check').parentNode.hidden = false;
    }
    if ($('rec-reset')) { $('rec-reset').hidden = false; $('rec-reset').disabled = false; }
    if ($('rec-bench-row')) $('rec-bench-row').hidden = true;
    if ($('rec-caution')) $('rec-caution').hidden = false;
    if ($('rec-diag-box')) $('rec-diag-box').open = false;
    if ($('rec-diag')) $('rec-diag').textContent = '';
    setScreen('recovery', []);
    updateTopbar();
    renderDock();
  }

  function recDiagFail(title, msg, diag) {
    var panel = $('rec-status'), box = $('rec-diag-box'), pre = $('rec-diag');
    if (panel) {
      panel.hidden = false;
      panel.className = 'panel panel-danger';
      var inner = $('rec-status-in');
      if (inner) inner.innerHTML = '';
      if (inner) {
        inner.innerHTML = '<div class="state-head"><span class="stamp danger">失败</span><h3>' + esc(title) + '</h3></div><p>' + esc(msg) + '</p>';
      }
    }
    if (pre) pre.textContent = diag || '';
    if (box) box.open = true;
    updateTopbar();
  }

  function recCheck() {
    if (S.recBusy || S.task) return;
    S.recBusy = true;
    refreshInfo();
    var btn = $('rec-check');
    if (btn) { btn.disabled = true; btn.textContent = '检查中…'; }
    execSimple(cmdStatus(), 25000, function (r) {
      S.recBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = '检查后端状态（只读）'; }
      if (r.timedOut) {
        recDiagFail('读取后端状态超时', '后端未在 25 秒内返回状态。请稍后重试，或确认任务已停止后重新释放后端。', execDiag(cmdStatus(), r));
        return;
      }
      if (r.lost) {
        recDiagFail('读取后端状态失败', '状态会话丢失：' + (r.error || '会话不存在或已过期') + '。请重试，或重新释放后端。', execDiag(cmdStatus(), r));
        return;
      }
      var m = extractMarker(r.stdout, 'KF_STATUS');
      if (!r.ok || !m.present || m.parseError || !m.value || typeof m.value !== 'object') {
        var errM = extractMarker(r.stdout, 'KF_ERROR');
        recDiagFail('后端状态读取失败', '没有读到有效的 KF_STATUS（退出码 ' + r.exitCode + '）。' + (errM.present ? ' ' + errM.raw : ''), execDiag(cmdStatus(), r));
        return;
      }
      if (m.value.ok === false) {
        recDiagFail('后端状态异常', '后端返回 ok=false：' + (m.value.error || '未知原因') + '。', execDiag(cmdStatus(), r) + '\nKF_STATUS=' + tail(m.raw, 2000));
        return;
      }
      if (!applyStatus(m.value)) {
        recDiagFail('后端状态异常', '后端状态对象无效，无法读取环境信息。', execDiag(cmdStatus(), r) + '\nKF_STATUS=' + tail(m.raw, 2000));
        return;
      }
      S.backendReady = true;
      S.recStatus = m.value;
      S.recBenchRow = true;
      refreshInfo();
      // 成功面板
      var panel = $('rec-status');
      if (panel) { panel.hidden = false; panel.className = 'panel'; }
      var inner = $('rec-status-in');
      var dev = m.value.device || {};
      var rows = [];
      rows.push(['后端版本', m.value.backend_version || '—']);
      rows.push(['设备', [dev.model, dev.device, 'Android ' + (dev.android || '—')].filter(Boolean).join(' · ') || '—']);
      rows.push(['槽位', 'slot ' + (dev.slot || '—')]);
      rows.push(['编译环境', S.env.installed ? ('已安装 · ' + (S.env.version || '—') + (S.env.clang ? ' · clang ' + S.env.clang : '')) : '未安装']);
      rows.push(['最近构建', S.latest ? ((S.latest.manager_label || managerLabel(S.latest.manager)) + ' · ' + (S.latest.built_at || '—')) : '暂无']);
      var act = (S.info.activeSessions || []);
      rows.push(['活动会话', act.length ? (act.length + ' 个（' + act.map(function (x) { return x.tag; }).join(', ') + '）') : '无']);
      var dl = (S.info.activeDownloads || []);
      if (dl.length) rows.push(['活动下载', dl.length + ' 个']);
      var html = '<div class="rec-ok"><i class="led"></i>后端状态读取成功 · 只读检查，未写入任何文件</div><dl class="kv">';
      for (var i = 0; i < rows.length; i++) html += '<dt>' + esc(rows[i][0]) + '</dt><dd>' + esc(rows[i][1]) + '</dd>';
      html += '</dl>';
      if (act.length) html += '<p class="hint">仍有活动会话在运行；若为上次任务，请等待其结束或确认后再重新释放后端。</p>';
      if (inner) inner.innerHTML = html;
      if ($('rec-diag-box')) $('rec-diag-box').open = false;
      if ($('rec-diag')) $('rec-diag').textContent = '';
      if (btn) btn.parentNode.hidden = true;
      if ($('rec-bench-row')) $('rec-bench-row').hidden = false;
      updateTopbar();
      renderDock();
    });
  }

  function recReboot() {
    if (S.task || S.recBusy) return;
    S.recPending = null;
    S.recStatus = null;
    S.recBenchRow = false;
    clearPending();
    S.backendReady = false;
    runBoot();
  }

  function recBench() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    if (!S.recStatus) { toast('请先检查后端状态（只读）'); return; }
    S.backendReady = true;
    S.recPending = null;
    S.recStatus = null;
    S.recBenchRow = false;
    clearPending();
    S.envFlow = null;
    S.envAutoStarted = false;
    S.autoDoneSig = '';
    S.autoOffSig = '';
    S.auto.sig = '';
    S.auto.deadline = 0;
    S.touched = { manager: false, source: false };
    S.bootError = false;
    refreshInfo();
    setScreen('workbench', []);
    updateTopbar();
    renderDock();
  }

  // ---------------------------------------------------------------- environment
  var ENV_MARKER_RE = /^[ \t]*KF_[A-Z0-9_]+(\s*=|$)/;
  function envFileName(eff) {
    try {
      var u = new URL(eff.url);
      var b = u.pathname.split('/').pop() || '';
      if (/^[A-Za-z0-9._-]{1,128}$/.test(b)) return b;
    } catch (e) { /* ignore */ }
    var v = String(eff.version || 'env').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40);
    return 'kernelforge-env-arm64-' + v + '.tar.gz';
  }
  function envLogOnLine(line) { return ENV_MARKER_RE.test(line); }
  function ensureEnvTerm() {
    if (!S.envFlow) return null;
    if (!S.envFlow.term) {
      S.envFlow.term = new Term($('env-log'), $('env-log-meta'), null, {
        empty: '等待环境安装输出…',
        onLine: envLogOnLine
      });
    }
    var wrap = $('env-log-wrap');
    if (wrap) wrap.hidden = false;
    return S.envFlow.term;
  }
  function envPct(flow) {
    if (!flow || !flow.total || flow.total <= 0) return 0;
    return Math.max(0, Math.min(100, Math.floor((Number(flow.bytes) || 0) * 100 / flow.total)));
  }
  function panelActions(btns) {
    var h = '';
    for (var i = 0; i < btns.length; i++) {
      h += '<button class="' + (btns[i][2] || 'btn btn-ghost btn-sm') + '" type="button" data-act="' + btns[i][1] + '">' + esc(btns[i][0]) + '</button>';
    }
    return '<div class="panel-actions">' + h + '</div>';
  }
  function renderEnv() {
    var eff = envEffective();
    var inst = S.env.installed;
    var ver = S.env.version || eff.version || '—';
    if ($('env-ver')) $('env-ver').textContent = ver;
    if ($('env-size-label')) $('env-size-label').textContent = eff.size > 0 ? fmtBytes(eff.size) : '—';
    if ($('env-sha-label')) $('env-sha-label').textContent = eff.sha || '—';
    if ($('env-free')) $('env-free').textContent = (Number(S.info.freeBytes) > 0) ? fmtBytes(S.info.freeBytes) : '—';
    var flow = S.envFlow;
    var wrap = $('env-log-wrap');
    if (wrap) wrap.hidden = !(flow && flow.term);
    var host = $('env-state');
    if (!host) return;
    var html = '';
    if (inst) {
      html = '<div class="panel panel-ok">' +
        '<div class="state-head"><span class="stamp pass">就绪</span><h3>编译环境已就绪</h3></div>' +
        '<p>版本 ' + esc(ver) + (S.env.clang ? ' · clang ' + esc(S.env.clang) : '') + '。工具链、源码与补丁均已校验，可以开始编译。</p>' +
        panelActions([['进入工作台', 'to-bench', 'btn btn-primary btn-sm']]) +
        '</div>';
    } else if (S.task && S.task.kind === 'env' && flow && (flow.phase === 'download' || flow.phase === 'verify' || flow.phase === 'install')) {
      if (flow.phase === 'download') {
        var pct = envPct(flow);
        var tot = Number(flow.total) > 0 ? fmtBytes(flow.total) : '—';
        html = '<div class="panel">' +
          '<div class="phase-head"><span class="phase-step">下载环境包</span><span class="phase-pct mono">' + pct + '%</span></div>' +
          '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
          '<div class="phase-meta">' + fmtBytes(flow.bytes || 0) + ' / ' + tot + ' · ' + (flow.resumed ? '继续未完成的下载' : '正在下载') + '；完成后自动校验 SHA-256 并安装</div>' +
          '</div>';
      } else if (flow.phase === 'install') {
        html = '<div class="panel">' +
          '<div class="phase-head"><span class="phase-step">解压安装编译环境</span><span class="phase-pct mono">…</span></div>' +
          '<div class="bar indet"><i></i></div>' +
          '<div class="phase-meta">' + (flow.resumed ? '已重新连接安装会话；' : '') + '正在解压 rootfs 并配置 clang 工具链。请保持充电、不要关机（约 1–3 分钟，视机型而定）。</div>' +
          '</div>';
      } else {
        html = '<div class="panel">' +
          '<div class="phase-head"><span class="phase-step">核对安装结果</span><span class="phase-pct mono">…</span></div>' +
          '<div class="bar indet"><i></i></div>' +
          '<div class="phase-meta">正在读取后端状态，确认环境标记与工具链可用…</div>' +
          '</div>';
      }
    } else if (flow && flow.phase === 'error') {
      var title = flow.errorPhase === 'install' ? '环境安装失败' : (flow.errorPhase === 'precheck' ? '环境准备未完成' : '环境下载失败');
      var retryLabel = (flow.errorPhase === 'install' && flow.localPath) ? '重试安装' : (flow.errorPhase === 'precheck' ? '重试' : '重试下载并安装');
      html = '<div class="panel panel-danger">' +
        '<div class="state-head"><span class="stamp danger">失败</span><h3>' + title + '</h3></div>' +
        '<p>' + esc(flow.error || '环境准备失败') + '</p>' +
        (flow.diag ? '<pre class="boot-diag mono">' + esc(flow.diag) + '</pre>' : '') +
        panelActions([
          [retryLabel, 'env-retry', 'btn btn-primary btn-sm'],
          ['重新检测', 'env-recheck', 'btn btn-ghost btn-sm'],
          ['先去工作台', 'to-bench', 'btn btn-ghost btn-sm']
        ]) +
        '</div>';
    } else if (!eff.ready) {
      html = '<div class="panel panel-warn">' +
        '<div class="state-head"><span class="stamp warn">待发布</span><h3>环境包尚未发布</h3></div>' +
        '<p>config.js 中还没有有效的环境包地址与校验值。当前可先进入工作台准备管理器 APK；环境包发布后，点「重新检测」即可自动下载安装。</p>' +
        panelActions([
          ['重新检测', 'env-recheck', 'btn btn-primary btn-sm'],
          ['先去工作台', 'to-bench', 'btn btn-ghost btn-sm']
        ]) +
        '</div>';
    } else {
      html = '<div class="panel">' +
        '<div class="state-head"><span class="stamp warn">待安装</span><h3>编译环境尚未安装</h3></div>' +
        '<p>环境包 ' + esc(eff.version) + '（' + fmtBytes(eff.size) + '）将自动下载、校验 SHA-256 并解压安装。全部在这台手机上完成。</p>' +
        panelActions([
          ['下载并安装', 'env-retry', 'btn btn-primary btn-sm'],
          ['先去工作台', 'to-bench', 'btn btn-ghost btn-sm']
        ]) +
        '</div>';
    }
    host.innerHTML = html;
  }

  function envFail(phase, msg, diag) {
    var flow = S.envFlow;
    if (flow) {
      flow.phase = 'error';
      flow.errorPhase = phase;
      flow.error = msg || '环境准备失败';
      flow.diag = diag || '';
      if (flow.term) {
        try { flow.term.finish(); flow.term.note('环境安装失败：' + flow.error); } catch (e) { /* ignore */ }
      }
      flow.finishedAt = Date.now();
    }
    S.task = null;
    S.envAutoStarted = true;
    clearPending();
    keepAliveOff();
    refreshInfo();
    if (S.screen === 'env' || !S.settingsOpen) {
      if (S.screen !== 'env' && !S.settingsOpen) setScreen('env', ['workbench']);
      else { renderEnv(); renderDock(); updateTopbar(); }
    } else {
      renderEnv(); renderDock(); updateTopbar();
    }
    if (S.screen === 'workbench') renderWorkbench();
    renderEnv();
    updateTopbar();
    renderDock();
    toast(msg || '环境准备失败', 'err');
  }

  function envDone() {
    var flow = S.envFlow;
    if (flow) {
      flow.phase = 'done';
      flow.finishedAt = Date.now();
      flow.error = '';
      if (flow.term) {
        try { flow.term.finish(); flow.term.note('环境已就绪'); } catch (e) { /* ignore */ }
      }
    }
    S.task = null;
    S.envAutoStarted = true;
    clearPending();
    keepAliveOff();
    S.autoDoneSig = '';
    S.autoOffSig = '';
    S.auto.sig = '';
    S.auto.deadline = 0;
    refreshInfo();
    if (S.screen === 'env') { renderEnv(); renderDock(); updateTopbar(); }
    if (S.screen === 'workbench') { renderWorkbench(); renderDock(); updateTopbar(); }
    toast('编译环境已就绪', 'ok');
    setTimeout(function () {
      if (S.task || !S.env.installed || S.settingsOpen) return;
      if (S.screen === 'env') setScreen('workbench', []);
    }, 650);
  }

  function envDiag(flow, r, extra) {
    var s = '$ sh ' + hostBin() + ' env-install ' + shq(flow.localPath || '') + '\n';
    s += 'exit=' + (r && r.exitCode != null ? r.exitCode : '—') + (r && r.timedOut ? ' (超时)' : '') + (r && r.lost ? ' (会话丢失)' : '') + '\n';
    if (r && r.error) s += 'error: ' + r.error + '\n';
    if (flow.term && flow.term.count >= 0 && flow.stdout) s += 'stdout tail:\n' + tail(flow.stdout, 2500) + '\n';
    if (flow.stderr) s += 'stderr tail:\n' + tail(flow.stderr, 2500) + '\n';
    if (extra) s += extra + '\n';
    return tail(s, 6000);
  }

  function tickEnvDownload() {
    var flow = S.envFlow;
    if (!flow || flow.phase !== 'download' || !flow.id) return;
    var p = null;
    try { p = parseJ(B.pollDownload(flow.id)); } catch (e) { p = null; }
    if (!p || typeof p !== 'object') {
      flow.pollFails = (flow.pollFails || 0) + 1;
      if (flow.pollFails >= 40) {
        S.resumeDownload = null;
        envFail('download', '无法读取下载进度，请重试。', '');
      }
      return;
    }
    flow.pollFails = 0;
    if (p.lost) {
      S.resumeDownload = null;
      envFail('download', '下载会话丢失：' + (p.error || '会话不存在或已过期') + '。请重新下载。', '');
      return;
    }
    if (p.bytes != null) flow.bytes = Number(p.bytes) || 0;
    if (p.total != null && Number(p.total) > 0) flow.total = Number(p.total);
    flow.state = p.state;
    if (p.state === 'running') {
      if (S.screen === 'env') renderEnv();
      renderDock();
      return;
    }
    if (p.state === 'error') {
      S.resumeDownload = null;
      envFail('download', '环境包下载失败：' + (p.error || '下载器返回错误') + '。请检查网络后重试。', '');
      return;
    }
    if (p.state === 'done') {
      flow.localPath = p.path || '';
      var sha = String(p.sha256 || '').toLowerCase();
      var want = String(envEffective().sha || '').toLowerCase();
      if (!flow.localPath) {
        envFail('download', '下载完成，但下载器没有返回文件路径。请重试。', '');
        return;
      }
      if (want && sha && sha !== want) {
        envFail('download', '环境包 SHA-256 与 config.js 不一致，已拒绝安装。请重新下载。', 'got ' + sha + '\nwant ' + want);
        return;
      }
      flow.phase = 'install';
      flow.bytes = flow.total;
      flow.installStartedAt = Date.now();
      launchEnvInstall(flow, true);
      if (S.screen === 'env') renderEnv();
      renderDock();
      updateTopbar();
    }
  }

  function launchEnvInstall(flow, fresh) {
    if (!flow) return false;
    if (!S.backendReady) {
      envFail('install', '后端尚未就绪，无法安装编译环境。请重新自检。', '');
      return false;
    }
    flow.phase = 'install';
    flow.error = '';
    flow.diag = '';
    flow.since = 0;
    flow.stdout = '';
    flow.stderr = '';
    flow.pollFails = 0;
    flow.id = nextId('env');
    if (fresh) {
      flow.forceFreshTerm = true;
      flow.term = null;
    }
    ensureEnvTerm();
    S.task = { kind: 'env', id: flow.id, startedAt: flow.installStartedAt || Date.now(), screen: 'env' };
    clearPending();
    setPending({ kind: 'env', startedAt: flow.startedAt || Date.now() });
    keepAliveOn('正在安装编译环境 · 请保持充电');
    var cmd = 'sh ' + shq(hostBin()) + ' env-install ' + shq(flow.localPath || '');
    try {
      B.exec(flow.id, cmd);
    } catch (e) {
      envFail('install', '无法启动环境安装：' + ((e && e.message) || e), '');
      return false;
    }
    updateTopbar();
    renderDock();
    return true;
  }

  function tickEnvInstall() {
    var flow = S.envFlow;
    if (!flow || flow.phase !== 'install' || !flow.id) return;
    var p = null;
    try { p = parseJ(B.poll(flow.id, flow.since)); } catch (e) { p = null; }
    if (!p || typeof p !== 'object') {
      flow.pollFails = (flow.pollFails || 0) + 1;
      if (flow.pollFails >= 40) envFail('install', '无法读取安装进度，请重试。', '');
      return;
    }
    flow.pollFails = 0;
    if (p.lost) {
      envFail('install', '安装会话丢失：' + (p.error || '会话不存在或已过期') + '。请查看日志后重试。', envDiag(flow, { lost: true, exitCode: -2, error: p.error }, ''));
      return;
    }
    if (p.chunks && p.chunks.length) {
      for (var i = 0; i < p.chunks.length; i++) {
        var c = p.chunks[i], txt = String(c[2] == null ? '' : c[2]);
        if (c[1] === 'e') flow.stderr = tail(flow.stderr + txt, 200000);
        else flow.stdout = tail(flow.stdout + txt, 400000);
      }
      if (flow.term) flow.term.addChunks(p.chunks);
    }
    if (p.lastSeq != null && p.lastSeq > flow.since) flow.since = p.lastSeq;
    if (p.done && !p.hasMore) {
      if (flow.term) flow.term.finish();
      finishEnvInstall({ exitCode: p.exitCode, error: p.error || '', cancelled: !!p.cancelled, lost: false });
    }
  }

  function finishEnvInstall(r) {
    var flow = S.envFlow;
    if (!flow) return;
    var m = extractMarker(flow.stdout, 'KF_ENV');
    var errM = extractMarker(flow.stdout, 'KF_ERROR');
    if (r.exitCode === 0 && m.present && !m.parseError && m.value && typeof m.value === 'object' && m.value.ok !== false) {
      flow.verifyMarker = m.value;
      flow.phase = 'verify';
      if (flow.term) flow.term.note('安装命令完成，正在核对后端状态…');
      if (S.screen === 'env') renderEnv();
      renderDock();
      updateTopbar();
      verifyEnv(flow);
      return;
    }
    var msg;
    if (r.cancelled) msg = '环境安装已取消，未完成安装。';
    else if (r.exitCode !== 0) msg = '环境安装失败（退出码 ' + (r.exitCode == null ? '—' : r.exitCode) + '）。' + (errM.present ? ' ' + errM.raw : '');
    else if (!m.present) msg = '安装命令已结束，但输出中没有 KF_ENV 标记，无法确认安装成功。';
    else if (m.parseError) msg = '环境安装输出中的 KF_ENV 无法解析。';
    else if (m.value && m.value.ok === false) msg = '环境安装失败：' + (m.value.error || '后端返回 ok=false');
    else msg = '环境安装失败：无法确认安装结果。';
    envFail('install', msg, envDiag(flow, r, m.present ? 'KF_ENV=' + tail(m.raw, 1000) : ''));
  }

  function verifyEnv(flow, marker) {
    if (!S.envFlow || S.envFlow !== flow) return;
    var m = flow.verifyMarker || marker || {};
    execSimple(cmdStatus(), 25000, function (r) {
      if (!S.envFlow || S.envFlow !== flow || flow.phase !== 'verify') return;
      var sm = null;
      if (!r.timedOut && !r.lost && r.ok) sm = extractMarker(r.stdout, 'KF_STATUS');
      if (!r.timedOut && !r.lost && r.ok && sm && sm.present && !sm.parseError && sm.value && typeof sm.value === 'object' && sm.value.ok !== false) {
        applyStatus(sm.value);
        if (S.env.installed) {
          if (!S.env.version) S.env.version = String(m.version || '');
          if (S.envFlow) S.envFlow.phase = 'done';
          envDone();
          return;
        }
        envFail('install', '安装命令已完成，但后端状态仍显示环境未安装。请查看日志后重试。', execDiag(cmdStatus(), r) + '\nKF_ENV=' + tail(String(m.raw || ''), 1000));
        return;
      }
      // 状态读取失败时，信任安装成功标记（KF_ENV），不阻塞用户。
      S.env.installed = true;
      S.env.version = String(m.version || envEffective().version || '');
      S.env.rootfs = String(m.rootfs || '/data/local/tmp/kernelforge/rootfs');
      S.env.clang = S.env.clang || '';
      if (S.envFlow) S.envFlow.phase = 'done';
      envDone();
    });
  }

  function startEnvFlow() {
    if (S.task) return;
    if (!S.backendReady) { toast('后端尚未就绪，请先重新自检', 'err'); return; }
    var eff = envEffective();
    if (!eff.ready) { toast('环境包尚未发布，稍后再试', 'err'); if (S.screen === 'env') renderEnv(); return; }
    if (S.screen !== 'env') setScreen('env', ['workbench']);
    S.envAutoStarted = true;
    S.auto.sig = ''; S.auto.deadline = 0;
    refreshInfo();
    var free = Number(S.info.freeBytes) || 0;
    var need = eff.size + 1024 * 1024 * 1024;
    var flow = {
      phase: 'download', id: '', url: eff.url, name: envFileName(eff),
      bytes: 0, total: eff.size, localPath: '', term: null, since: 0,
      stdout: '', stderr: '', error: '', errorPhase: '', diag: '',
      startedAt: Date.now(), resumed: false, pollFails: 0
    };
    S.envFlow = flow;
    if (free > 0 && free < need) {
      envFail('precheck', '存储空间不足：环境包 ' + fmtBytes(eff.size) + '，当前可用 ' + fmtBytes(free) + '。建议至少预留 ' + fmtBytes(need) + ' 可用空间后重试。', '');
      return;
    }
    var dl = S.resumeDownload;
    S.resumeDownload = null;
    if (dl && dl.id && dl.name === flow.name) {
      flow.id = dl.id;
      flow.bytes = Number(dl.bytes) || 0;
      flow.total = Number(dl.total) > 0 ? Number(dl.total) : eff.size;
      flow.resumed = true;
    } else {
      flow.id = nextId('env');
      try {
        B.download(flow.id, eff.url, flow.name, eff.sha, eff.size);
      } catch (e) {
        envFail('download', '无法开始下载：' + ((e && e.message) || e), '');
        return;
      }
    }
    clearPending();
    setPending({ kind: 'env', startedAt: Date.now() });
    S.task = { kind: 'env', id: flow.id, startedAt: Date.now(), screen: 'env' };
    keepAliveOn('正在安装编译环境 · 请保持充电');
    renderEnv();
    updateTopbar();
    renderDock();
  }

  function envRetry() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    var flow = S.envFlow, eff = envEffective();
    if (!eff.ready) { toast('环境包尚未发布，稍后再试', 'err'); if (S.screen === 'env') renderEnv(); return; }
    if (!S.backendReady) { toast('后端尚未就绪，请先重新自检', 'err'); return; }
    if (flow && flow.phase === 'error' && flow.errorPhase === 'install' && flow.localPath) {
      flow.error = '';
      flow.errorPhase = '';
      flow.diag = '';
      flow.phase = 'install';
      flow.installStartedAt = Date.now();
      flow.term = null;
      clearPending();
      setPending({ kind: 'env', startedAt: flow.startedAt || Date.now() });
      if (S.screen !== 'env') setScreen('env', ['workbench']);
      launchEnvInstall(flow, true);
      if (S.screen === 'env') renderEnv();
      renderDock();
      updateTopbar();
      return;
    }
    S.envFlow = null;
    S.envAutoStarted = false;
    if (S.screen !== 'env') setScreen('env', ['workbench']);
    startEnvFlow();
  }

  function envRecheck() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    var eff = envEffective();
    if (!eff.ready) {
      toast('环境包尚未发布，稍后再试');
      if (S.screen === 'env') renderEnv();
      return;
    }
    if (!S.backendReady) { toast('后端尚未就绪，请先重新自检', 'err'); return; }
    S.envAutoStarted = true;
    S.task = { kind: 'env', id: '', check: true, startedAt: Date.now(), screen: 'env' };
    updateTopbar();
    renderDock();
    renderEnv();
    execSimple(cmdStatus(), 25000, function (r) {
      S.task = null;
      if (r.timedOut || r.lost || !r.ok) {
        toast('读取环境状态失败，请重试', 'err');
        renderEnv(); updateTopbar(); renderDock();
        if (S.screen === 'workbench') renderWorkbench();
        return;
      }
      var m = extractMarker(r.stdout, 'KF_STATUS');
      if (!m.present || m.parseError || !m.value || typeof m.value !== 'object' || m.value.ok === false || !applyStatus(m.value)) {
        toast('读取环境状态失败，请重试', 'err');
        renderEnv(); updateTopbar(); renderDock();
        if (S.screen === 'workbench') renderWorkbench();
        return;
      }
      if (S.env.installed) {
        S.envAutoStarted = true;
        S.envFlow = null;
        envDone();
        return;
      }
      S.envAutoStarted = false;
      S.envFlow = null;
      clearPending();
      toast('环境尚未安装，开始下载并安装');
      if (S.screen === 'env') { renderEnv(); startEnvFlow(); }
      else { updateTopbar(); renderDock(); if (S.screen === 'workbench') renderWorkbench(); }
    });
  }

  function maybeAutoEnv() {
    if (S.screen !== 'env' || S.task || S.env.installed || S.envAutoStarted) return;
    if (S.settingsOpen) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!S.backendReady) return;
    if (!envEffective().ready) return;
    startEnvFlow();
  }

  // ------------------------------------------------------------- result helpers
  function resultSourceLabel(r) {
    if (!r) return '—';
    if (r.source === 'git') return '自定义 Git 仓库';
    if (r.source === 'local') return '本机源码路径';
    return '内置 Chopin 源 · pinned';
  }
  function normalizeResult(r) {
    if (!r || typeof r !== 'object') return null;
    var boot = typeof r.boot === 'string' ? r.boot.trim() : '';
    var sha = typeof r.sha256 === 'string' ? r.sha256.trim().toLowerCase() : '';
    if (!boot || !/^[0-9a-f]{64}$/.test(sha)) return null;
    var image = typeof r.image === 'string' ? r.image.trim() : '';
    var imageSha = typeof r.image_sha256 === 'string' ? r.image_sha256.trim().toLowerCase() : '';
    if (imageSha && !/^[0-9a-f]{64}$/.test(imageSha)) imageSha = '';
    var manager = r.manager === 'sukisu' ? 'sukisu' : 'official';
    var source = (r.source === 'git' || r.source === 'local') ? r.source : 'builtin';
    return {
      boot: boot,
      image: image,
      sha256: sha,
      image_sha256: imageSha,
      manager: manager,
      manager_label: (typeof r.manager_label === 'string' && r.manager_label.trim()) ? r.manager_label.trim() : managerLabel(manager),
      source: source,
      out_dir: typeof r.out_dir === 'string' ? r.out_dir.trim() : '',
      built_at: typeof r.built_at === 'string' ? r.built_at.trim() : '',
      duration_ms: Number(r.duration_ms) > 0 ? Number(r.duration_ms) : 0
    };
  }

  // --------------------------------------------------------------------- build
  var STAGES = ['prepare', 'patch', 'build', 'image', 'package', 'done'];
  function paintStages(idx, allDone) {
    $$('#build-stages .stage').forEach(function (el) {
      var i = STAGES.indexOf(el.getAttribute('data-stage'));
      var done = allDone ? (i >= 0) : (i >= 0 && i < idx);
      el.classList.toggle('done', done);
      el.classList.toggle('active', !allDone && i === idx);
    });
  }
  function buildDiag(b, r, extra) {
    var lines = [];
    lines.push('$ ' + buildCmd(b.cfg));
    lines.push('session=' + b.id + (b.resumed ? ' (重新连接)' : ''));
    lines.push('exit=' + (r && r.exitCode != null ? r.exitCode : '—') + (r && r.timedOut ? ' (超时)' : '') + (r && r.lost ? ' (会话丢失)' : '') + (r && r.cancelled ? ' (已取消)' : ''));
    if (r && r.error) lines.push('error: ' + r.error);
    var errM = extractMarker(b.stdout, 'KF_ERROR');
    if (errM.present) lines.push('KF_ERROR=' + tail(errM.raw, 2000));
    var resM = extractMarker(b.stdout, 'KF_RESULT');
    if (resM.present) lines.push('KF_RESULT=' + tail(resM.raw, 2000));
    if (b.stderr) lines.push('stderr:\n' + tail(b.stderr, 3000));
    if (b.stdout) lines.push('stdout tail:\n' + tail(b.stdout, 3000));
    if (extra) lines.push(extra);
    return tail(lines.join('\n'), 9000);
  }
  function applyBuildStage(name) {
    var b = S.build;
    if (!b) return;
    name = String(name || '').trim().toLowerCase();
    var idx = STAGES.indexOf(name);
    if (idx < 0) return;
    if (idx < b.stageIdx) return;
    b.stage = name;
    b.stageIdx = idx;
    if (name === 'done') {
      paintStages(6, true);
      if ($('build-stage-label')) $('build-stage-label').textContent = '完成 · 6/6';
    } else {
      paintStages(idx, false);
      if ($('build-stage-label')) $('build-stage-label').textContent = stageLabel(name) + ' · ' + (idx + 1) + '/6';
    }
  }
  function buildOnLine(line) {
    var t = String(line || '').trim();
    if (t.indexOf('KF_STAGE=') === 0) {
      applyBuildStage(t.slice(9));
      return true;
    }
    if (/^KF_[A-Z0-9_]+=/.test(t)) return true;
    if (/^KF_[A-Z0-9_]+$/.test(t)) return true;
    return false;
  }
  function resetBuildScreen(cfg, startedAt) {
    if ($('build-eyebrow-mode')) $('build-eyebrow-mode').textContent = managerLabel(cfg.manager) + ' · ' + cfg.jobs + ' 并发';
    if ($('build-title')) $('build-title').textContent = '正在编译';
    if ($('build-sub')) $('build-sub').textContent = cfgSummary(cfg) + ' · 只生成文件，不写入任何分区';
    if ($('build-timer')) $('build-timer').textContent = '00:00:00';
    if ($('build-stage-label')) $('build-stage-label').textContent = '启动后端…';
    if ($('build-started')) $('build-started').textContent = '开始于 ' + fmtDateTime(startedAt);
    if ($('build-error')) $('build-error').hidden = true;
    if ($('build-actions')) $('build-actions').hidden = true;
    if ($('build-retry')) $('build-retry').hidden = false;
    if ($('build-note')) $('build-note').hidden = false;
    paintStages(-1, false);
  }

  function startBuild(cfg) {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    if (!S.env.installed) { toast('请先安装编译环境', 'err'); return; }
    if (!S.backendReady) { toast('后端尚未就绪，请重新自检', 'err'); return; }
    cfg = normalizeCfg(cfg || S.cfg);
    var v = validateBuildConfig(cfg, false);
    if (!v.ok) { toast(v.message || '配置未完成', 'err'); return; }
    S.cfg = cfg;
    saveCfg();
    syncCfgUI();
    var sig = buildSig(cfg), startedAt = Date.now();
    S.auto.sig = ''; S.auto.deadline = 0;
    S.autoDoneSig = sig;
    S.autoOffSig = '';
    S.lastBuildCfg = cfg;
    resetBuildScreen(cfg, startedAt);
    var b = {
      id: nextId('bld'), cfg: cfg, startedAt: startedAt, since: 0,
      stdout: '', stderr: '', term: null, stage: '', stageIdx: -1,
      done: false, ok: false, exitCode: null, error: '', resumed: false,
      lost: false, cancelled: false, pollFails: 0, finishedAt: 0
    };
    b.term = new Term($('build-log'), $('build-log-meta'), $('build-jump'), {
      empty: '等待构建输出…',
      onLine: buildOnLine
    });
    S.build = b;
    S.task = { kind: 'build', id: b.id, startedAt: startedAt, screen: 'build' };
    clearPending();
    setPending({ kind: 'build', cfg: cfg, startedAt: startedAt });
    setScreen('build', ['workbench']);
    keepAliveOn('正在编译内核 · 请保持充电');
    try {
      B.exec(b.id, buildCmd(cfg));
    } catch (e) {
      finishBuild(b, { exitCode: -1, error: '无法启动构建命令：' + ((e && e.message) || e), lost: false, timedOut: false, cancelled: false });
    }
    updateTopbar();
    renderDock();
  }

  function tickBuild() {
    var b = S.build;
    if (!b || b.done) return;
    var p = null;
    try { p = parseJ(B.poll(b.id, b.since)); } catch (e) { p = null; }
    if (!p || typeof p !== 'object') {
      b.pollFails = (b.pollFails || 0) + 1;
      if (b.pollFails >= 40) finishBuild(b, { exitCode: -1, error: '无法读取构建会话状态', lost: true, timedOut: false, cancelled: false });
      return;
    }
    b.pollFails = 0;
    if (p.lost) {
      b.lost = true;
      finishBuild(b, { exitCode: -2, error: p.error || '会话不存在或已过期', lost: true, timedOut: false, cancelled: false });
      return;
    }
    if (p.chunks && p.chunks.length) {
      for (var i = 0; i < p.chunks.length; i++) {
        var c = p.chunks[i], txt = String(c[2] == null ? '' : c[2]);
        if (c[1] === 'e') b.stderr = tail(b.stderr + txt, 200000);
        else b.stdout = tail(b.stdout + txt, 500000);
      }
      if (b.term) b.term.addChunks(p.chunks);
    }
    if (p.lastSeq != null && p.lastSeq > b.since) b.since = p.lastSeq;
    b.exitCode = p.exitCode;
    b.error = p.error || '';
    if (p.done && !p.hasMore) {
      finishBuild(b, {
        exitCode: p.exitCode, error: p.error || '',
        lost: false, timedOut: false, cancelled: !!p.cancelled
      });
    }
  }

  function showBuildFailure(b, title, msg, diag, hideRetry) {
    b.ok = false;
    b.errorTitle = title;
    b.errorMsg = msg;
    b.errorDiag = diag;
    if (S.screen !== 'build') setScreen('build', ['workbench']);
    if ($('build-title')) $('build-title').textContent = '编译失败';
    if ($('build-sub')) $('build-sub').textContent = cfgSummary(b.cfg) + ' · 编译未完成，未生成可信结果';
    if ($('build-error')) $('build-error').hidden = false;
    if ($('build-error-title')) $('build-error-title').textContent = title;
    if ($('build-error-msg')) $('build-error-msg').textContent = msg;
    if ($('build-error-diag')) $('build-error-diag').textContent = diag || '';
    if ($('build-actions')) $('build-actions').hidden = false;
    if ($('build-retry')) $('build-retry').hidden = !!hideRetry;
    if ($('build-stage-label')) $('build-stage-label').textContent = '编译未完成' + (b.stage ? ' · ' + stageLabel(b.stage) : '');
    if ($('build-note')) $('build-note').hidden = false;
    updateTopbar();
    renderDock();
  }

  function finishBuild(b, r) {
    if (!b || b.done) return;
    b.done = true;
    b.finishedAt = Date.now();
    b.exitCode = r.exitCode;
    b.error = r.error || '';
    b.lost = !!r.lost;
    b.cancelled = !!r.cancelled;
    var dur = Math.max(0, b.finishedAt - b.startedAt);
    try { if (b.term) b.term.finish(); } catch (e) { /* ignore */ }
    if (S.build === b) {
      if ($('build-timer')) $('build-timer').textContent = fmtDur(dur);
    }
    S.task = null;
    clearPending();
    keepAliveOff();
    if (r.lost) {
      showBuildFailure(b, '构建会话丢失', '构建会话不存在或已过期（应用可能被系统回收），无法继续读取日志与结果。请重新开始编译。', buildDiag(b, r), true);
      return;
    }
    if (r.cancelled) {
      showBuildFailure(b, '构建已取消', '构建进程已被取消，未生成可信结果。可重新开始编译。', buildDiag(b, r), false);
      return;
    }
    if (r.exitCode !== 0) {
      var errM = extractMarker(b.stdout, 'KF_ERROR');
      var msg = '编译进程以退出码 ' + (r.exitCode == null ? '—' : r.exitCode) + ' 结束。' + (errM.present ? ' ' + errM.raw : '');
      showBuildFailure(b, '编译失败', msg, buildDiag(b, r), false);
      return;
    }
    var m = extractMarker(b.stdout, 'KF_RESULT');
    if (!m.present) {
      showBuildFailure(b, '无法验证构建结果', '编译进程已结束，但输出中没有 KF_RESULT 标记；请查看日志后重试。', buildDiag(b, r), false);
      return;
    }
    if (m.parseError) {
      showBuildFailure(b, '构建结果无法解析', 'KF_RESULT 不是合法的 JSON；请查看诊断或完整日志。', buildDiag(b, r), false);
      return;
    }
    var nr = normalizeResult(m.value);
    if (!nr) {
      showBuildFailure(b, '构建结果校验失败', 'KF_RESULT 缺少有效的 boot.img 路径或 SHA-256（需 64 位十六进制）。请查看完整日志。', buildDiag(b, r, 'KF_RESULT raw:\n' + tail(m.raw, 2500)), false);
      return;
    }
    b.ok = true;
    nr.duration_ms = dur;
    if (!nr.built_at) nr.built_at = fmtDateTime(Date.now());
    S.result = nr;
    S.latest = nr;
    S.resultOrigin = 'build';
    S.resultDuration = dur;
    applyBuildStage('done');
    if ($('build-title')) $('build-title').textContent = '编译完成';
    if ($('build-sub')) $('build-sub').textContent = cfgSummary(b.cfg) + ' · 只生成文件，不写入任何分区';
    if ($('build-error')) $('build-error').hidden = true;
    if ($('build-actions')) $('build-actions').hidden = true;
    toast('构建完成，结果已校验', 'ok');
    setScreen('result', ['workbench']);
  }

  function openBuildLogs() {
    if (S.task && S.task.kind === 'build') { setScreen('build', ['workbench']); return; }
    var b = S.build;
    if (!b) { toast('没有可查看的编译日志'); return; }
    if (b.done && b.ok) {
      if ($('build-eyebrow-mode')) $('build-eyebrow-mode').textContent = managerLabel(b.cfg.manager) + ' · ' + b.cfg.jobs + ' 并发';
      if ($('build-title')) $('build-title').textContent = '编译日志';
      if ($('build-sub')) $('build-sub').textContent = cfgSummary(b.cfg) + ' · 只生成文件，不写入任何分区';
      if ($('build-error')) $('build-error').hidden = true;
      if ($('build-actions')) $('build-actions').hidden = true;
      if ($('build-note')) $('build-note').hidden = false;
      if ($('build-timer')) $('build-timer').textContent = fmtDur((b.finishedAt || Date.now()) - b.startedAt);
      paintStages(6, true);
      if ($('build-stage-label')) $('build-stage-label').textContent = '完成 · 6/6';
      setScreen('build', ['workbench', 'result']);
      return;
    }
    setScreen('build', ['workbench']);
  }

  // -------------------------------------------------------------------- result
  function shaHtml(v) {
    var s = String(v == null ? '' : v);
    if (s.length !== 64 || /[^0-9a-fA-F]/.test(s)) return esc(s);
    var parts = [];
    for (var i = 0; i < 64; i += 16) parts.push('<span class="sha-group">' + s.slice(i, i + 16) + '</span>');
    return parts.join(' ');
  }

  function renderResult() {
    var r = S.result;
    if (!r) return;
    var origin = S.resultOrigin === 'latest' ? 'latest' : (S.resultOrigin === 'preview' ? 'preview' : 'build');
    var originLabel = origin === 'latest' ? '最近构建' : (S.preview ? '预览构建' : '构建完成');
    if ($('result-origin')) $('result-origin').textContent = originLabel;
    if ($('result-sub')) {
      $('result-sub').textContent = (S.preview ? '预览模式：以下为界面演示数据，未执行真实构建；' : '')
        + 'boot.img 已生成并校验' + (r.image ? '，Image.gz 已生成' : '')
        + '；本应用不执行刷写，未写入任何分区。';
    }
    if ($('res-cert-id')) {
      var base = (r.out_dir || '').split('/').filter(Boolean).pop();
      $('res-cert-id').textContent = base || (r.built_at || '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 20) || '—';
    }
    var stamp = $('res-stamp');
    if (stamp) {
      if (S.preview) { stamp.textContent = '预览数据'; stamp.className = 'stamp warn'; }
      else if (origin === 'latest') { stamp.textContent = '历史记录'; stamp.className = 'stamp warn'; }
      else { stamp.textContent = '校验通过'; stamp.className = 'stamp pass'; }
    }
    var rows = [
      ['管理器', r.manager_label || managerLabel(r.manager), false],
      ['内核源', resultSourceLabel(r), false],
      ['构建时间', r.built_at || '—', true],
      ['用时', (r.duration_ms ? fmtDur(r.duration_ms) : '—'), true],
      ['输出目录', r.out_dir || '—', true]
    ];
    var meta = '';
    for (var i = 0; i < rows.length; i++) {
      meta += '<dt>' + esc(rows[i][0]) + '</dt><dd' + (rows[i][2] ? ' class="mono"' : '') + '>' + esc(rows[i][1]) + '</dd>';
    }
    if ($('res-meta')) $('res-meta').innerHTML = meta;

    var arts = '';
    arts += '<div class="art">' +
      '<div class="art-head"><span class="art-label mono">boot.img</span><button class="copy-btn" type="button" data-copy="' + esc(r.boot) + '" data-copylabel="已复制 boot.img 路径">复制路径</button></div>' +
      '<div class="art-path">' + esc(r.boot) + '</div>' +
      '<div class="sha-row"><span class="sha-label">SHA-256</span><span class="sha-val">' + shaHtml(r.sha256) + '</span><button class="copy-btn" type="button" data-copy="' + esc(r.sha256) + '" data-copylabel="已复制 boot.img SHA-256">复制</button></div>' +
      '</div>';
    if (r.image) {
      arts += '<div class="art">' +
        '<div class="art-head"><span class="art-label mono">Image.gz</span><button class="copy-btn" type="button" data-copy="' + esc(r.image) + '" data-copylabel="已复制 Image.gz 路径">复制路径</button></div>' +
        '<div class="art-path">' + esc(r.image) + '</div>' +
        '<div class="sha-row"><span class="sha-label">SHA-256</span><span class="sha-val">' + shaHtml(r.image_sha256 || '后端未提供') + '</span>' +
        (r.image_sha256 ? '<button class="copy-btn" type="button" data-copy="' + esc(r.image_sha256) + '" data-copylabel="已复制 Image.gz SHA-256">复制</button>' : '') +
        '</div></div>';
    }
    arts += '<div class="art">' +
      '<div class="art-head"><span class="art-label">输出目录</span><button class="copy-btn" type="button" data-copy="' + esc(r.out_dir || '') + '" data-copylabel="已复制输出目录">复制路径</button></div>' +
      '<div class="art-path">' + esc(r.out_dir || '后端未返回输出目录') + '</div>' +
      '</div>';
    if ($('res-artifacts')) $('res-artifacts').innerHTML = arts;

    var hints = [];
    if (S.preview) hints.push('预览模式：路径、SHA-256 与构建信息为界面演示数据，未执行真实构建。');
    if (origin === 'latest') hints.push('这是后端记录的最近构建；本机没有对应的编译日志，也无法重新展示当时的阶段明细。');
    if (!r.image_sha256) hints.push(r.image ? '后端未提供 Image.gz 的 SHA-256，请仅使用 boot.img 的校验值核对下载与拷贝过程。' : '后端未返回 Image.gz 路径；本页仅展示 boot.img。');
    if (!hints.length) hints.push('请先备份当前 boot 镜像；刷入并重启后安装对应管理器并验证 root。');
    if ($('res-hint')) $('res-hint').textContent = hints.join(' ');
    if ($('res-logs')) $('res-logs').disabled = !(origin === 'build' && S.build);
    if ($('res-copy')) $('res-copy').disabled = false;
  }

  function resultCopyText() {
    var r = S.result;
    if (!r) return '';
    var lines = [];
    lines.push('KernelForge 构建结果');
    lines.push('');
    lines.push('boot.img');
    lines.push('路径: ' + r.boot);
    lines.push('SHA-256: ' + r.sha256);
    lines.push('');
    if (r.image) {
      lines.push('Image.gz');
      lines.push('路径: ' + r.image);
      lines.push('SHA-256: ' + (r.image_sha256 || '（后端未提供）'));
      lines.push('');
    }
    lines.push('输出目录: ' + (r.out_dir || '（后端未返回）'));
    return lines.join('\n');
  }

  function copyResult() {
    if (!S.result) return;
    copyText(resultCopyText(), '已复制构建信息');
  }

  function openLatest() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    var lr = normalizeResult(S.latest);
    if (!lr) { toast('没有可查看的最近构建'); return; }
    S.result = lr;
    S.resultOrigin = 'latest';
    S.resultDuration = lr.duration_ms || 0;
    setScreen('result', ['workbench']);
  }

  function copyText(text, okMsg) {
    var ok = false;
    try { ok = !!B.copyText(String(text)); } catch (e) { ok = false; }
    toast(ok ? (okMsg || '已复制') : '复制失败', ok ? 'ok' : 'err');
  }

  // ------------------------------------------------------------------ manager
  function mgrUrl() { return /^https:\/\//i.test(String(CFG.OFFICIAL_MANAGER_APK_URL || '').trim()) ? String(CFG.OFFICIAL_MANAGER_APK_URL).trim() : ''; }
  function urlBaseName(url, fallback) {
    try {
      var u = new URL(url);
      var b = decodeURIComponent((u.pathname || '').split('/').pop() || '');
      if (/^[A-Za-z0-9._-]{1,128}$/.test(b)) return b;
    } catch (e) { /* ignore */ }
    return fallback || 'manager.apk';
  }
  function mgrOpen(url) {
    if (!url) { toast('链接未配置', 'err'); return; }
    var ok = false;
    try { ok = !!B.openUrl(url); } catch (e) { ok = false; }
    if (!ok) toast(S.preview ? '预览模式下不打开外部浏览器' : '无法打开浏览器，请手动复制链接', S.preview ? '' : 'err');
  }
  function mgrCopy(url) {
    if (!url) { toast('链接未配置', 'err'); return; }
    copyText(url, '已复制链接');
  }
  function mgrFail(phase, msg, diag) {
    var m = S.mgr;
    if (m) {
      m.phase = 'error';
      m.errorPhase = phase;
      m.error = msg || '管理器准备失败';
      m.diag = diag || '';
      if (m.term) {
        try { m.term.finish(); m.term.note('管理器准备失败：' + m.error); } catch (e) { /* ignore */ }
      }
    }
    S.task = null;
    keepAliveOff();
    if (S.screen === 'manager') renderManager();
    updateTopbar();
    renderDock();
    toast(msg || '管理器准备失败', 'err');
  }
  function mgrDiag(m, r) {
    var s = [];
    s.push('$ ' + (m.cmd || '（未启动命令）'));
    s.push('exit=' + (r && r.exitCode != null ? r.exitCode : '—') + (r && r.lost ? ' (会话丢失)' : '') + (r && r.timedOut ? ' (超时)' : ''));
    if (r && r.error) s.push('error: ' + r.error);
    s.push('local APK: ' + (m.localPath || '—'));
    s.push('public copy: ' + (m.dest || '—'));
    if (m.stderr) s.push('stderr:\n' + tail(m.stderr, 2500));
    if (m.stdout) s.push('stdout:\n' + tail(m.stdout, 2500));
    return tail(s.join('\n'), 7000);
  }
  function launchMgrInstall(localPath) {
    var m = S.mgr;
    if (!m) return;
    var pub = publicDir();
    var dest = pub + '/' + m.name;
    var cmd = 'mkdir -p ' + shq(pub) + ' && cp ' + shq(localPath) + ' ' + shq(dest) + ' && chmod 644 ' + shq(dest) + ' && pm install -r ' + shq(dest);
    m.phase = 'install';
    m.localPath = localPath;
    m.dest = dest;
    m.cmd = cmd;
    m.error = '';
    m.errorPhase = '';
    m.diag = '';
    m.since = 0;
    m.stdout = '';
    m.stderr = '';
    m.pollFails = 0;
    m.id = nextId('mgr');
    m.term = new Term($('mgr-log'), $('mgr-log-meta'), null, { empty: '等待 pm install 输出…' });
    var wrap = $('mgr-log-wrap');
    if (wrap) wrap.hidden = false;
    S.task = { kind: 'manager', id: m.id, startedAt: Date.now(), screen: 'manager' };
    keepAliveOn('正在安装管理器 APK · 请保持充电');
    try {
      B.exec(m.id, cmd);
    } catch (e) {
      mgrFail('install', '无法执行安装命令：' + ((e && e.message) || e), mgrDiag(m, { exitCode: -1, error: String(e) }));
      return;
    }
    renderManager();
    updateTopbar();
    renderDock();
  }
  function mgrStart() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    var url = mgrUrl();
    if (!url) { toast('未配置官方管理器 APK 地址', 'err'); return; }
    if (S.screen !== 'manager') setScreen('manager', S.screen === 'result' ? ['workbench', 'result'] : ['workbench']);
    var prev = S.mgr;
    if (prev && prev.phase === 'error' && prev.errorPhase === 'install' && prev.localPath) {
      launchMgrInstall(prev.localPath);
      return;
    }
    var name = urlBaseName(url, 'KernelSU_v' + String(CFG.OFFICIAL_KSU_VERSION || '0.9.5') + '-release.apk');
    var id = nextId('mgr');
    S.mgr = {
      phase: 'download', id: id, url: url, name: name, bytes: 0, total: 0,
      localPath: '', dest: '', cmd: '', apkSha: '', term: null, since: 0,
      stdout: '', stderr: '', error: '', errorPhase: '', diag: '', pollFails: 0,
      startedAt: Date.now(), finishedAt: 0, done: false, ok: false
    };
    S.task = { kind: 'manager', id: id, startedAt: Date.now(), screen: 'manager' };
    keepAliveOn('正在下载管理器 APK · 请保持充电');
    try {
      B.download(id, url, name, '', 0);
    } catch (e) {
      mgrFail('download', '无法开始下载：' + ((e && e.message) || e), '');
      return;
    }
    renderManager();
    updateTopbar();
    renderDock();
  }
  function tickMgr() {
    var m = S.mgr;
    if (!m) return;
    if (m.phase === 'download') {
      var p = null;
      try { p = parseJ(B.pollDownload(m.id)); } catch (e) { p = null; }
      if (!p || typeof p !== 'object') {
        m.pollFails = (m.pollFails || 0) + 1;
        if (m.pollFails >= 40) mgrFail('download', '无法读取下载进度，请重试。', '');
        return;
      }
      m.pollFails = 0;
      if (p.lost) { mgrFail('download', '下载会话丢失：' + (p.error || '会话不存在或已过期') + '。请重新下载。', ''); return; }
      if (p.bytes != null) m.bytes = Number(p.bytes) || 0;
      if (p.total != null && Number(p.total) > 0) m.total = Number(p.total);
      m.state = p.state;
      if (p.state === 'running') {
        if (S.screen === 'manager') renderManager();
        renderDock();
        return;
      }
      if (p.state === 'error') {
        mgrFail('download', '管理器 APK 下载失败：' + (p.error || '下载器返回错误') + '。请检查网络后重试。', '');
        return;
      }
      if (p.state === 'done') {
        if (!p.path) { mgrFail('download', '下载完成，但下载器没有返回文件路径。请重试。', ''); return; }
        m.localPath = p.path;
        m.apkSha = String(p.sha256 || '').toLowerCase();
        m.bytes = m.total || m.bytes;
        launchMgrInstall(m.localPath);
        return;
      }
      return;
    }
    if (m.phase === 'install') {
      var q = null;
      try { q = parseJ(B.poll(m.id, m.since)); } catch (e) { q = null; }
      if (!q || typeof q !== 'object') {
        m.pollFails = (m.pollFails || 0) + 1;
        if (m.pollFails >= 40) mgrFail('install', '无法读取安装输出，请重试。', mgrDiag(m, { exitCode: -1 }));
        return;
      }
      m.pollFails = 0;
      if (q.lost) {
        mgrFail('install', '安装会话丢失：' + (q.error || '会话不存在或已过期') + '。请重试。', mgrDiag(m, { exitCode: -2, error: q.error, lost: true }));
        return;
      }
      if (q.chunks && q.chunks.length) {
        for (var i = 0; i < q.chunks.length; i++) {
          var c = q.chunks[i], txt = String(c[2] == null ? '' : c[2]);
          if (c[1] === 'e') m.stderr = tail(m.stderr + txt, 100000);
          else m.stdout = tail(m.stdout + txt, 200000);
        }
        if (m.term) m.term.addChunks(q.chunks);
      }
      if (q.lastSeq != null && q.lastSeq > m.since) m.since = q.lastSeq;
      if (q.done && !q.hasMore) finishMgrInstall({ exitCode: q.exitCode, error: q.error || '', lost: false, cancelled: !!q.cancelled });
    }
  }
  function finishMgrInstall(r) {
    var m = S.mgr;
    if (!m) return;
    if (m.done) return;
    m.done = true;
    m.finishedAt = Date.now();
    if (m.term) { try { m.term.finish(); } catch (e) { /* ignore */ } }
    S.task = null;
    keepAliveOff();
    var combined = (m.stdout || '') + '\n' + (m.stderr || '');
    var success = r.exitCode === 0 && /success/i.test(combined);
    if (success) {
      m.ok = true;
      m.phase = 'done';
      m.error = '';
      if (m.term) m.term.note('pm install 返回 Success，管理器安装完成');
      toast('管理器 APK 已安装', 'ok');
    } else {
      m.ok = false;
      m.phase = 'error';
      m.errorPhase = 'install';
      m.error = r.exitCode !== 0
        ? ('安装命令以退出码 ' + (r.exitCode == null ? '—' : r.exitCode) + ' 结束，未确认安装成功。')
        : 'pm install 已结束，但输出中没有 Success，无法确认管理器已安装。';
      m.diag = mgrDiag(m, r);
      if (m.term) m.term.note('管理器安装未完成');
      toast('管理器 APK 安装未完成', 'err');
    }
    if (S.screen === 'manager') renderManager();
    updateTopbar();
    renderDock();
  }
  function renderManager() {
    var m = S.mgr;
    var startBtn = $('mgr-start'), state = $('mgr-state'), wrap = $('mgr-log-wrap');
    var otherTask = !!(S.task && S.task.kind !== 'manager');
    var label = '下载并安装', dis = otherTask;
    if (m) {
      if (m.phase === 'download' || m.phase === 'install') { label = '处理中…'; dis = true; }
      else if (m.phase === 'done') label = '重新下载并安装';
      else if (m.phase === 'error') {
        label = (m.errorPhase === 'install' && m.localPath) ? '重试安装' : '重新下载并安装';
        dis = otherTask;
      }
    }
    if (startBtn) { startBtn.textContent = label; startBtn.disabled = !!dis; }
    if (wrap) wrap.hidden = !(m && m.term);
    if (!state) return;
    var h = '';
    if (!m) {
      h = '<div class="mgr-note">尚未准备。管理器与内核编译互相独立：下载并安装官方 KernelSU 管理器不计入编译流程，也不会修改任何分区。内核产物需由你自行用 TWRP / fastboot 刷入并重启后，再安装对应管理器确认 root。</div>';
    } else if (m.phase === 'download') {
      var pct = (m.total > 0) ? Math.min(100, Math.floor((m.bytes || 0) * 100 / m.total)) : null;
      h = '<div class="panel">' +
        '<div class="phase-head"><span class="phase-step">下载管理器 APK</span><span class="phase-pct mono">' + (pct == null ? '…' : pct + '%') + '</span></div>' +
        (pct == null ? '<div class="bar indet"><i></i></div>' : '<div class="bar"><i style="width:' + pct + '%"></i></div>') +
        '<div class="phase-meta">' + fmtBytes(m.bytes || 0) + (m.total > 0 ? ' / ' + fmtBytes(m.total) : '') + ' · 下载完成后会校验下载结果、复制到公开目录并尝试 pm install -r 安装</div>' +
        '</div>';
    } else if (m.phase === 'install') {
      h = '<div class="panel">' +
        '<div class="phase-head"><span class="phase-step">复制并安装</span><span class="phase-pct mono">…</span></div>' +
        '<div class="bar indet"><i></i></div>' +
        '<div class="phase-meta">正在执行 mkdir -p / cp / chmod 644 与 pm install -r；APK 副本会保存到公开目录，若系统弹窗拦截可手动安装。' +
        (m.dest ? '<br><span class="mono">' + esc(m.dest) + '</span>' : '') + '</div>' +
        '</div>';
    } else if (m.phase === 'done') {
      var extra = '';
      if (m.dest) extra += '<span>APK 副本：' + esc(m.dest) + '</span>';
      if (m.apkSha) extra += '<span>下载文件 SHA-256：' + esc(m.apkSha) + '</span>';
      h = '<div class="mgr-ok"><span class="stamp pass">完成</span><div class="mgr-ok-body"><b>管理器已安装</b>' +
        '<span>官方 KernelSU ' + esc(String(CFG.OFFICIAL_KSU_VERSION || 'v0.9.5')) + ' · pm install -r 返回 Success</span>' + extra + '</div></div>';
    } else if (m.phase === 'error') {
      var title = m.errorPhase === 'install' ? '管理器安装失败' : '管理器下载失败';
      h = '<div class="panel panel-danger">' +
        '<div class="state-head"><span class="stamp danger">失败</span><h3>' + title + '</h3></div>' +
        '<p>' + esc(m.error || '管理器准备失败') + '</p>' +
        (m.diag ? '<pre class="boot-diag mono">' + esc(m.diag) + '</pre>' : '') +
        '<p class="hint">' + (m.errorPhase === 'install'
          ? '可点「重试安装」重新复制并执行 pm install；若系统拦截，请到公开目录手动安装 APK。'
          : '请检查网络后重试；如仍失败，可用「浏览器打开」手动下载。') + '</p>' +
        '</div>';
    }
    state.innerHTML = h;
  }
  function openManager() {
    if (S.task && S.task.kind !== 'manager') { toast('任务进行中，请稍候'); return; }
    if (S.screen !== 'manager') {
      setScreen('manager', S.screen === 'result' ? ['workbench', 'result'] : ['workbench']);
    } else {
      refreshInfo();
      renderManager();
    }
  }
  function openTask() {
    if (!S.task) return;
    if (S.task.kind === 'build') {
      if (S.screen !== 'build') setScreen('build', ['workbench']);
    } else if (S.task.kind === 'env') {
      if (S.screen !== 'env') setScreen('env', ['workbench']);
    } else if (S.task.kind === 'manager') {
      openManager();
    }
  }

  // ---------------------------------------------------------------- workbench
  function renderWorkbench() {
    var d = deviceInfo();
    if ($('np-model')) $('np-model').textContent = d.model || '—';
    if ($('np-device')) $('np-device').textContent = d.device || '—';
    if ($('np-android')) $('np-android').textContent = d.android || '—';
    if ($('np-kernel')) $('np-kernel').textContent = S.info.kernel || '—';
    var ready = !!(S.backendReady && S.env.installed);
    var stamp = $('np-stamp');
    if (stamp) { stamp.textContent = ready ? '可编译' : '待准备'; stamp.className = 'stamp ' + (ready ? 'pass' : 'warn'); }
    var strip = $('env-strip');
    if (strip) {
      var eff = envEffective();
      var h = '';
      if (S.env.installed) {
        h = '<div class="env-ok-line"><i class="led"></i><span>编译环境已就绪 · <span class="mono">' + esc(S.env.version || eff.version || '—') + '</span>' + (S.env.clang ? ' · clang <span class="mono">' + esc(S.env.clang) + '</span>' : '') + '</span>' +
          '<button class="link-btn" type="button" data-act="go-env">查看环境</button></div>';
      } else if (S.task && S.task.kind === 'env') {
        h = '<div class="env-warn"><div class="env-warn-text"><b>编译环境正在准备</b><span>下载、校验并安装环境包；完成后即可开始编译。</span></div>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-act="go-env">查看进度</button></div>';
      } else if (!eff.ready) {
        h = '<div class="env-warn"><div class="env-warn-text"><b>环境包尚未发布</b><span>当前可先准备管理器 APK；环境包发布后再安装编译环境。</span></div>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-act="go-env">查看环境</button></div>';
      } else if (S.envFlow && S.envFlow.phase === 'error') {
        h = '<div class="env-warn"><div class="env-warn-text"><b>环境安装未完成</b><span>' + esc(S.envFlow.error || '点击查看失败原因并重试。') + '</span></div>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-act="go-env">去处理</button></div>';
      } else {
        h = '<div class="env-warn"><div class="env-warn-text"><b>编译环境尚未安装</b><span>需要先下载并安装本机编译环境，之后才能开始编译。</span></div>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-act="go-env">去安装</button></div>';
      }
      strip.innerHTML = h;
    }
    var lr = normalizeResult(S.latest);
    var card = $('latest-card');
    if (card) {
      if (lr) {
        card.hidden = false;
        if ($('latest-title')) $('latest-title').textContent = (lr.manager_label || managerLabel(lr.manager)) + ' · ' + resultSourceLabel(lr);
        if ($('latest-meta')) $('latest-meta').textContent = [lr.built_at || '—', 'SHA-256 ' + lr.sha256.slice(0, 12) + '…', lr.out_dir || '—'].join(' · ');
      } else {
        card.hidden = true;
      }
    }
    renderCta();
  }
  function syncCfgUI() {
    var c = S.cfg || defaultsCfg();
    $$('input[name="manager"]').forEach(function (el) { el.checked = (el.value === c.manager); });
    $$('input[name="source"]').forEach(function (el) { el.checked = (el.value === c.source); });
    $$('input[name="jobs"]').forEach(function (el) { el.checked = (el.value === c.jobs); });
    var fg = $('field-git'), fl = $('field-local');
    if (fg) fg.hidden = c.source !== 'git';
    if (fl) fl.hidden = c.source !== 'local';
    var map = { 'in-repo': c.repo || '', 'in-ref': c.ref || '', 'in-path': c.path || '' };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el && document.activeElement !== el && el.value !== map[id]) el.value = map[id];
    });
    $$('.opt').forEach(function (el) {
      var inp = el.querySelector('input');
      if (inp) el.classList.toggle('is-on', !!inp.checked);
    });
  }

  // ----------------------------------------------------------------- settings
  function notifyGranted() {
    if (typeof S.info.notificationPermission === 'boolean') return S.info.notificationPermission;
    try { return !!(B && B.hasNotificationPermission && B.hasNotificationPermission()); } catch (e) { return false; }
  }
  function kvHtml(rows) {
    var h = '';
    for (var i = 0; i < rows.length; i++) {
      var v = rows[i][1];
      if (v == null || v === '') v = '—';
      h += '<dt>' + esc(rows[i][0]) + '</dt><dd' + (rows[i][2] ? ' class="' + rows[i][2] + '"' : '') + '>' + esc(v) + '</dd>';
    }
    return h;
  }
  function renderSettings() {
    var info = S.info || {}, d = deviceInfo();
    var st = S.status || {};
    var eff = envEffective();
    if ($('set-device')) {
      $('set-device').innerHTML = kvHtml([
        ['型号', d.model || info.model || '—', 'mono'],
        ['设备', d.device || info.device || '—', 'mono'],
        ['系统', info.android ? ('Android ' + info.android + (info.sdkInt ? ' · SDK ' + info.sdkInt : '')) : '—'],
        ['内核', info.kernel || '—', 'mono'],
        ['ABI', info.abi || '—', 'mono'],
        ['槽位', String(d.slot || 'a').toUpperCase() + ' 槽']
      ]);
    }
    if ($('set-app')) {
      $('set-app').innerHTML = kvHtml([
        ['版本', 'v' + (info.appVersion || CFG.APP_VERSION || '—') + (info.versionCode ? ' · ' + info.versionCode : '')],
        ['包名', info.packageName || '—', 'mono'],
        ['模式', S.preview ? ('预览模式 · ' + S.preview) : '正常模式'],
        ['构建', S.preview ? '调试版 · 预览数据' : (info.debug ? '调试版' : '正式版')]
      ]);
    }
    if ($('set-backend')) {
      var src = st.source || {};
      $('set-backend').innerHTML = kvHtml([
        ['后端脚本', S.backendReady ? '已释放到 host/' : '未释放'],
        ['后端版本', st.backend_version || '—', 'mono'],
        ['编译环境', S.env.installed ? ('已安装 · ' + (S.env.version || eff.version || '—')) : '未安装'],
        ['工具链', S.env.clang || '—', 'mono'],
        ['源码基线', src.commit ? (String(src.branch || '—') + ' · ' + String(src.commit).slice(0, 12)) : '—', 'mono']
      ]);
    }
    if ($('set-perm')) {
      var act = info.activeSessions || [], dl = info.activeDownloads || [];
      $('set-perm').innerHTML = kvHtml([
        ['通知', notifyGranted() ? '已允许' : '未允许'],
        ['保活', info.keepAlive ? '运行中' : '未运行'],
        ['活动会话', act.length ? (act.length + ' 个：' + act.map(function (x) { return x.tag || x.id; }).join(', ')) : '无'],
        ['活动下载', dl.length ? (dl.length + ' 个：' + dl.map(function (x) { return x.name || x.id; }).join(', ')) : '无'],
        ['可用空间', Number(info.freeBytes) > 0 ? fmtBytes(info.freeBytes) : '—']
      ]);
    }
    if ($('set-paths')) {
      var hd = info.hostDir || '/data/local/tmp/kernelforge/host';
      $('set-paths').innerHTML = kvHtml([
        ['工作目录', info.workDir || '—', 'mono'],
        ['后端目录', hd, 'mono'],
        ['公共目录', publicDir(), 'mono'],
        ['后端入口', hostBin(), 'mono'],
        ['日志目录', hd + '/logs', 'mono'],
        ['下载缓存', info.downloadsDir || '—', 'mono'],
        ['应用文件', info.filesDir || '—', 'mono']
      ]);
    }
    var nb = $('set-notify-btn');
    if (nb) {
      var okN = notifyGranted();
      nb.disabled = okN;
      nb.textContent = okN ? '通知已允许' : '允许通知';
    }
    var rb = $('set-reselfcheck');
    if (rb) { rb.disabled = !!S.task; rb.textContent = '重新执行自检'; }
  }
  function openSettings() {
    if (S.settingsOpen) return;
    refreshInfo();
    S.settingsOpen = true;
    renderSettings();
    var sheet = $('settings-sheet');
    if (sheet) sheet.hidden = false;
  }
  function closeSettings() {
    if (!S.settingsOpen) return;
    S.settingsOpen = false;
    var sheet = $('settings-sheet');
    if (sheet) sheet.hidden = true;
    if (S.screen === 'env' && S.env.installed && !S.task) {
      setScreen('workbench', []);
    }
  }
  function requestNotify() {
    if (notifyGranted()) { toast('通知权限已允许'); renderSettings(); return; }
    try { B.requestNotificationPermission(); } catch (e) { /* ignore */ }
    toast('已请求通知权限，请在系统弹窗中允许');
    setTimeout(function () {
      refreshInfo();
      if (S.settingsOpen) renderSettings();
      if (notifyGranted()) { updateTopbar(); toast('通知权限已允许', 'ok'); }
    }, 800);
  }
  function reselfCheck() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    closeSettings();
    refreshInfo();
    var pending = getPending();
    var sessions = S.info.activeSessions || [];
    if (pending || sessions.length) { showRecovery(pending); return; }
    S.backendReady = false;
    S.envFlow = null;
    S.envAutoStarted = false;
    S.autoDoneSig = '';
    S.autoOffSig = '';
    S.auto.sig = '';
    S.auto.deadline = 0;
    S.touched = { manager: false, source: false };
    S.recPending = null;
    S.recStatus = null;
    runBoot();
  }

  // -------------------------------------------------------------- runtime tick
  function startTick() {
    if (S.tickTimer) clearInterval(S.tickTimer);
    S.tickTimer = setInterval(tick, 250);
    tick();
  }
  function tick() {
    if (!B) return;
    if (S.task) {
      if (S.task.kind === 'build') tickBuild();
      else if (S.task.kind === 'env') {
        if (!S.task.check && S.envFlow) {
          if (S.envFlow.phase === 'download') tickEnvDownload();
          else if (S.envFlow.phase === 'install') tickEnvInstall();
        }
      } else if (S.task.kind === 'manager') tickMgr();
    }
    if (S.build && !S.build.done && S.task && S.task.kind === 'build' && S.screen === 'build') {
      if ($('build-timer')) $('build-timer').textContent = fmtDur(Date.now() - S.build.startedAt);
    }
    if (S.screen === 'env' && Date.now() - (S.freeAt || 0) > 1800) {
      S.freeAt = Date.now();
      refreshInfo();
      if ($('env-free')) $('env-free').textContent = Number(S.info.freeBytes) > 0 ? fmtBytes(S.info.freeBytes) : '—';
    }
    if (S.settingsOpen && Date.now() - (S.setAt || 0) > 1500) {
      S.setAt = Date.now();
      refreshInfo();
      renderSettings();
    }
    if (S.screen === 'workbench') tickAutoBuild();
    maybeAutoEnv();
    renderDock();
    updateTopbar();
  }
  function retryBuild() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    var cfg = (S.build && S.build.cfg) ? S.build.cfg : S.cfg;
    startBuild(cfg);
  }
  function cancelAuto() {
    if (S.task) return;
    var sig = buildSig();
    S.autoOffSig = sig;
    S.auto.sig = '';
    S.auto.deadline = 0;
    renderCta();
    renderDock();
    updateTopbar();
    toast('已取消自动开始 · 可手动开始，或修改选项重新倒计时');
  }
  function onStartBuild() {
    if (S.task) { toast('任务进行中，请稍候'); return; }
    if (!S.env.installed) {
      if (!S.backendReady) { toast('后端尚未就绪，请重新自检', 'err'); return; }
      var eff = envEffective();
      if (!eff.ready) { toast('环境包尚未发布，暂时无法安装编译环境', 'err'); if (S.screen === 'env') renderEnv(); return; }
      var flow = S.envFlow;
      if (flow && flow.phase === 'error') { envRetry(); return; }
      if (S.screen !== 'env') setScreen('env', ['workbench']);
      startEnvFlow();
      return;
    }
    if (!S.backendReady) { toast('后端尚未就绪，请重新自检', 'err'); return; }
    var v = validateBuildConfig(S.cfg, true);
    if (!v.ok) { toast(v.message || '配置未完成', 'err'); renderCta(); return; }
    startBuild();
  }
  function commitCfg(kind, value) {
    if (!S.cfg) S.cfg = defaultsCfg();
    if (kind === 'manager') {
      if (value !== 'official' && value !== 'sukisu') return;
      S.cfg.manager = value; S.touched.manager = true; S.autoOffSig = '';
    } else if (kind === 'source') {
      if (value !== 'builtin' && value !== 'git' && value !== 'local') return;
      S.cfg.source = value; S.touched.source = true; S.autoOffSig = '';
    } else if (kind === 'jobs') {
      if (value !== '1' && value !== '2') return;
      S.cfg.jobs = value; S.autoOffSig = '';
    } else {
      return;
    }
    saveCfg();
    syncCfgUI();
    if (S.screen === 'workbench') {
      tickAutoBuild();
      if (S.screen === 'workbench') renderWorkbench();
    }
    renderDock();
    updateTopbar();
  }
  function onCfgChange(ev) {
    var el = ev.target;
    if (!el || el.type !== 'radio' || !el.name) return;
    commitCfg(el.name, el.value);
  }
  function onCfgInput(ev) {
    var el = ev.target;
    if (!el || !el.id) return;
    if (el.id === 'in-repo') { S.cfg.repo = el.value; S.touched.source = true; S.autoOffSig = ''; }
    else if (el.id === 'in-ref') { S.cfg.ref = el.value; S.touched.source = true; S.autoOffSig = ''; }
    else if (el.id === 'in-path') { S.cfg.path = el.value; S.touched.source = true; S.autoOffSig = ''; }
    else return;
    saveCfg();
    if (S.screen === 'workbench') {
      tickAutoBuild();
      if (S.screen === 'workbench') renderCta();
    }
    renderDock();
  }
  function goBack() {
    if (S.settingsOpen) { closeSettings(); return; }
    if (S.screen === 'boot' || S.screen === 'recovery' || S.screen === 'workbench') return;
    var nav = (S.nav || []).slice();
    var target = nav.length ? nav.pop() : 'workbench';
    if (target === 'boot' || target === 'workbench' || target === 'env' || target === 'build' || target === 'result' || target === 'manager') {
      setScreen(target, nav);
    } else {
      setScreen('workbench', []);
    }
  }
  function handleBack() {
    if (S.settingsOpen) { closeSettings(); return true; }
    if (S.screen === 'boot' || S.screen === 'recovery' || S.screen === 'workbench') return false;
    goBack();
    return true;
  }
  function bootEnter() {
    if (!S.backendReady) { toast('后端尚未就绪，请先重新自检', 'err'); return; }
    setScreen(S.env.installed ? 'workbench' : 'env', ['workbench']);
  }

  // --------------------------------------------------------------- resume path
  function resumeBuild(sess, pending) {
    S.env.installed = true;
    if (!S.env.version) S.env.version = envEffective().version;
    S.backendReady = true;
    var cfg = (pending && pending.kind === 'build' && pending.cfg) ? normalizeCfg(pending.cfg) : normalizeCfg(S.cfg);
    S.cfg = cfg;
    saveCfg();
    var startedAt = Number(sess && sess.startedAt) || (pending && pending.startedAt) || Date.now();
    S.autoDoneSig = buildSig(cfg);
    S.autoOffSig = '';
    S.auto.sig = '';
    S.auto.deadline = 0;
    S.touched = { manager: true, source: true };
    S.lastBuildCfg = cfg;
    resetBuildScreen(cfg, startedAt);
    var b = {
      id: sess.id, cfg: cfg, startedAt: startedAt, since: 0,
      stdout: '', stderr: '', term: null, stage: '', stageIdx: -1,
      done: false, ok: false, exitCode: null, error: '', resumed: true,
      lost: false, cancelled: false, pollFails: 0, finishedAt: 0
    };
    b.term = new Term($('build-log'), $('build-log-meta'), $('build-jump'), {
      empty: '正在重新连接构建会话…',
      onLine: buildOnLine
    });
    S.build = b;
    S.task = { kind: 'build', id: sess.id, startedAt: startedAt, screen: 'build' };
    setPending({ kind: 'build', cfg: cfg, startedAt: startedAt });
    setScreen('build', ['workbench']);
    keepAliveOn('正在编译内核 · 请保持充电');
    updateTopbar();
    renderDock();
  }
  function resumeEnvInstall(sess, pending) {
    S.backendReady = true;
    S.env.installed = false;
    var eff = envEffective();
    S.envFlow = {
      phase: 'install', id: sess.id, url: eff.url, name: envFileName(eff),
      bytes: 0, total: eff.size, localPath: '', term: null, since: 0,
      stdout: '', stderr: '', error: '', errorPhase: '', diag: '',
      startedAt: Number(sess && sess.startedAt) || Date.now(), resumed: true, pollFails: 0
    };
    ensureEnvTerm();
    S.envAutoStarted = true;
    S.task = { kind: 'env', id: sess.id, startedAt: S.envFlow.startedAt, screen: 'env' };
    setPending({ kind: 'env', startedAt: S.envFlow.startedAt });
    setScreen('env', ['workbench']);
    keepAliveOn('正在安装编译环境 · 请保持充电');
    updateTopbar();
    renderDock();
  }
  function initResume() {
    var info = S.info || {};
    var pending = getPending();
    var sessions = info.activeSessions || [];
    var buildSess = null, envSess = null;
    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i] || {};
      if (s.tag === 'build' && !buildSess) buildSess = s;
      else if (s.tag === 'env-install' && !envSess) envSess = s;
    }
    if (buildSess) { resumeBuild(buildSess, pending); return; }
    if (envSess) { resumeEnvInstall(envSess, pending); return; }
    if (pending && pending.kind === 'env') {
      var eff = envEffective();
      var dl = (info.activeDownloads || []).filter(function (x) { return x && x.name === envFileName(eff); })[0];
      if (dl && eff.ready) {
        S.resumeDownload = dl;
        runBoot();
        return;
      }
    }
    if (pending) { showRecovery(pending); return; }
    runBoot();
  }

  // -------------------------------------------------------------- preview mode
  function previewInit() {
    var preset = S.preview || 'workbench';
    B = makePreviewBridge(preset, S.info);
    var pi = null;
    try { pi = parseJ(B.getInfo()); } catch (e) { pi = null; }
    if (pi && typeof pi === 'object') S.info = pi;
    S.preview = preset;
    S.cfg = loadCfg();
    S.autoDoneSig = '';
    S.autoOffSig = '';
    S.auto.sig = '';
    S.auto.deadline = 0;
    S.touched = { manager: false, source: false };
    fillBootInfo();
    var envPresets = ['env', 'env-ready', 'env-run', 'env-progress', 'env-error', 'env-unreleased'];
    if (preset === 'boot' || /^error-/.test(preset)) {
      S.backendReady = false;
      S.env.installed = false;
      S.env.version = '';
      S.env.clang = '';
      S.latest = null;
      setScreen('boot', []);
      startTick();
      runBoot();
      return;
    }
    if (envPresets.indexOf(preset) >= 0) {
      S.backendReady = true;
      S.env.installed = false;
      S.env.version = '';
      S.env.clang = '';
      S.latest = null;
      S.envAutoStarted = false;
      S.envFlow = null;
      setScreen('env', ['workbench']);
      startTick();
      return;
    }
    S.backendReady = true;
    S.env.installed = true;
    S.env.version = String(CFG.ENV_VERSION || 'env-v1');
    S.env.clang = '13.0.0 (preview)';
    S.latest = previewLatest();
    if (preset === 'build' || preset === 'build-ok' || preset === 'build-error') {
      S.touched = { manager: true, source: true };
      setScreen('workbench', []);
      startTick();
      return;
    }
    if (preset === 'result') {
      S.result = normalizeResult(previewLatest());
      S.resultOrigin = 'preview';
      S.resultDuration = PV.durationMs;
      setScreen('result', ['workbench']);
      startTick();
      return;
    }
    if (preset === 'manager') {
      setScreen('manager', ['workbench']);
      startTick();
      return;
    }
    if (preset === 'recovery') {
      S.pendingMem = { kind: 'build', cfg: defaultsCfg(), startedAt: Date.now() - 5 * 60 * 1000, savedAt: Date.now() - 5 * 60 * 1000 };
      showRecovery(S.pendingMem);
      startTick();
      return;
    }
    if (preset === 'settings') {
      setScreen('workbench', []);
      openSettings();
      startTick();
      return;
    }
    setScreen('workbench', []);
    startTick();
  }

  // ----------------------------------------------------------------- bindings
  function initApp() {
    try {
      var raw = NATIVE ? NATIVE.getInfo() : '';
      var info = parseJ(raw);
      if (info && typeof info === 'object') S.info = info;
    } catch (e) { S.info = S.info || {}; }
    S.preview = S.preview || String(S.info.preview || '');
    S.cfg = loadCfg();
    if (!NATIVE) {
      fillBootInfo();
      setScreen('boot', []);
      bootSetCheck('root', 'fail', '原生桥不可用');
      bootFail('原生桥不可用', '未检测到 KF 原生接口，页面无法执行自检。请通过正常安装的 APK 启动；预览模式请使用调试包并传入 kf_preview。', '');
      return;
    }
    bindEvents();
    window.__kfHandleBack = handleBack;
    window.__kfOnResume = function () {
      refreshInfo();
      if (S.screen === 'workbench') renderWorkbench();
      if (S.screen === 'env') renderEnv();
      if (S.screen === 'result') renderResult();
      if (S.screen === 'manager') renderManager();
      if (S.settingsOpen) renderSettings();
      tick();
    };
    if (S.preview) { previewInit(); S.initDone = true; return; }
    B = NATIVE;
    refreshInfo();
    fillBootInfo();
    setScreen('boot', []);
    initResume();
    startTick();
    S.initDone = true;
  }
  function bindEvents() {
    document.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      var copyEl = t.closest('[data-copy]');
      if (copyEl) {
        ev.preventDefault();
        copyText(copyEl.getAttribute('data-copy') || '', copyEl.getAttribute('data-copylabel') || '已复制');
        return;
      }
      var optEl = t.closest('.opt');
      if (optEl) {
        var opt = optEl.getAttribute('data-opt') || '';
        if (opt === 'jobs1' || opt === 'jobs2') commitCfg('jobs', opt === 'jobs1' ? '1' : '2');
        else commitCfg('manager', opt);
        return;
      }
      var actEl = t.closest('[data-act]');
      if (!actEl) return;
      var act = actEl.getAttribute('data-act');
      var fn = ACTIONS[act];
      if (fn) { ev.preventDefault(); fn(actEl, ev); }
    }, false);
    document.addEventListener('change', onCfgChange, false);
    document.addEventListener('input', onCfgInput, false);
    var back = $('btn-back');
    if (back) back.addEventListener('click', goBack);
    var sys = $('btn-system');
    if (sys) sys.addEventListener('click', openSettings);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      refreshInfo();
      if (S.screen === 'workbench') { tickAutoBuild(); if (S.screen === 'workbench') renderWorkbench(); }
      if (S.screen === 'env') renderEnv();
      if (S.screen === 'result') renderResult();
      if (S.screen === 'manager') renderManager();
      if (S.settingsOpen) renderSettings();
      tick();
    });
  }
  var ACTIONS = {
    'to-bench': function () { setScreen('workbench', []); },
    'go-env': function () { setScreen('env', ['workbench']); },
    'active-open': openTask,
    'start-build': onStartBuild,
    'cancel-auto': cancelAuto,
    'build-back': goBack,
    'build-retry': retryBuild,
    'result-logs': openBuildLogs,
    'copy-result': copyResult,
    'open-latest': openLatest,
    'jump-latest': function () { if (S.build && S.build.term) S.build.term.jump(); },
    'open-manager': openManager,
    'mgr-start': mgrStart,
    'mgr-browser': function () { mgrOpen(mgrUrl()); },
    'mgr-copy-url': function () { mgrCopy(mgrUrl()); },
    'mgr-sukisu-open': function () { mgrOpen(String(CFG.SUKISU_MANAGER_URL || '').trim()); },
    'mgr-sukisu-copy': function () { mgrCopy(String(CFG.SUKISU_MANAGER_URL || '').trim()); },
    'close-settings': closeSettings,
    'request-notify': requestNotify,
    'reselfcheck': reselfCheck,
    'rec-check': recCheck,
    'rec-reboot': recReboot,
    'rec-bench': recBench,
    'env-retry': envRetry,
    'env-recheck': envRecheck,
    'boot-retry': runBoot,
    'boot-enter': bootEnter,
    'boot-diag-copy': function () { copyText(S.bootDiagText || '', '已复制启动诊断'); }
  };

  initApp();
})();

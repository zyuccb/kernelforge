/* Theme bootstrap. Loaded synchronously in <head> before styles.css so the
   first paint already uses the chosen light/dark scheme (no flash).
   Preference: localStorage["kf.theme"] = "system" | "light" | "dark". */
(function () {
  var pref = 'system';
  try {
    var stored = localStorage.getItem('kf.theme');
    if (stored === 'light' || stored === 'dark' || stored === 'system') pref = stored;
  } catch (e) { /* storage unavailable: fall back to system */ }
  var dark = pref === 'dark';
  if (pref === 'system') {
    try { dark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
    catch (e2) { dark = false; }
  }
  var root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  root.setAttribute('data-theme-pref', pref);
})();

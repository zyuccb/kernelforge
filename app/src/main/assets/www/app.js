/* KernelForge UI logic — placeholder while the real controller is being written.
 * This file exists so CI can validate the build and packaging pipeline; it is
 * replaced by the full controller in the next commit. */
(function () {
  "use strict";
  function ready(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }
  ready(function () {
    var hint = document.getElementById("boot-hint");
    if (hint) hint.textContent = "正在装配界面控制器…";
  });
})();

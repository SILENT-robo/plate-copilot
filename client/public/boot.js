(function () {
  if (typeof window === "undefined") return;

  window.__pcMounted = false;

  function showBootError() {
    if (window.__pcMounted) return;
    var apply = function () {
      if (window.__pcMounted) return;
      var box = document.getElementById("pc-boot-error");
      var btn = document.getElementById("pc-boot-retry");
      if (box) {
        box.hidden = false;
      }
      if (btn && !btn.__pcBound) {
        btn.__pcBound = true;
        btn.addEventListener("click", function () {
          window.location.reload();
        });
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", apply, { once: true });
    } else {
      apply();
    }
  }

  window.__pcShowBootError = showBootError;
  window.__pcMarkMounted = function () {
    window.__pcMounted = true;
  };

  window.addEventListener(
    "error",
    function (event) {
      if (window.__pcMounted) return;
      var target = event && event.target;
      if (target && target !== window) {
        var tag = (target.tagName || "").toUpperCase();
        var url = target.src || target.href || "";
        if (
          (tag === "SCRIPT" || tag === "LINK") &&
          String(url).indexOf("/assets/") !== -1
        ) {
          showBootError();
        }
        return;
      }
      showBootError();
    },
    true
  );

  window.addEventListener("unhandledrejection", function () {
    if (!window.__pcMounted) {
      showBootError();
    }
  });
})();

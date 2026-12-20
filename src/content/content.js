(() => {
  if (window.__bugtracer_content_installed__) return;
  window.__bugtracer_content_installed__ = true;

  window.addEventListener("__bugtracer_event__", (event) => {
    if (!chrome.runtime?.id) return;
    const { kind, payload } = event.detail || {};
    if (!kind || !payload) return;
    chrome.runtime.sendMessage({ type: "BUGTRACER_EVENT", kind, payload }).catch(() => {});
  });
})();

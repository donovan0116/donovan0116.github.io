/* Run page actions inside a dedicated worker so rolls and imports do not block the UI. */
(() => {
  if (document.currentScript.hasAttribute("data-host-engine") && location.hash.startsWith("#join=")) return;
  const worker = new Worker(new URL('rule-worker.js', document.currentScript.src));
  const pending = new Map();
  let nextId = 0;
  let failure;
  function showError(message) {
    let notice = document.getElementById('engine-error');
    if (!notice) {
      notice = document.createElement('p');
      notice.id = 'engine-error';
      notice.setAttribute('role', 'alert');
      document.body.prepend(notice);
    }
    notice.textContent = message;
  }
  worker.onerror = () => {
    failure = new Error('规则引擎启动失败，请刷新页面。');
    showError(failure.message);
    for (const call of pending.values()) call.reject(failure);
    pending.clear();
  };
  worker.onmessage = ({data}) => {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.error) {
      showError('操作失败，请确认浏览器允许保存网站数据，并尝试刷新。');
      call.reject(new Error(data.error));
    } else {
      call.resolve(new Response(JSON.stringify(data.result), {status: data.status}));
    }
  };
  window.requestDice = (path, options = {}) => new Promise((resolve, reject) => {
    if (failure) { reject(failure); return; }
    const id = ++nextId;
    pending.set(id, {resolve, reject});
    worker.postMessage({id, path, method: options.method || 'GET', body: options.body || '{}'});
  });
})();

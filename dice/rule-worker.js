importScripts('runtime/pyodide.js');

const directory = new URL('.', self.location.href);
function openDatabase() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('sh-dice:' + directory.pathname, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('game');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function startEngine() {
  const [py, bundle, db] = await Promise.all([
    loadPyodide({indexURL: new URL('runtime/', directory).href}),
    fetch('engine.zip').then(res => {
      if (!res.ok) throw Error('规则文件加载失败');
      return res.arrayBuffer();
    }), openDatabase()
  ]);
  py.unpackArchive(bundle, 'zip', {extractDir: '/app'});
  py.runPython("import sys; sys.path.insert(0, '/app')");
  return {api: py.pyimport('sh_dice.browser'), db};
}
const engine = startEngine();
engine.catch(() => {}); // Deliver startup errors to each waiting page action.
let loadedRevision = -1;

// Compare revisions inside the write transaction so two tabs cannot discard each other's cards.
function transact(db, expected, files) {
  const writing = expected !== undefined;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('game', writing ? 'readwrite' : 'readonly');
    const store = tx.objectStore('game');
    const read = store.get('state');
    let result;
    read.onsuccess = () => {
      const state = read.result || {revision: 0, files: '{}'};
      if (!writing) result = state;
      else if (state.revision === expected) {
        result = true;
        store.put({revision: expected + 1, files}, 'state');
      } else result = false;
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || Error('浏览器无法保存数据，请检查可用空间。'));
  });
}
async function request({path, method, body}) {
  const {api, db} = await engine;
  const write = method === 'POST' && path !== '/api/roll';
  for (;;) {
    const state = await transact(db);
    if (loadedRevision !== state.revision) {
      api.restore_state(state.files);
      loadedRevision = state.revision;
    }
    if (write) loadedRevision = -1;
    const [status, result] = JSON.parse(api.request(path, method, body));
    if (write && result.ok) {
      if (!await transact(db, state.revision, api.snapshot())) continue;
      loadedRevision = state.revision + 1;
    }
    return {status, result};
  }
}
let queue = Promise.resolve();
self.onmessage = ({data}) => {
  queue = queue.then(async () => {
    try { self.postMessage({id: data.id, ...await request(data)}); }
    catch (error) { self.postMessage({id: data.id, error: String(error.message || error)}); }
  });
};

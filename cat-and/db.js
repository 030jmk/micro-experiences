// Saved games in IndexedDB. Falls back to localStorage, then to memory, so the app still runs if storage is blocked.
const NAME = 'catan-companion', VERSION = 1, LS = 'catan-companion:games';
const wait = (rq) => new Promise((ok, no) => { rq.onsuccess = () => ok(rq.result); rq.onerror = () => no(rq.error); });
let db = null, mem = {};
export let kind = 'indexeddb';

export async function open() {
  try {
    const rq = indexedDB.open(NAME, VERSION);
    rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains('games')) rq.result.createObjectStore('games', { keyPath: 'id' }); };
    db = await wait(rq);
    db.onversionchange = () => db.close();
    navigator.storage?.persist?.().catch(() => {});
  } catch {
    db = null;
    try { mem = JSON.parse(localStorage.getItem(LS) || '{}'); localStorage.setItem(LS, JSON.stringify(mem)); kind = 'localstorage'; } catch { kind = 'memory'; }
  }
}
const store = (mode) => db.transaction('games', mode).objectStore('games');
const flush = () => { if (kind === 'localstorage') localStorage.setItem(LS, JSON.stringify(mem)); };
export const all = async () => (db ? wait(store('readonly').getAll()) : Object.values(mem));
export function put(game) {
  if (!db) { mem[game.id] = JSON.parse(JSON.stringify(game)); flush(); return Promise.resolve(); }
  return new Promise((ok, no) => {
    const tx = db.transaction('games', 'readwrite');
    tx.objectStore('games').put(game);
    tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error);
  });
}
export async function del(id) { if (db) await wait(store('readwrite').delete(id)); else { delete mem[id]; flush(); } }

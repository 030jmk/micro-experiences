const DB_NAME = 'ensemble-planner'
const DB_VERSION = 1

let dbPromise = null

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
        if (!db.objectStoreNames.contains('media')) db.createObjectStore('media')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'))
  })
}

function result(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function saveProject(project, dirty) {
  const db = await open()
  const tx = db.transaction('kv', 'readwrite')
  tx.objectStore('kv').put({ project, dirty, savedAt: Date.now() }, 'current')
  return done(tx)
}

export async function loadProject() {
  const db = await open()
  return result(db.transaction('kv').objectStore('kv').get('current'))
}

export async function putMedia(id, rec) {
  const db = await open()
  const tx = db.transaction('media', 'readwrite')
  tx.objectStore('media').put(rec, id)
  return done(tx)
}

export async function loadAllMedia() {
  const db = await open()
  const store = db.transaction('media').objectStore('media')
  const [keys, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())])
  return keys.map((k, i) => [k, values[i]])
}

export async function deleteMedia(ids) {
  if (!ids.length) return
  const db = await open()
  const tx = db.transaction('media', 'readwrite')
  const store = tx.objectStore('media')
  for (const id of ids) store.delete(id)
  return done(tx)
}

/** Replace everything stored with a freshly opened or created project. */
export async function replaceAll(project, mediaEntries, dirty) {
  const db = await open()
  const tx = db.transaction(['kv', 'media'], 'readwrite')
  const mediaStore = tx.objectStore('media')
  mediaStore.clear()
  for (const [id, rec] of mediaEntries) mediaStore.put(rec, id)
  tx.objectStore('kv').put({ project, dirty, savedAt: Date.now() }, 'current')
  return done(tx)
}

export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist()
    }
  } catch {
    // Best effort only.
  }
}

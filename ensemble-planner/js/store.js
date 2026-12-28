export const FORMAT_VERSION = 1

const HISTORY_LIMIT = 150
const COALESCE_MS = 1200

let project = null
let past = []
let future = []
let lastKey = null
let lastTime = 0
let dirty = false

const media = new Map()
const urls = new Map()
const listeners = new Set()

export function uid(prefix) {
  return prefix + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 7)
}

export function emptyCue(number = '') {
  return {
    id: uid('c'),
    number: String(number),
    title: '',
    slide: { mediaId: null, caption: '' },
    narration: { text: '', speaker: '' },
    music: { piece: '', composer: '', audioId: null, scoreIds: [], instruction: '' },
    techNotes: '',
    durationSec: null,
    credits: '',
  }
}

export function emptyProject() {
  const now = new Date().toISOString()
  return {
    formatVersion: FORMAT_VERSION,
    meta: {
      title: '',
      date: '',
      venue: '',
      performers: [],
      notes: '',
      createdAt: now,
      updatedAt: now,
    },
    cues: [emptyCue(1)],
    media: {},
  }
}

export function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit(event) {
  for (const fn of listeners) fn(event)
}

export function getProject() {
  return project
}

export function isDirty() {
  return dirty
}

export function setDirty(value) {
  dirty = value
  emit({ type: 'dirty' })
}

export function canUndo() {
  return past.length > 0
}

export function canRedo() {
  return future.length > 0
}

/** Replace the whole project (new, opened file, restored autosave). Clears history. */
export function loadProject(next, mediaEntries, { dirty: isDirtyNow = false } = {}) {
  for (const url of urls.values()) URL.revokeObjectURL(url)
  urls.clear()
  media.clear()
  if (mediaEntries) for (const [id, rec] of mediaEntries) media.set(id, rec)
  project = next
  past = []
  future = []
  lastKey = null
  dirty = isDirtyNow
  emit({ type: 'load' })
}

/**
 * Mutate the project through `mutator`. Successive edits with the same `key`
 * (e.g. typing in one field) collapse into a single undo step.
 */
export function update(mutator, { key = null, source = null } = {}) {
  const now = Date.now()
  const coalesce = key !== null && key === lastKey && now - lastTime < COALESCE_MS
  if (!coalesce) {
    past.push(structuredClone(project))
    if (past.length > HISTORY_LIMIT) past.shift()
  }
  future = []
  mutator(project)
  project.meta.updatedAt = new Date().toISOString()
  lastKey = key
  lastTime = now
  dirty = true
  emit({ type: 'update', source })
}

export function undo() {
  if (!past.length) return
  future.push(structuredClone(project))
  project = past.pop()
  lastKey = null
  dirty = true
  emit({ type: 'history' })
}

export function redo() {
  if (!future.length) return
  past.push(structuredClone(project))
  project = future.pop()
  lastKey = null
  dirty = true
  emit({ type: 'history' })
}

/* ---------- Media blobs (kept outside the undo history) ---------- */

export function addMedia(rec) {
  const id = uid('m')
  media.set(id, rec)
  emit({ type: 'media-added', id, rec })
  return id
}

export function getMedia(id) {
  return id ? media.get(id) : undefined
}

export function allMedia() {
  return media
}

export function mediaUrl(id) {
  const rec = getMedia(id)
  if (!rec) return null
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(rec.blob))
  return urls.get(id)
}

export function referencedMediaIds(p = project) {
  const ids = new Set()
  for (const cue of p.cues) {
    if (cue.slide.mediaId) ids.add(cue.slide.mediaId)
    if (cue.music.audioId) ids.add(cue.music.audioId)
    for (const id of cue.music.scoreIds) ids.add(id)
  }
  return ids
}

export function referencedMediaBytes() {
  let total = 0
  for (const id of referencedMediaIds()) total += getMedia(id)?.blob.size || 0
  return total
}

/** Media name/type as stored in the script, falling back to the blob record. */
export function mediaInfo(id) {
  return project.media[id] || getMedia(id) || null
}

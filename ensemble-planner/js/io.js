import { FORMAT_VERSION, emptyCue, emptyProject, referencedMediaIds, uid } from './store.js'

// iOS and iPadOS grey out files whose extension they do not know (such as .ensemble),
// so the file picker must not filter by type there. Contents are checked after picking.
const isAppleTouch = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const OPEN_ACCEPT = isAppleTouch ? '*/*' : '.ensemble,.json,.zip,application/zip,application/json'

const EXT_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
}

const TYPE_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_TYPE).map(([t, e]) => [e, t]))

function extFor(type, name) {
  return EXT_BY_TYPE[type] || (name && name.includes('.') ? name.split('.').pop().toLowerCase() : 'bin')
}

function getJSZip() {
  if (!window.JSZip) throw new Error('The ZIP library has not loaded yet. Please try again in a moment.')
  return window.JSZip
}

/* ---------- Validation and migration ---------- */

const str = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v))
const idOrNull = (v) => (typeof v === 'string' && v ? v : null)

function migrate(raw) {
  const version = Number(raw.formatVersion ?? 1)
  if (!Number.isFinite(version) || version < 1) throw new Error('This file has an unknown format version.')
  if (version > FORMAT_VERSION) {
    throw new Error('This file was made with a newer version of Ensemble Planner. Please update the app and try again.')
  }
  // Future: step-wise upgrades, e.g. if (version < 2) raw = upgradeV1toV2(raw)
  return raw
}

/** Fill in defaults and coerce types so the rest of the app can trust the shape. */
export function normalizeProject(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.cues)) {
    throw new Error('This does not look like an Ensemble Planner script (no "cues" list found).')
  }
  const raw = migrate(input)
  const base = emptyProject()
  const m = raw.meta && typeof raw.meta === 'object' ? raw.meta : {}

  const seen = new Set()
  const cues = raw.cues.map((c, i) => {
    const d = emptyCue(i + 1)
    c = c && typeof c === 'object' ? c : {}
    let id = typeof c.id === 'string' && c.id ? c.id : uid('c')
    if (seen.has(id)) id = uid('c')
    seen.add(id)
    const slide = c.slide || {}
    const narration = c.narration || {}
    const music = c.music || {}
    const dur = Number(c.durationSec)
    return {
      id,
      number: c.number === undefined || c.number === null ? d.number : str(c.number),
      title: str(c.title),
      slide: { mediaId: idOrNull(slide.mediaId), caption: str(slide.caption) },
      narration: { text: str(narration.text), speaker: str(narration.speaker) },
      music: {
        piece: str(music.piece),
        composer: str(music.composer),
        audioId: idOrNull(music.audioId),
        scoreIds: Array.isArray(music.scoreIds) ? music.scoreIds.filter((x) => typeof x === 'string' && x) : [],
        instruction: str(music.instruction),
      },
      techNotes: str(c.techNotes),
      durationSec: c.durationSec === null || c.durationSec === undefined || !Number.isFinite(dur) || dur < 0 ? null : dur,
      credits: str(c.credits),
    }
  })

  const media = {}
  if (raw.media && typeof raw.media === 'object') {
    for (const [id, info] of Object.entries(raw.media)) {
      if (!info || typeof info !== 'object') continue
      media[id] = { file: info.file ? str(info.file) : null, type: str(info.type), name: str(info.name) }
    }
  }

  return {
    formatVersion: FORMAT_VERSION,
    meta: {
      title: str(m.title),
      date: str(m.date),
      venue: str(m.venue),
      performers: Array.isArray(m.performers)
        ? m.performers.filter((p) => p && typeof p === 'object').map((p) => ({ name: str(p.name), role: str(p.role) }))
        : [],
      notes: str(m.notes),
      createdAt: str(m.createdAt) || base.meta.createdAt,
      updatedAt: str(m.updatedAt) || base.meta.updatedAt,
    },
    cues,
    media,
  }
}

/* ---------- Export ---------- */

function cleanForExport(project, mediaMap, includeFiles) {
  const out = structuredClone(project)
  out.formatVersion = FORMAT_VERSION
  out.media = {}
  for (const id of referencedMediaIds(project)) {
    const rec = mediaMap.get(id)
    const info = project.media[id] || {}
    const type = rec?.type || info.type || ''
    const name = rec?.name || info.name || ''
    out.media[id] = {
      file: includeFiles && rec ? `media/${id}.${extFor(type, name)}` : null,
      type,
      name,
    }
  }
  return out
}

export async function buildEnsemble(project, mediaMap) {
  const JSZip = getJSZip()
  const zip = new JSZip()
  const script = cleanForExport(project, mediaMap, true)
  zip.file('mimetype', 'application/x-ensemble', { compression: 'STORE' })
  zip.file('script.json', JSON.stringify(script, null, 2))
  for (const [id, info] of Object.entries(script.media)) {
    if (!info.file) continue
    // Media is already compressed; storing avoids burning CPU for no gain.
    zip.file(info.file, mediaMap.get(id).blob, { compression: 'STORE' })
  }
  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE' })
}

export function buildJson(project, mediaMap) {
  const script = cleanForExport(project, mediaMap, false)
  return new Blob([JSON.stringify(script, null, 2)], { type: 'application/json' })
}

/** Local date and time as YYYY-MM-DD_HHmm, used to tell saved versions apart. */
export function timestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}`
}

/** File name for an export, e.g. rivers-a-chamber-evening_2026-12-28_1345.ensemble */
export function exportFileName(project, ext) {
  return `${fileBaseName(project)}_${timestamp()}.${ext}`
}

export function fileBaseName(project) {
  const title = project.meta.title.trim() || 'performance'
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
    .slice(0, 60)
  return slug || 'performance'
}

export async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/* ---------- Import ---------- */

async function isZip(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  return head[0] === 0x50 && head[1] === 0x4b
}

/**
 * Read an .ensemble (ZIP) or .json file.
 * Returns { project, media: [[id, record]], missing: number }.
 */
export async function readProjectFile(file) {
  if (await isZip(file)) return readEnsemble(file)

  let parsed
  try {
    parsed = JSON.parse(await file.text())
  } catch {
    throw new Error(`"${file.name}" is neither an .ensemble file nor valid JSON.`)
  }
  const project = normalizeProject(parsed)
  const missing = referencedMediaIds(project).size
  return { project, media: [], missing }
}

async function readEnsemble(file) {
  const JSZip = getJSZip()
  let zip
  try {
    zip = await JSZip.loadAsync(file)
  } catch {
    throw new Error(`"${file.name}" could not be opened. The file may be damaged.`)
  }
  const scriptEntry = zip.file('script.json')
  if (!scriptEntry) throw new Error(`"${file.name}" has no script.json inside.`)

  let parsed
  try {
    parsed = JSON.parse(await scriptEntry.async('string'))
  } catch {
    throw new Error('The script inside this file is not valid JSON.')
  }
  const project = normalizeProject(parsed)

  const media = []
  let missing = 0
  for (const id of referencedMediaIds(project)) {
    const info = project.media[id]
    const entry = info?.file ? zip.file(info.file) : null
    if (!entry) {
      missing++
      continue
    }
    const type = info.type || TYPE_BY_EXT[info.file.split('.').pop().toLowerCase()] || 'application/octet-stream'
    const data = await entry.async('arraybuffer')
    media.push([id, { blob: new Blob([data], { type }), type, name: info.name || info.file.split('/').pop() }])
  }
  return { project, media, missing }
}

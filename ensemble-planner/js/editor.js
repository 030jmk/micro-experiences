import * as store from './store.js'
import {
  $,
  esc,
  icons,
  toast,
  confirmDialog,
  busy,
  pickFiles,
  formatDuration,
  parseDuration,
  formatBytes,
  formatDate,
} from './ui.js'
import {
  prepareImage,
  prepareAudio,
  prepareScoreFiles,
  IMAGE_ACCEPT,
  AUDIO_ACCEPT,
  SCORE_ACCEPT,
  isImage,
  isAudio,
  isPdf,
} from './media.js'

export const STORAGE_WARN_BYTES = 200 * 1024 * 1024

let selected = 'meta'
let renderedItem = null
let dragId = null

const list = () => $('#cue-list')
const editor = () => $('#editor')

/* ---------- Helpers ---------- */

export function cueLabel(cue) {
  if (cue.title.trim()) return cue.title.trim()
  if (cue.music.piece.trim()) return cue.music.piece.trim()
  if (cue.slide.caption.trim()) return cue.slide.caption.trim()
  const words = cue.narration.text.trim().split(/\s+/).filter(Boolean)
  if (words.length) return words.slice(0, 7).join(' ') + (words.length > 7 ? '…' : '')
  return ''
}

function currentCue(p = store.getProject()) {
  return p.cues.find((c) => c.id === selected)
}

function setPath(obj, path, value) {
  const keys = path.split('.')
  let o = obj
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]]
  o[keys.at(-1)] = value
}

function isAutoNumbered(cues) {
  return cues.every((c, i) => c.number === String(i + 1))
}

function renumber(cues) {
  cues.forEach((c, i) => (c.number = String(i + 1)))
}

/** Apply a structural change to the cue list, keeping 1..n numbering if it was already in use. */
function mutateCues(fn, opts) {
  store.update((p) => {
    const auto = isAutoNumbered(p.cues)
    fn(p)
    if (auto) renumber(p.cues)
  }, opts)
}

function isMobile() {
  return window.matchMedia('(max-width: 760px)').matches
}

/* ---------- Selection ---------- */

export function select(id, { showEditor = true } = {}) {
  selected = id
  if (showEditor) document.body.classList.add('show-editor')
  renderList()
  renderEditor()
  if (showEditor && isMobile()) editor().scrollTop = 0
}

export function showList() {
  document.body.classList.remove('show-editor')
  const li = list().querySelector(`[data-id="${CSS.escape(selected)}"]`)
  li?.scrollIntoView({ block: 'nearest' })
}

/* ---------- Cue list ---------- */

function chips(cue) {
  const out = []
  if (cue.slide.mediaId || cue.slide.caption.trim()) out.push('<span class="chip chip-slide" title="Slide">Slide</span>')
  if (cue.narration.text.trim()) out.push('<span class="chip chip-narration" title="Narration">Narr.</span>')
  if (cue.music.piece.trim() || cue.music.audioId || cue.music.scoreIds.length || cue.music.instruction.trim()) {
    out.push('<span class="chip chip-music" title="Music">Music</span>')
  }
  return out.join('')
}

export function renderList() {
  const p = store.getProject()
  if (!p) return
  const n = p.cues.length
  $('#cue-count').textContent = n ? `(${n})` : ''
  $('#nav-meta').setAttribute('aria-current', String(selected === 'meta'))
  const m = p.meta
  $('#meta-summary').textContent =
    [m.title.trim() || 'Untitled performance', formatDate(m.date), m.venue.trim()].filter(Boolean).join(' · ')

  if (!n) {
    list().innerHTML = '<li class="empty-list">No cues yet. Add the first one below.</li>'
    return
  }
  list().innerHTML = p.cues
    .map((c, i) => {
      const label = cueLabel(c)
      const dur = c.durationSec !== null ? `<span>${formatDuration(c.durationSec)}</span>` : ''
      return `<li class="cue-item" draggable="true" tabindex="0" data-id="${esc(c.id)}" aria-current="${c.id === selected}">
        <span class="cue-num">${esc(c.number.trim() || '–')}</span>
        <div class="cue-main">
          <div class="cue-title${label ? '' : ' placeholder'}">${esc(label || 'Untitled cue')}</div>
          <div class="cue-meta">${chips(c)}${dur}</div>
        </div>
        <div class="cue-move">
          <button type="button" data-move="-1" aria-label="Move cue up" ${i === 0 ? 'disabled' : ''}>${icons.up}</button>
          <button type="button" data-move="1" aria-label="Move cue down" ${i === n - 1 ? 'disabled' : ''}>${icons.down}</button>
        </div>
      </li>`
    })
    .join('')
}

function moveCue(id, delta) {
  mutateCues((p) => {
    const i = p.cues.findIndex((c) => c.id === id)
    const j = i + delta
    if (i < 0 || j < 0 || j >= p.cues.length) return
    const [cue] = p.cues.splice(i, 1)
    p.cues.splice(j, 0, cue)
  })
}

function moveCueTo(id, targetId, before) {
  if (id === targetId) return
  mutateCues((p) => {
    const from = p.cues.findIndex((c) => c.id === id)
    if (from < 0) return
    const [cue] = p.cues.splice(from, 1)
    let to = p.cues.findIndex((c) => c.id === targetId)
    if (to < 0) to = p.cues.length
    else if (!before) to += 1
    p.cues.splice(to, 0, cue)
  })
}

export function addCue() {
  const p = store.getProject()
  const cue = store.emptyCue()
  const idx = p.cues.findIndex((c) => c.id === selected)
  const numbers = p.cues.map((c) => parseInt(c.number, 10)).filter(Number.isFinite)
  cue.number = String(numbers.length ? Math.max(...numbers) + 1 : p.cues.length + 1)
  mutateCues((proj) => {
    proj.cues.splice(idx >= 0 ? idx + 1 : proj.cues.length, 0, cue)
  })
  select(cue.id)
  editor().querySelector('[data-bind="title"]')?.focus()
}

function duplicateCue() {
  const cue = currentCue()
  if (!cue) return
  const copy = structuredClone(cue)
  copy.id = store.uid('c')
  copy.title = cue.title ? `${cue.title} (copy)` : ''
  mutateCues((p) => {
    const i = p.cues.findIndex((c) => c.id === cue.id)
    p.cues.splice(i + 1, 0, copy)
  })
  select(copy.id)
  toast('Cue duplicated')
}

async function deleteCue() {
  const cue = currentCue()
  if (!cue) return
  const label = cueLabel(cue)
  const ok = await confirmDialog({
    title: 'Delete this cue?',
    message: `Cue ${cue.number || ''}${label ? ` "${label}"` : ''} will be removed. You can undo this.`,
    ok: 'Delete cue',
    danger: true,
  })
  if (!ok) return
  const p = store.getProject()
  const i = p.cues.findIndex((c) => c.id === cue.id)
  const next = p.cues[i + 1] || p.cues[i - 1]
  mutateCues((proj) => proj.cues.splice(i, 1))
  if (next) select(next.id, { showEditor: !isMobile() })
  else select('meta', { showEditor: false })
  if (isMobile()) showList()
  toast('Cue deleted', { duration: 2400 })
}

/* ---------- Media attachment ---------- */

function attach(rec) {
  const id = store.addMedia(rec)
  return id
}

async function attachSlide(file, cueId) {
  if (!isImage(file)) return toast('Please choose an image for the slide.', { error: true })
  busy('Preparing image…')
  try {
    const rec = await prepareImage(file)
    const id = attach(rec)
    store.update((p) => {
      p.media[id] = { type: rec.type, name: rec.name }
      const c = p.cues.find((x) => x.id === cueId)
      if (c) c.slide.mediaId = id
    })
  } catch (err) {
    toast(err.message, { error: true })
  } finally {
    busy(false)
  }
}

function attachAudio(file, cueId) {
  if (!isAudio(file)) return toast('Please choose an audio file (mp3, m4a, wav…).', { error: true })
  const rec = prepareAudio(file)
  const id = attach(rec)
  store.update((p) => {
    p.media[id] = { type: rec.type, name: rec.name }
    const c = p.cues.find((x) => x.id === cueId)
    if (c) c.music.audioId = id
  })
}

async function attachScores(files, cueId) {
  const valid = files.filter((f) => isImage(f) || isPdf(f))
  if (!valid.length) return toast('Please choose images or PDFs of the score.', { error: true })
  busy('Preparing score pages…')
  try {
    const recs = await prepareScoreFiles(valid, (msg) => busy(msg))
    const ids = recs.map((rec) => [attach(rec), rec])
    store.update((p) => {
      const c = p.cues.find((x) => x.id === cueId)
      for (const [id, rec] of ids) {
        p.media[id] = { type: rec.type, name: rec.name }
        c?.music.scoreIds.push(id)
      }
    })
    toast(`${ids.length} score page${ids.length === 1 ? '' : 's'} added`)
  } catch (err) {
    toast(err.message || 'Could not read the score file.', { error: true })
  } finally {
    busy(false)
  }
}

function updateCue(fn) {
  const id = selected
  store.update((p) => {
    const c = p.cues.find((x) => x.id === id)
    if (c) fn(c, p)
  })
}

/* ---------- Editor views ---------- */

function field({ label, hint = '', bind, scope = 'cue', value, type = 'text', placeholder = '', cls = '', inputCls = '', attrs = '' }) {
  const hintHtml = hint ? ` <small>${esc(hint)}</small>` : ''
  const input =
    type === 'textarea'
      ? `<textarea data-scope="${scope}" data-bind="${bind}" class="${inputCls}" placeholder="${esc(placeholder)}" ${attrs}>${esc(value)}</textarea>`
      : `<input type="${type}" data-scope="${scope}" data-bind="${bind}" class="${inputCls}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs}>`
  return `<label class="field ${cls}"><span>${esc(label)}${hintHtml}</span>${input}</label>`
}

function cardHead(title, color, hint = '') {
  return `<div class="card-head">${color ? `<span class="dot" style="background:var(${color})"></span>` : ''}<h2>${esc(title)}</h2>${
    hint ? `<span class="hint">${esc(hint)}</span>` : ''
  }</div>`
}

/* ---------- Accordion sections (view state only, never saved in the file) ---------- */

const FOLD_KEY = 'ep-folded'
const SECTIONS = ['slide', 'narration', 'music', 'notes']
let folded = new Set()
try {
  folded = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'))
} catch {
  folded = new Set()
}

function saveFolded() {
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...folded]))
  } catch {
    /* storage unavailable: folds simply last for this session */
  }
}

function pruneFolded() {
  const p = store.getProject()
  if (!p) return
  const ids = new Set(p.cues.map((c) => c.id))
  const before = folded.size
  for (const key of [...folded]) if (!ids.has(key.split(':')[0])) folded.delete(key)
  if (folded.size !== before) saveFolded()
}

const foldKey = (cueId, section) => `${cueId}:${section}`

function words(text, n = 9) {
  const w = text.trim().split(/\s+/).filter(Boolean)
  return w.length ? w.slice(0, n).join(' ') + (w.length > n ? '…' : '') : ''
}

function peek(cue, section) {
  let parts = []
  if (section === 'slide') {
    parts = [cue.slide.caption.trim() || (cue.slide.mediaId ? store.mediaInfo(cue.slide.mediaId)?.name || 'Image' : '')]
  } else if (section === 'narration') {
    const who = cue.narration.speaker.trim()
    const said = words(cue.narration.text)
    parts = [said ? (who ? `${who}: ${said}` : said) : who]
  } else if (section === 'music') {
    const m = cue.music
    const media = [m.audioId && 'audio', m.scoreIds.length && `${m.scoreIds.length} score page${m.scoreIds.length === 1 ? '' : 's'}`].filter(Boolean)
    parts = [[m.piece.trim(), m.composer.trim()].filter(Boolean).join(' – ') || words(m.instruction, 7), media.join(', ')]
  } else {
    parts = [words(cue.techNotes) || (cue.credits.trim() ? `Credits: ${words(cue.credits, 5)}` : '')]
  }
  const text = parts.filter(Boolean).join(' · ')
  return text ? esc(text) : '<span class="acc-empty">Empty</span>'
}

function accSection(cue, section, { title, color, hint, body }) {
  const open = !folded.has(foldKey(cue.id, section))
  return `<details class="card acc" data-acc="${section}" data-cue="${esc(cue.id)}"${open ? ' open' : ''}>
    <summary class="card-head">
      ${color ? `<span class="dot" style="background:var(${color})"></span>` : ''}
      <span class="acc-title">${esc(title)}</span>
      <span class="hint">${esc(hint)}</span>
      <span class="acc-peek">${peek(cue, section)}</span>
      <svg class="acc-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
    </summary>
    <div class="acc-body">${body}</div>
  </details>`
}

const foldButtonLabel = (anyOpen) => (anyOpen ? `${icons.up}Collapse sections` : `${icons.down}Expand sections`)

function syncFoldButton() {
  const btn = editor().querySelector('[data-action="acc-all"]')
  if (btn) btn.innerHTML = foldButtonLabel(Boolean(editor().querySelector('details.acc[open]')))
}

function onToggle(e) {
  const d = e.target
  if (!(d instanceof HTMLDetailsElement) || !d.classList.contains('acc')) return
  const key = foldKey(d.dataset.cue, d.dataset.acc)
  if (d.open) folded.delete(key)
  else {
    folded.add(key)
    for (const a of d.querySelectorAll('audio')) a.pause()
  }
  saveFolded()
  // The preview shown on a folded header must reflect what was just typed.
  const cue = store.getProject()?.cues.find((c) => c.id === d.dataset.cue)
  const preview = d.querySelector('.acc-peek')
  if (cue && preview) preview.innerHTML = peek(cue, d.dataset.acc)
  syncFoldButton()
}

function toggleAllSections() {
  const all = [...editor().querySelectorAll('details.acc')]
  const open = !all.some((d) => d.open)
  for (const d of all) d.open = open
}

function missingBlock(what, pickAction, removeAction) {
  return `<div class="missing"><span>The ${what} file is missing from this project (it was not included in the opened file).</span>
    <button type="button" class="btn btn-sm" data-action="${pickAction}">${icons.upload}Replace</button>
    <button type="button" class="btn btn-sm" data-action="${removeAction}">${icons.close}Remove</button></div>`
}

function slideHtml(cue) {
  const id = cue.slide.mediaId
  if (id && store.getMedia(id)) {
    const info = store.mediaInfo(id)
    return `<div class="slide-preview" data-drop="slide">
      <img src="${store.mediaUrl(id)}" alt="Slide for cue ${esc(cue.number)}">
      <div class="media-bar">
        <span class="media-name">${esc(info?.name || 'Image')}</span>
        <button type="button" class="btn btn-sm" data-action="slide-pick">${icons.upload}Replace</button>
        <button type="button" class="btn btn-sm btn-danger" data-action="slide-remove">${icons.close}Remove</button>
      </div></div>`
  }
  if (id) return missingBlock('slide image', 'slide-pick', 'slide-remove')
  return `<div class="media-slot" data-drop="slide">
    ${icons.image}
    <p>Drop an image here or</p>
    <button type="button" class="btn btn-sm" data-action="slide-pick">${icons.upload}Choose image</button>
  </div>`
}

function audioHtml(cue) {
  const id = cue.music.audioId
  if (id && store.getMedia(id)) {
    const info = store.mediaInfo(id)
    const size = store.getMedia(id).blob.size
    return `<div class="audio-box" data-drop="audio">
      <audio controls preload="metadata" src="${store.mediaUrl(id)}"></audio>
      <div class="media-bar">
        <span class="media-name">${esc(info?.name || 'Audio')} · ${formatBytes(size)}</span>
        <button type="button" class="btn btn-sm" data-action="audio-pick">${icons.upload}Replace</button>
        <button type="button" class="btn btn-sm btn-danger" data-action="audio-remove">${icons.close}Remove</button>
      </div></div>`
  }
  if (id) return missingBlock('audio', 'audio-pick', 'audio-remove')
  return `<div class="media-slot" data-drop="audio" style="min-height:96px">
    <p>Playback or reference recording (mp3, m4a, wav)</p>
    <button type="button" class="btn btn-sm" data-action="audio-pick">${icons.upload}Add audio</button>
  </div>`
}

function scoresHtml(cue) {
  const ids = cue.music.scoreIds
  const pages = ids
    .map((id, i) => {
      const img = store.getMedia(id)
        ? `<img src="${store.mediaUrl(id)}" alt="Score page ${i + 1}" loading="lazy">`
        : '<div class="score-missing">Missing file</div>'
      return `<div class="score-page">${img}
        <div class="score-tools">
          <button type="button" data-action="score-left" data-index="${i}" aria-label="Move page earlier" ${i === 0 ? 'disabled' : ''}>${icons.left}</button>
          <span>${i + 1}</span>
          <button type="button" data-action="score-right" data-index="${i}" aria-label="Move page later" ${i === ids.length - 1 ? 'disabled' : ''}>${icons.right}</button>
          <button type="button" data-action="score-remove" data-index="${i}" aria-label="Remove page ${i + 1}">${icons.trash}</button>
        </div></div>`
    })
    .join('')
  return `<div class="score-grid" data-drop="score">${pages}
    <button type="button" class="score-add" data-action="score-pick">${icons.plus}Add score pages<small>Images or PDF</small></button>
  </div>`
}

function cueHtml(cue, index, total) {
  const label = cueLabel(cue)
  return `<div class="editor-inner">
    <div class="editor-head">
      <div>
        <div class="eyebrow">Cue ${index + 1} of ${total}</div>
        <h1 id="cue-heading">${esc(label || 'Untitled cue')}</h1>
      </div>
      <div class="head-actions">
        <button type="button" class="btn btn-sm" data-action="cue-up" aria-label="Move cue earlier" title="Move earlier" ${index === 0 ? 'disabled' : ''}>${icons.up}</button>
        <button type="button" class="btn btn-sm" data-action="cue-down" aria-label="Move cue later" title="Move later" ${index === total - 1 ? 'disabled' : ''}>${icons.down}</button>
        <button type="button" class="btn btn-sm" data-action="acc-all">${foldButtonLabel(SECTIONS.some((s) => !folded.has(foldKey(cue.id, s))))}</button>
        <button type="button" class="btn btn-sm" data-action="cue-dup">${icons.copy}Duplicate</button>
        <button type="button" class="btn btn-sm btn-danger" data-action="cue-del">${icons.trash}Delete</button>
      </div>
    </div>

    <section class="card">
      <div class="grid grid-cue-head">
        ${field({ label: 'Cue no.', bind: 'number', value: cue.number, placeholder: '1' })}
        ${field({ label: 'Title', bind: 'title', value: cue.title, placeholder: 'e.g. Prologue – The river at dawn', cls: 'field-title', inputCls: 'title-input' })}
        ${field({
          label: 'Duration',
          bind: 'durationSec',
          value: formatDuration(cue.durationSec),
          placeholder: 'm:ss',
          attrs: 'data-kind="duration" inputmode="decimal" autocomplete="off"',
        })}
      </div>
    </section>

    ${accSection(cue, 'slide', {
      title: 'Slide',
      color: '--chip-slide',
      hint: 'Shown on the screen',
      body: `${slideHtml(cue)}
        <div class="grid" style="margin-top:14px">
          ${field({ label: 'Caption', hint: '(optional)', bind: 'slide.caption', value: cue.slide.caption, placeholder: 'What the slide shows, or text on it' })}
        </div>`,
    })}

    ${accSection(cue, 'narration', {
      title: 'Narration',
      color: '--chip-narration',
      hint: 'Spoken text',
      body: `<div class="grid">
          ${field({ label: 'Speaker', bind: 'narration.speaker', value: cue.narration.speaker, placeholder: 'e.g. Narrator, Cellist' })}
          ${field({
            label: 'Text',
            hint: '([Chapter heading] and (directions) are styled in print)',
            bind: 'narration.text',
            value: cue.narration.text,
            type: 'textarea',
            inputCls: 'narration',
            placeholder: 'Write the narration exactly as it should be spoken…',
          })}
        </div>`,
    })}

    ${accSection(cue, 'music', {
      title: 'Music',
      color: '--chip-music',
      hint: 'Played live or from audio',
      body: `<div class="grid grid-2">
          ${field({ label: 'Piece / movement', bind: 'music.piece', value: cue.music.piece, placeholder: 'e.g. String Quartet No. 12, II. Lento' })}
          ${field({ label: 'Composer', bind: 'music.composer', value: cue.music.composer, placeholder: 'e.g. Antonín Dvořák' })}
          ${field({
            label: 'Instruction / trigger',
            hint: '(a quoted “phrase” places this in the narrator script)',
            bind: 'music.instruction',
            value: cue.music.instruction,
            type: 'textarea',
            cls: 'field-wide',
            placeholder: 'e.g. Start after “…the river wakes.” Attacca into cue 5. Bars 1–48 only.',
          })}
        </div>
        <div class="sub-label">Audio</div>
        ${audioHtml(cue)}
        <div class="sub-label">Score excerpts <span class="hint" style="font-weight:400;color:var(--ink-3)">${cue.music.scoreIds.length ? `${cue.music.scoreIds.length} page(s)` : ''}</span></div>
        ${scoresHtml(cue)}`,
    })}

    ${accSection(cue, 'notes', {
      title: 'Stage & tech notes',
      color: null,
      hint: 'Light, sound, stage, credits',
      body: `<div class="grid">
          ${field({
            label: 'Notes',
            hint: '(light, sound, stage, entrances)',
            bind: 'techNotes',
            value: cue.techNotes,
            type: 'textarea',
            placeholder: 'e.g. House lights to 30%. Narrator moves to lectern. Fade slide on last chord.',
          })}
          ${field({ label: 'Credits / rights', hint: '(images, recordings, texts)', bind: 'credits', value: cue.credits, placeholder: 'e.g. Photo: © Jane Doe, CC BY 4.0' })}
        </div>`,
    })}
  </div>`
}

function statsHtml(p) {
  const slides = p.cues.filter((c) => c.slide.mediaId).length
  const narr = p.cues.filter((c) => c.narration.text.trim()).length
  const music = p.cues.filter((c) => c.music.piece.trim() || c.music.audioId || c.music.scoreIds.length).length
  const bytes = store.referencedMediaBytes()
  const warn =
    bytes > STORAGE_WARN_BYTES
      ? `<p class="storage-warning">This project's media is ${formatBytes(bytes)}. Browser storage may run out, so save an .ensemble file regularly.</p>`
      : ''
  return `<div class="stats">
      <div class="stat"><b>${p.cues.length}</b><span>Cues</span></div>
      <div class="stat"><b>${slides}</b><span>Slides</span></div>
      <div class="stat"><b>${narr}</b><span>Narration passages</span></div>
      <div class="stat"><b>${music}</b><span>Music cues</span></div>
      <div class="stat"><b>${formatBytes(bytes)}</b><span>Media size</span></div>
    </div>${warn}`
}

function metaHtml(p) {
  const m = p.meta
  const performers = m.performers
    .map(
      (perf, i) => `<div class="performer-row">
        ${field({ label: i === 0 ? 'Name' : '', scope: 'meta', bind: `performers.${i}.name`, value: perf.name, placeholder: 'Name', attrs: `aria-label="Performer ${i + 1} name"` })}
        ${field({ label: i === 0 ? 'Role / instrument' : '', scope: 'meta', bind: `performers.${i}.role`, value: perf.role, placeholder: 'e.g. Violin I', attrs: `aria-label="Performer ${i + 1} role"` })}
        <button type="button" class="icon-btn" data-action="perf-del" data-index="${i}" aria-label="Remove performer ${i + 1}">${icons.trash}</button>
      </div>`,
    )
    .join('')

  return `<div class="editor-inner">
    <div class="editor-head">
      <div>
        <div class="eyebrow">Production</div>
        <h1 id="meta-heading">${esc(m.title.trim() || 'Untitled performance')}</h1>
      </div>
    </div>

    <section class="card">
      ${cardHead('Details', null)}
      <div class="grid grid-2">
        ${field({ label: 'Title', scope: 'meta', bind: 'title', value: m.title, placeholder: 'e.g. Rivers – A Chamber Evening', cls: 'field-wide', inputCls: 'title-input' })}
        ${field({ label: 'Date', scope: 'meta', bind: 'date', value: m.date, type: 'date' })}
        ${field({ label: 'Venue', scope: 'meta', bind: 'venue', value: m.venue, placeholder: 'e.g. Kammermusiksaal, Berlin' })}
        ${field({
          label: 'General notes',
          hint: '(printed on the first page)',
          scope: 'meta',
          bind: 'notes',
          value: m.notes,
          type: 'textarea',
          cls: 'field-wide',
          placeholder: 'Running order remarks, call times, contacts…',
        })}
      </div>
    </section>

    <section class="card">
      ${cardHead('Performers', null, m.performers.length ? `${m.performers.length}` : '')}
      ${performers || '<p style="margin:0 0 12px;color:var(--ink-3)">Add the musicians, narrator and crew who appear in the script.</p>'}
      <button type="button" class="btn btn-sm" data-action="perf-add">${icons.plus}Add performer</button>
    </section>

    <section class="card">
      ${cardHead('Overview', null)}
      ${statsHtml(p)}
    </section>
  </div>`
}

export function renderEditor() {
  const p = store.getProject()
  if (!p) return
  if (selected !== 'meta' && !currentCue(p)) selected = 'meta'

  const root = editor()
  const sameItem = renderedItem === selected
  const scrollTop = root.scrollTop
  const active = document.activeElement
  const activeBind = root.contains(active) ? active.dataset.bind : null
  let caret = null
  if (activeBind && 'selectionStart' in active) {
    try {
      caret = [active.selectionStart, active.selectionEnd]
    } catch {
      caret = null
    }
  }

  if (selected === 'meta') {
    root.innerHTML = metaHtml(p)
  } else {
    const i = p.cues.findIndex((c) => c.id === selected)
    root.innerHTML = cueHtml(p.cues[i], i, p.cues.length)
  }
  renderedItem = selected

  if (sameItem) {
    root.scrollTop = scrollTop
    if (activeBind) {
      const el = root.querySelector(`[data-bind="${CSS.escape(activeBind)}"]`)
      if (el) {
        el.focus({ preventScroll: true })
        if (caret) {
          try {
            el.setSelectionRange(caret[0], caret[1])
          } catch {
            /* not a text input */
          }
        }
      }
    }
  } else {
    root.scrollTop = 0
  }
}

/** Refresh bits of the open form that depend on fields being typed into, without re-rendering it. */
function refreshHeadings() {
  const p = store.getProject()
  const cueHeading = $('#cue-heading')
  if (cueHeading) {
    const cue = currentCue(p)
    if (cue) cueHeading.textContent = cueLabel(cue) || 'Untitled cue'
  }
  const metaHeading = $('#meta-heading')
  if (metaHeading) metaHeading.textContent = p.meta.title.trim() || 'Untitled performance'
}

/* ---------- Events ---------- */

function onFieldInput(e) {
  const el = e.target.closest('[data-bind]')
  if (!el || el.dataset.kind === 'duration') return
  const { scope, bind } = el.dataset
  const cueId = selected
  const value = el.value
  store.update(
    (p) => {
      const target = scope === 'meta' ? p.meta : p.cues.find((c) => c.id === cueId)
      if (target) setPath(target, bind, value)
    },
    { key: `${scope}:${cueId}:${bind}`, source: 'form' },
  )
}

function onFieldChange(e) {
  const el = e.target.closest('[data-kind="duration"]')
  if (!el) return
  const cue = currentCue()
  if (!cue) return
  const sec = parseDuration(el.value)
  if (sec === undefined) {
    toast('Enter a duration like 3:45, or minutes like 4 or 2.5', { error: true })
    el.value = formatDuration(cue.durationSec)
    return
  }
  el.value = formatDuration(sec)
  if (sec === cue.durationSec) return
  const cueId = cue.id
  store.update(
    (p) => {
      const c = p.cues.find((x) => x.id === cueId)
      if (c) c.durationSec = sec
    },
    { source: 'form' },
  )
}

async function onEditorClick(e) {
  const btn = e.target.closest('[data-action]')
  if (!btn) return
  const action = btn.dataset.action
  const index = Number(btn.dataset.index)
  const cueId = selected

  switch (action) {
    case 'cue-up':
      return moveCue(cueId, -1)
    case 'cue-down':
      return moveCue(cueId, 1)
    case 'acc-all':
      return toggleAllSections()
    case 'cue-dup':
      return duplicateCue()
    case 'cue-del':
      return deleteCue()
    case 'slide-pick': {
      const [file] = await pickFiles({ accept: IMAGE_ACCEPT })
      if (file) await attachSlide(file, cueId)
      return
    }
    case 'slide-remove':
      return updateCue((c) => (c.slide.mediaId = null))
    case 'audio-pick': {
      const [file] = await pickFiles({ accept: AUDIO_ACCEPT })
      if (file) attachAudio(file, cueId)
      return
    }
    case 'audio-remove':
      return updateCue((c) => (c.music.audioId = null))
    case 'score-pick': {
      const files = await pickFiles({ accept: SCORE_ACCEPT, multiple: true })
      if (files.length) await attachScores(files, cueId)
      return
    }
    case 'score-remove':
      return updateCue((c) => c.music.scoreIds.splice(index, 1))
    case 'score-left':
    case 'score-right':
      return updateCue((c) => {
        const ids = c.music.scoreIds
        const j = action === 'score-left' ? index - 1 : index + 1
        if (j < 0 || j >= ids.length) return
        ;[ids[index], ids[j]] = [ids[j], ids[index]]
      })
    case 'perf-add':
      store.update((p) => p.meta.performers.push({ name: '', role: '' }))
      editor().querySelector(`[data-bind="performers.${store.getProject().meta.performers.length - 1}.name"]`)?.focus()
      return
    case 'perf-del':
      return store.update((p) => p.meta.performers.splice(index, 1))
  }
}

function hasFiles(e) {
  return [...(e.dataTransfer?.types || [])].includes('Files')
}

function bindDropZones() {
  const root = editor()
  root.addEventListener('dragover', (e) => {
    const zone = e.target.closest('[data-drop]')
    if (!zone || !hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    zone.classList.add('drag-over')
  })
  root.addEventListener('dragleave', (e) => {
    const zone = e.target.closest('[data-drop]')
    if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('drag-over')
  })
  root.addEventListener('drop', async (e) => {
    const zone = e.target.closest('[data-drop]')
    if (!zone || !hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    zone.classList.remove('drag-over')
    const files = [...e.dataTransfer.files]
    const cueId = selected
    if (zone.dataset.drop === 'slide') await attachSlide(files[0], cueId)
    else if (zone.dataset.drop === 'audio') attachAudio(files[0], cueId)
    else if (zone.dataset.drop === 'score') await attachScores(files, cueId)
  })
}

function bindList() {
  const ul = list()

  ul.addEventListener('click', (e) => {
    const li = e.target.closest('.cue-item')
    if (!li) return
    const move = e.target.closest('[data-move]')
    if (move) {
      e.stopPropagation()
      moveCue(li.dataset.id, Number(move.dataset.move))
      return
    }
    select(li.dataset.id)
  })

  ul.addEventListener('keydown', (e) => {
    const li = e.target.closest('.cue-item')
    if (!li || e.target !== li) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      select(li.dataset.id)
    } else if ((e.altKey || e.metaKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      const id = li.dataset.id
      moveCue(id, e.key === 'ArrowUp' ? -1 : 1)
      list().querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus()
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const sib = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling
      sib?.focus()
    }
  })

  const clearMarks = () => {
    for (const el of ul.querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after')
  }

  ul.addEventListener('dragstart', (e) => {
    const li = e.target.closest('.cue-item')
    if (!li) return
    dragId = li.dataset.id
    li.classList.add('dragging')
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', dragId)
  })
  ul.addEventListener('dragover', (e) => {
    if (!dragId) return
    const li = e.target.closest('.cue-item')
    if (!li) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    const rect = li.getBoundingClientRect()
    const before = e.clientY < rect.top + rect.height / 2
    clearMarks()
    li.classList.add(before ? 'drop-before' : 'drop-after')
  })
  ul.addEventListener('drop', (e) => {
    if (!dragId) return
    e.preventDefault()
    const li = e.target.closest('.cue-item')
    const id = dragId
    clearMarks()
    if (li) {
      const rect = li.getBoundingClientRect()
      moveCueTo(id, li.dataset.id, e.clientY < rect.top + rect.height / 2)
    }
  })
  ul.addEventListener('dragend', () => {
    dragId = null
    clearMarks()
    ul.querySelector('.dragging')?.classList.remove('dragging')
  })
}

function onStoreChange(event) {
  if (event.type === 'media-added' || event.type === 'dirty') return
  if (event.type === 'load') {
    selected = 'meta'
    renderedItem = null
    pruneFolded()
    document.body.classList.remove('show-editor')
  }
  renderList()
  if (event.source === 'form') refreshHeadings()
  else renderEditor()
}

export function initEditor() {
  store.subscribe(onStoreChange)
  bindList()
  bindDropZones()

  const root = editor()
  root.addEventListener('input', onFieldInput)
  root.addEventListener('change', onFieldChange)
  root.addEventListener('click', onEditorClick)
  // `toggle` does not bubble, so listen in the capture phase.
  root.addEventListener('toggle', onToggle, true)

  $('#nav-meta').addEventListener('click', () => select('meta'))
  $('#btn-add-cue').addEventListener('click', addCue)
  $('#btn-back').addEventListener('click', showList)
  $('#btn-renumber').addEventListener('click', () => {
    const p = store.getProject()
    if (!p.cues.length || isAutoNumbered(p.cues)) return toast('Cues are already numbered 1 to ' + p.cues.length)
    store.update((proj) => renumber(proj.cues))
    toast('Cues renumbered')
  })
}

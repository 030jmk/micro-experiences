import * as store from './store.js'
import { $, esc, formatDate, formatDuration } from './ui.js'
import { cueLabel } from './editor.js'
import { parseBlocks, parseInstruction, placeCallouts } from './narration.js'

export const LAYOUTS = {
  full: 'Full script',
  narrator: 'Narrator script',
  tech: 'Technician cue sheet',
  musician: 'Musician run sheet',
}

export const SIZES = { normal: 1, large: 1.2, xlarge: 1.4 }
export const PAPERS = { a4: 'A4', letter: 'Letter' }

export const DEFAULT_OPTIONS = {
  layout: 'full',
  paper: 'a4',
  size: 'normal',
  cover: true,
  thumbs: true,
  captions: true,
  narration: true,
  music: true,
  scores: true,
  notes: true,
  credits: true,
}

const OPTIONS_KEY = 'ep-print'

export function loadOptions() {
  try {
    return { ...DEFAULT_OPTIONS, ...JSON.parse(localStorage.getItem(OPTIONS_KEY) || '{}') }
  } catch {
    return { ...DEFAULT_OPTIONS }
  }
}

export function saveOptions(opts) {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(opts))
  } catch {
    /* settings just will not be remembered */
  }
}

/* ---------- Small builders ---------- */

const has = (s) => Boolean(s && s.trim())

/** Narration without [chapter headings] and (directions), which are not spoken. */
const spoken = (text) => text.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ')

function excerpt(text, words = 24) {
  const w = text.trim().split(/\s+/).filter(Boolean)
  return w.slice(0, words).join(' ') + (w.length > words ? ' …' : '')
}

function num(cue) {
  return esc(cue.number.trim() || '–')
}

function img(id, alt, cls = '') {
  const url = store.mediaUrl(id)
  if (!url) return `<div class="pr-missing">[missing image: ${esc(store.mediaInfo(id)?.name || id)}]</div>`
  return `<img class="${cls}" src="${url}" alt="${esc(alt)}">`
}

function mediaName(id) {
  return esc(store.mediaInfo(id)?.name || 'audio file') + (store.getMedia(id) ? '' : ' (missing)')
}

function hasMusic(c) {
  return has(c.music.piece) || has(c.music.composer) || has(c.music.instruction) || c.music.audioId || c.music.scoreIds.length > 0
}

function hasSlide(c) {
  return Boolean(c.slide.mediaId) || has(c.slide.caption)
}

function cueHead(cue) {
  const dur = cue.durationSec !== null ? `<span class="pr-dur">${formatDuration(cue.durationSec)}</span>` : ''
  return `<header class="pr-cue-head"><span class="pr-num">Cue ${num(cue)}</span><h2>${esc(cueLabel(cue))}</h2>${dur}</header>`
}

function cover(p, kind, o, { notes = false } = {}) {
  const m = p.meta
  const sub = [formatDate(m.date), m.venue.trim()].filter(Boolean).map(esc).join(' · ')
  const performers = m.performers
    .filter((x) => has(x.name) || has(x.role))
    .map((x) => `${esc(x.name.trim())}${has(x.role) ? ` <span style="color:#666">(${esc(x.role.trim())})</span>` : ''}`)
    .join(' · ')
  const extras = o.cover
    ? `${sub ? `<div class="pr-sub">${sub}</div>` : ''}
       ${performers ? `<div class="pr-performers">${performers}</div>` : ''}
       ${notes && has(m.notes) ? `<div class="pr-notes">${esc(m.notes.trim())}</div>` : ''}`
    : ''
  return `<header class="pr-cover${o.cover ? '' : ' pr-cover-slim'}">
    <div class="pr-kind">${esc(LAYOUTS[kind])}</div>
    <h1>${esc(m.title.trim() || 'Untitled performance')}</h1>
    ${extras}
  </header>`
}

function musicBlock(c, o) {
  const parts = []
  if (has(c.music.piece) || has(c.music.composer)) {
    parts.push(
      `<div><span class="pr-piece">${esc(c.music.piece.trim())}</span>${
        has(c.music.composer) ? `${has(c.music.piece) ? ' — ' : ''}<span class="pr-composer">${esc(c.music.composer.trim())}</span>` : ''
      }</div>`,
    )
  }
  if (has(c.music.instruction)) parts.push(`<div class="pr-instruction">${esc(c.music.instruction.trim())}</div>`)
  if (c.music.audioId) parts.push(`<div class="pr-meta-line">Playback: ${mediaName(c.music.audioId)}</div>`)
  let html = parts.join('')
  if (o.scores && c.music.scoreIds.length) html += scorePages(c)
  return html
}

function scorePages(c) {
  return c.music.scoreIds.map((id, i) => img(id, `Score page ${i + 1}`, 'pr-score')).join('')
}

/* ---------- Narration with inline directions, chapters and music callouts ---------- */

function inline(text) {
  // Escape first; round brackets are untouched by escaping, so they can then be styled safely.
  return esc(text).replace(/\(([^()]*)\)/g, '<span class="pr-dir">($1)</span>')
}

function calloutHtml(label, text) {
  return `<div class="pr-callout"><span class="pr-tag">Music</span><span>${label}${label && text ? ' — ' : ''}${esc(text)}</span></div>`
}

/**
 * Builds the narration of one cue.
 * Returns { chapters, body }: chapter headings that open the cue (printed before its header)
 * and the rest of the content, with music callouts placed at the phrase they are triggered by.
 */
function narrationParts(c, o, state = {}) {
  const blocks = o.narration && has(c.narration.text) ? parseBlocks(c.narration.text) : []
  const chapters = []
  while (blocks[0]?.type === 'heading') chapters.push(blocks.shift().text)

  const showMusic = o.music && (has(c.music.instruction) || has(c.music.piece) || has(c.music.composer))
  const { top, anchored } = showMusic ? parseInstruction(c.music.instruction) : { top: '', anchored: [] }
  const { seq, unplaced } = placeCallouts(blocks, anchored)

  const label = [has(c.music.piece) && `<strong>${esc(c.music.piece.trim())}</strong>`, has(c.music.composer) && esc(c.music.composer.trim())]
    .filter(Boolean)
    .join(' · ')
  const topText = [top, ...unplaced.map((u) => u.text)].filter(Boolean).join(' ')

  const html = []
  let firstCallout = true
  const callout = (text) => {
    html.push(calloutHtml(firstCallout ? label : '', text))
    firstCallout = false
  }
  if (showMusic && (topText || label)) callout(topText)

  if (seq.length && has(c.narration.speaker) && c.narration.speaker.trim() !== state.speaker) {
    html.push(`<div class="pr-speaker">${esc(c.narration.speaker.trim())}</div>`)
  }
  if (seq.some((b) => b.type !== 'callout')) state.speaker = c.narration.speaker.trim()

  for (const b of seq) {
    if (b.type === 'callout') callout(b.text)
    else if (b.type === 'heading') html.push(`<h3 class="pr-chapter">${esc(b.text)}</h3>`)
    else if (b.type === 'direction') html.push(`<p class="pr-dir-block">${esc(b.text)}</p>`)
    else html.push(`<p class="pr-p${b.cont ? ' pr-cont' : ''}">${inline(b.text)}</p>`)
  }
  return { chapters: chapters.map((t) => `<h3 class="pr-chapter">${esc(t)}</h3>`).join(''), body: html.join('') }
}

/* ---------- Layouts ---------- */

function fullScript(p, o) {
  const state = {}
  let slideSeen = false
  const cues = p.cues
    .map((c) => {
      const ownSlide = hasSlide(c)
      const frame = o.thumbs && c.slide.mediaId ? `<div class="pr-frame">${img(c.slide.mediaId, `Slide for cue ${c.number}`)}</div>` : ''
      const caption = o.captions && has(c.slide.caption) ? `<div class="pr-caption">${esc(c.slide.caption.trim())}</div>` : ''
      const credits = o.credits && has(c.credits) ? `<div class="pr-credit">${esc(c.credits.trim())}</div>` : ''
      const left = frame || caption || credits ? `${frame}${caption}${credits}` : slideSeen && o.thumbs ? '<div class="pr-same">Slide unchanged</div>' : ''
      if (ownSlide) slideSeen = true

      const { chapters, body } = narrationParts(c, o, state)
      const extras = []
      if (o.music && c.music.audioId) extras.push(`<div class="pr-meta-line">Playback: ${mediaName(c.music.audioId)}</div>`)
      if (o.notes && has(c.techNotes)) {
        extras.push(`<div class="pr-notebox"><div class="pr-label">Stage &amp; tech</div>${esc(c.techNotes.trim())}</div>`)
      }
      const scores = o.music && o.scores && c.music.scoreIds.length ? `<div class="pr-scores">${scorePages(c)}</div>` : ''

      const main = `${body}${extras.join('')}`
      if (!main && !left && !scores) return `${chapters}<article class="pr-cue pr-sb">${cueHead(c)}<div class="pr-meta-line">(nothing to show for this cue)</div></article>`
      const words = c.narration.text.trim().split(/\s+/).length
      return `${chapters}<article class="pr-cue pr-sb${words < 110 ? ' pr-keep' : ''}">${cueHead(c)}
        <div class="pr-grid${left ? '' : ' pr-grid-one'}">
          ${left ? `<aside class="pr-side">${left}</aside>` : ''}
          <div class="pr-main">${main}</div>
        </div>${scores}</article>`
    })
    .join('')
  return `<div class="pr-doc pr-storyboard">${cover(p, 'full', o, { notes: true })}${cues || '<p class="pr-empty">This script has no cues yet.</p>'}</div>`
}

function narratorScript(p, o) {
  const state = {}
  const blocks = p.cues
    .map((c) => {
      const { chapters, body } = narrationParts(c, { ...o, narration: true }, state)
      const tag = hasSlide(c) && !/slide/i.test(c.title) ? '<span class="pr-slidetag">Slide</span>' : ''
      const head = `<header class="pr-nh"><span class="pr-num">Cue ${num(c)}</span><span class="pr-nt">${esc(cueLabel(c))}</span>${tag}</header>`
      return `${chapters}<section class="pr-narr${has(body) ? '' : ' pr-narr-empty'}">${head}${body}</section>`
    })
    .join('')
  const any = p.cues.some((c) => has(c.narration.text))
  return `<div class="pr-doc pr-narrator">${cover(p, 'narrator', o)}${any ? blocks : '<p class="pr-empty">No narration has been written yet.</p>'}</div>`
}

function techSheet(p, o) {
  const showSlide = o.thumbs || o.captions
  const showAudio = o.music
  const showTrigger = o.music || o.narration
  const rows = p.cues
    .map((c) => {
      const slide = o.thumbs && c.slide.mediaId ? img(c.slide.mediaId, `Slide ${c.number}`) : ''
      const caption = o.captions && has(c.slide.caption) ? `<small>${esc(excerpt(c.slide.caption, 12))}</small>` : ''
      const audio = showAudio ? (c.music.audioId ? mediaName(c.music.audioId) : '<small>—</small>') : ''
      const trigger = []
      if (o.music && has(c.music.instruction)) trigger.push(`<div class="pre">${esc(c.music.instruction.trim())}</div>`)
      if (o.music && has(c.music.piece)) trigger.push(`<small>Music: ${esc(c.music.piece.trim())}</small>`)
      if (o.narration && has(c.narration.text)) {
        trigger.push(`<div><small>Narration${has(c.narration.speaker) ? ` (${esc(c.narration.speaker.trim())})` : ''}: “${esc(excerpt(spoken(c.narration.text), 10))}”</small></div>`)
      }
      const dur = c.durationSec !== null ? `<br><small>${formatDuration(c.durationSec)}</small>` : ''
      return `<tr>
        <td class="c-num">${num(c)}${dur}</td>
        ${showSlide ? `<td class="c-slide">${slide}${caption}</td>` : ''}
        <td>${has(c.title) ? `<strong>${esc(c.title.trim())}</strong>${showAudio ? '<br>' : ''}` : ''}${audio}</td>
        ${showTrigger ? `<td>${trigger.join('')}</td>` : ''}
        ${o.notes ? `<td class="pre">${esc(c.techNotes.trim())}</td>` : ''}
      </tr>`
    })
    .join('')
  const cols = 2 + (showSlide ? 1 : 0) + (showTrigger ? 1 : 0) + (o.notes ? 1 : 0)
  return `<div class="pr-doc">${cover(p, 'tech', o)}
    <table class="pr-table">
      <thead><tr><th>Cue</th>${showSlide ? '<th>Slide</th>' : ''}<th>Cue${showAudio ? ' / audio' : ''}</th>${showTrigger ? '<th>Trigger</th>' : ''}${o.notes ? '<th>Stage &amp; tech notes</th>' : ''}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${cols}">No cues yet.</td></tr>`}</tbody>
    </table></div>`
}

function musicianSheet(p, o) {
  const blocks = p.cues
    .map((c) => {
      if (hasMusic(c)) {
        const notes = o.notes && has(c.techNotes) ? `<div class="pr-tech" style="margin-top:6pt">${esc(c.techNotes.trim())}</div>` : ''
        return `<article class="pr-cue">${cueHead(c)}<div class="pr-section" style="break-inside:auto">${musicBlock(c, o)}${notes}</div></article>`
      }
      if (o.narration && has(c.narration.text)) {
        const who = has(c.narration.speaker) ? ` (${esc(c.narration.speaker.trim())})` : ''
        return `<div class="pr-narr-line">Cue ${num(c)} · Narration${who}: “${esc(excerpt(spoken(c.narration.text)))}”</div>`
      }
      if (hasSlide(c)) {
        return `<div class="pr-narr-line">Cue ${num(c)} · Slide change${has(c.slide.caption) ? `: ${esc(excerpt(c.slide.caption, 12))}` : ''}</div>`
      }
      return ''
    })
    .join('')
  const any = p.cues.some(hasMusic)
  return `<div class="pr-doc pr-musician">${cover(p, 'musician', o, { notes: true })}${any ? blocks : '<p class="pr-empty">No music cues yet.</p>'}</div>`
}

const BUILDERS = { full: fullScript, narrator: narratorScript, tech: techSheet, musician: musicianSheet }

/* ---------- Printing ---------- */

function cssString(s) {
  return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`
}

export function renderPrint(kind, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options }
  const p = store.getProject()
  const root = $('#print-root')
  root.innerHTML = BUILDERS[kind](p, o)
  root.style.setProperty('--pr-scale', String(SIZES[o.size] || 1))

  const title = p.meta.title.trim() || 'Untitled performance'
  let style = $('#print-page-style')
  if (!style) {
    style = document.createElement('style')
    style.id = 'print-page-style'
    document.head.append(style)
  }
  const box = 'font: 8pt system-ui, -apple-system, sans-serif; color: #555;'
  style.textContent = `@media print { @page {
    size: ${PAPERS[o.paper] || 'A4'};
    @top-left { content: ${cssString(title)}; ${box} }
    @top-right { content: ${cssString(LAYOUTS[kind])}; ${box} }
    @bottom-center { content: "Page " counter(page) " of " counter(pages); ${box} }
  } }`
  return root
}

const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/

/** Wait for images and for any CJK font faces the printed text needs, so nothing prints as blanks. */
export async function prepareForPrint(root) {
  const text = root.textContent
  const loads = [...root.querySelectorAll('img')].map((el) => el.decode().catch(() => {}))
  const sample = text.match(new RegExp(CJK.source, 'g'))?.slice(0, 200).join('')
  if (sample) {
    for (const family of ['EP CJK Sans', 'EP CJK Serif']) {
      loads.push(document.fonts.load(`16px "${family}"`, sample).catch(() => {}))
    }
  }
  await Promise.all(loads)
  await document.fonts.ready
}

export async function printLayout(kind, options = {}) {
  const root = renderPrint(kind, options)
  await prepareForPrint(root)

  const p = store.getProject()
  const previousTitle = document.title
  // Browsers use the document title as the suggested PDF file name.
  document.title = `${p.meta.title.trim() || 'Performance'} – ${LAYOUTS[kind]}`
  window.addEventListener('afterprint', () => (document.title = previousTitle), { once: true })
  window.print()
}

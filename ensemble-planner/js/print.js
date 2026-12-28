import * as store from './store.js'
import { $, esc, formatDate, formatDuration } from './ui.js'
import { cueLabel } from './editor.js'

export const LAYOUTS = {
  full: 'Full script',
  narrator: 'Narrator script',
  tech: 'Technician cue sheet',
  musician: 'Musician run sheet',
}

/* ---------- Small builders ---------- */

const has = (s) => Boolean(s && s.trim())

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

function cover(p, kind, { notes = false } = {}) {
  const m = p.meta
  const sub = [formatDate(m.date), m.venue.trim()].filter(Boolean).map(esc).join(' · ')
  const performers = m.performers
    .filter((x) => has(x.name) || has(x.role))
    .map((x) => `${esc(x.name.trim())}${has(x.role) ? ` <span style="color:#666">(${esc(x.role.trim())})</span>` : ''}`)
    .join(' · ')
  return `<header class="pr-cover">
    <div class="pr-kind">${esc(LAYOUTS[kind])}</div>
    <h1>${esc(m.title.trim() || 'Untitled performance')}</h1>
    ${sub ? `<div class="pr-sub">${sub}</div>` : ''}
    ${performers ? `<div class="pr-performers">${performers}</div>` : ''}
    ${notes && has(m.notes) ? `<div class="pr-notes">${esc(m.notes.trim())}</div>` : ''}
  </header>`
}

function musicBlock(c, { scores = true } = {}) {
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
  if (scores && c.music.scoreIds.length) {
    html += c.music.scoreIds.map((id, i) => img(id, `Score page ${i + 1}`, 'pr-score')).join('')
  }
  return html
}

/* ---------- Layouts ---------- */

function fullScript(p) {
  const cues = p.cues
    .map((c) => {
      const sections = []
      if (hasSlide(c)) {
        sections.push(`<div class="pr-section"><div class="pr-label">Slide</div><div class="pr-slide">
          ${c.slide.mediaId ? img(c.slide.mediaId, `Slide for cue ${c.number}`) : '<div class="pr-missing">No image</div>'}
          <div class="pr-text">${esc(c.slide.caption.trim())}</div></div></div>`)
      }
      if (has(c.narration.text)) {
        const who = has(c.narration.speaker) ? ` — ${esc(c.narration.speaker.trim())}` : ''
        sections.push(`<div class="pr-section"><div class="pr-label">Narration${who}</div><div class="pr-text">${esc(c.narration.text.trim())}</div></div>`)
      }
      if (hasMusic(c)) {
        sections.push(`<div class="pr-section" style="break-inside:auto"><div class="pr-label">Music</div>${musicBlock(c)}</div>`)
      }
      if (has(c.techNotes)) {
        sections.push(`<div class="pr-section"><div class="pr-label">Stage &amp; tech</div><div class="pr-tech">${esc(c.techNotes.trim())}</div></div>`)
      }
      if (has(c.credits)) {
        sections.push(`<div class="pr-section pr-meta-line" style="color:#666">Credits: ${esc(c.credits.trim())}</div>`)
      }
      return `<article class="pr-cue">${cueHead(c)}${sections.join('') || '<div class="pr-meta-line">(empty cue)</div>'}</article>`
    })
    .join('')
  return `<div class="pr-doc">${cover(p, 'full', { notes: true })}${cues || '<p class="pr-empty">This script has no cues yet.</p>'}</div>`
}

function narratorScript(p) {
  const blocks = p.cues
    .map((c) => {
      const context = []
      // A titled cue already says what is on screen; only add slide context when there is no title.
      if (hasSlide(c) && !has(c.title)) context.push(`Slide${has(c.slide.caption) ? `: ${esc(excerpt(c.slide.caption, 8))}` : ''}`)
      if (has(c.music.piece)) context.push(`Music: ${esc(c.music.piece.trim())}`)
      else if (hasMusic(c)) context.push('Music')
      const title = has(c.title) ? ` · ${esc(c.title.trim())}` : ''
      const marker = `Cue ${num(c)}${title}${context.length ? ` · ${context.join(' · ')}` : ''}`

      if (!has(c.narration.text)) return `<div class="pr-cue-only">${marker}</div>`
      return `<div class="pr-narr">
        <div class="pr-marker">${marker}</div>
        ${has(c.narration.speaker) ? `<div class="pr-speaker">${esc(c.narration.speaker.trim())}</div>` : ''}
        <div class="pr-big">${esc(c.narration.text.trim())}</div>
      </div>`
    })
    .join('')
  const any = p.cues.some((c) => has(c.narration.text))
  return `<div class="pr-doc pr-narrator">${cover(p, 'narrator')}${any ? blocks : '<p class="pr-empty">No narration has been written yet.</p>'}</div>`
}

function techSheet(p) {
  const rows = p.cues
    .map((c) => {
      const slide = c.slide.mediaId ? img(c.slide.mediaId, `Slide ${c.number}`) : ''
      const caption = has(c.slide.caption) ? `<small>${esc(excerpt(c.slide.caption, 12))}</small>` : ''
      const audio = c.music.audioId ? mediaName(c.music.audioId) : '<small>—</small>'
      const trigger = []
      if (has(c.music.instruction)) trigger.push(`<div class="pre">${esc(c.music.instruction.trim())}</div>`)
      if (has(c.music.piece)) trigger.push(`<small>Music: ${esc(c.music.piece.trim())}</small>`)
      if (has(c.narration.text)) {
        trigger.push(`<div><small>Narration${has(c.narration.speaker) ? ` (${esc(c.narration.speaker.trim())})` : ''}: “${esc(excerpt(c.narration.text, 10))}”</small></div>`)
      }
      const dur = c.durationSec !== null ? `<br><small>${formatDuration(c.durationSec)}</small>` : ''
      return `<tr>
        <td class="c-num">${num(c)}${dur}</td>
        <td class="c-slide">${slide}${caption}</td>
        <td>${has(c.title) ? `<strong>${esc(c.title.trim())}</strong><br>` : ''}${audio}</td>
        <td>${trigger.join('')}</td>
        <td class="pre">${esc(c.techNotes.trim())}</td>
      </tr>`
    })
    .join('')
  return `<div class="pr-doc">${cover(p, 'tech')}
    <table class="pr-table">
      <thead><tr><th>Cue</th><th>Slide</th><th>Cue / audio</th><th>Trigger</th><th>Stage &amp; tech notes</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="5">No cues yet.</td></tr>'}</tbody>
    </table></div>`
}

function musicianSheet(p) {
  const blocks = p.cues
    .map((c) => {
      if (hasMusic(c)) return `<article class="pr-cue">${cueHead(c)}<div class="pr-section" style="break-inside:auto">${musicBlock(c)}</div></article>`
      if (has(c.narration.text)) {
        const who = has(c.narration.speaker) ? ` (${esc(c.narration.speaker.trim())})` : ''
        return `<div class="pr-narr-line">Cue ${num(c)} · Narration${who}: “${esc(excerpt(c.narration.text))}”</div>`
      }
      if (hasSlide(c)) {
        return `<div class="pr-narr-line">Cue ${num(c)} · Slide change${has(c.slide.caption) ? `: ${esc(excerpt(c.slide.caption, 12))}` : ''}</div>`
      }
      return ''
    })
    .join('')
  const any = p.cues.some(hasMusic)
  return `<div class="pr-doc pr-musician">${cover(p, 'musician', { notes: true })}${any ? blocks : '<p class="pr-empty">No music cues yet.</p>'}</div>`
}

const BUILDERS = { full: fullScript, narrator: narratorScript, tech: techSheet, musician: musicianSheet }

/* ---------- Printing ---------- */

function cssString(s) {
  return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`
}

export function renderPrint(kind) {
  const p = store.getProject()
  const root = $('#print-root')
  root.innerHTML = BUILDERS[kind](p)

  const title = p.meta.title.trim() || 'Untitled performance'
  let style = $('#print-page-style')
  if (!style) {
    style = document.createElement('style')
    style.id = 'print-page-style'
    document.head.append(style)
  }
  const box = 'font: 8pt system-ui, -apple-system, sans-serif; color: #555;'
  style.textContent = `@media print { @page {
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

export async function printLayout(kind) {
  const root = renderPrint(kind)
  await prepareForPrint(root)

  const p = store.getProject()
  const previousTitle = document.title
  // Browsers use the document title as the suggested PDF file name.
  document.title = `${p.meta.title.trim() || 'Performance'} – ${LAYOUTS[kind]}`
  window.addEventListener('afterprint', () => (document.title = previousTitle), { once: true })
  window.print()
}

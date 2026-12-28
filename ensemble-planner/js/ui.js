export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC[c])
}

const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`
export const icons = {
  up: svg('<path d="M6 15l6-6 6 6"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  left: svg('<path d="M15 6l-6 6 6 6"/>'),
  right: svg('<path d="M9 6l6 6-6 6"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>'),
  image: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/>'),
  audio: svg('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
  score: svg('<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/><circle cx="9" cy="14" r="2" fill="currentColor"/>'),
  upload: svg('<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M5 20h14"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  people: svg('<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0112 0"/><path d="M16 5a3 3 0 010 6M21 20a6 6 0 00-4-5.6"/>'),
}

let toastTimer = null
export function toast(message, { error = false, duration = 3200 } = {}) {
  const el = $('#toast')
  el.textContent = message
  el.classList.toggle('error', error)
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), duration)
}

export function confirmDialog({ title, message, ok = 'OK', cancel = 'Cancel', danger = false }) {
  const dlg = $('#dialog')
  $('#dialog-title').textContent = title
  $('#dialog-message').textContent = message
  $('#dialog-ok').textContent = ok
  $('#dialog-cancel').textContent = cancel
  $('#dialog-cancel').hidden = cancel === null
  dlg.classList.toggle('danger', danger)
  dlg.returnValue = ''
  dlg.showModal()
  $('#dialog-ok').focus()
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true })
  })
}

export function alertDialog(title, message) {
  return confirmDialog({ title, message, ok: 'OK', cancel: null })
}

export function busy(text) {
  const el = $('#busy')
  if (text === false) {
    el.hidden = true
    return
  }
  $('#busy-text').textContent = text
  el.hidden = false
}

export function pickFiles({ accept = '', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.style.display = 'none'
    document.body.append(input)
    input.addEventListener('change', () => {
      resolve([...input.files])
      input.remove()
    })
    input.addEventListener('cancel', () => {
      resolve([])
      input.remove()
    })
    input.click()
  })
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export function formatDuration(sec) {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return ''
  const s = Math.round(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/**
 * Accepts "1:30", "1:02:00", or bare minutes such as "5" or "1.5".
 * Returns seconds, null for empty input, or undefined if unparseable.
 */
export function parseDuration(text) {
  const t = String(text).trim()
  if (!t) return null
  if (/^\d+(:\d{1,2}){1,2}$/.test(t)) {
    return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
  }
  if (/^\d*[.,]?\d+$/.test(t)) return Math.round(Number(t.replace(',', '.')) * 60)
  return undefined
}

export function formatDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
}

export function formatDateTime(ts) {
  return new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

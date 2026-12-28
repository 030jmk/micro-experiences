import * as store from './store.js'
import * as db from './db.js'
import { $, $$, toast, confirmDialog, alertDialog, busy, pickFiles, formatDateTime, formatBytes } from './ui.js'
import { initEditor, STORAGE_WARN_BYTES } from './editor.js'
import { readProjectFile, normalizeProject, buildEnsemble, buildJson, exportFileName, downloadBlob, OPEN_ACCEPT } from './io.js'
import { printLayout, loadOptions, saveOptions } from './print.js'

const AUTOSAVE_MS = 500

let started = false
let saveTimer = null
let sizeWarned = false

/* ---------- Screens ---------- */

function enterApp() {
  started = true
  $('#start').hidden = true
  $('#app').hidden = false
  refreshChrome()
  db.requestPersistence()
}

function showStart() {
  $('#app').hidden = true
  $('#start').hidden = false
}

function refreshChrome() {
  const p = store.getProject()
  if (!p) return
  const title = p.meta.title.trim() || 'Untitled performance'
  $('#doc-title').textContent = title
  document.title = `${title} – Ensemble Planner`
  $('#btn-undo').disabled = !store.canUndo()
  $('#btn-redo').disabled = !store.canRedo()
  const state = $('#save-state')
  const dirty = store.isDirty()
  state.classList.toggle('unsaved', dirty)
  state.textContent = dirty ? 'Changes not yet saved to a file' : 'Saved to file · autosaved on this device'
}

/* ---------- Autosave ---------- */

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushSave, AUTOSAVE_MS)
}

async function flushSave() {
  clearTimeout(saveTimer)
  saveTimer = null
  const p = store.getProject()
  if (!p) return
  try {
    await db.saveProject(p, store.isDirty())
  } catch (err) {
    console.error(err)
    toast('Could not autosave on this device. Save an .ensemble file to keep your work.', { error: true, duration: 6000 })
  }
}

function onStoreEvent(event) {
  if (event.type === 'media-added') {
    db.putMedia(event.id, event.rec).catch((err) => {
      console.error(err)
      toast('Device storage is full. Save an .ensemble file now to keep this media.', { error: true, duration: 8000 })
    })
    setTimeout(checkSize, 0)
    return
  }
  refreshChrome()
  scheduleSave()
}

function checkSize() {
  const bytes = store.referencedMediaBytes()
  if (bytes > STORAGE_WARN_BYTES && !sizeWarned) {
    sizeWarned = true
    toast(`Media now totals ${formatBytes(bytes)}. Save an .ensemble file regularly – browser storage is limited.`, { duration: 8000 })
  }
}

/* ---------- Project lifecycle ---------- */

async function confirmDiscard(action) {
  if (!started || !store.isDirty()) return true
  return confirmDialog({
    title: `${action}?`,
    message: 'The current performance has changes that are not saved to a file. They will be replaced. Save a file first if you want to keep them.',
    ok: action,
    danger: true,
  })
}

async function startNew() {
  if (!(await confirmDiscard('Start a new performance'))) return
  const project = store.emptyProject()
  store.loadProject(project, [], { dirty: false })
  await db.replaceAll(project, [], false).catch(console.error)
  sizeWarned = false
  enterApp()
}

async function continueSaved() {
  busy('Opening your performance…')
  try {
    const saved = await db.loadProject()
    const project = normalizeProject(saved.project)
    const entries = await db.loadAllMedia()
    const used = store.referencedMediaIds(project)
    const keep = entries.filter(([id]) => used.has(id))
    db.deleteMedia(entries.filter(([id]) => !used.has(id)).map(([id]) => id)).catch(console.error)
    store.loadProject(project, keep, { dirty: Boolean(saved.dirty) })
    enterApp()
  } catch (err) {
    console.error(err)
    await alertDialog('Could not restore', err.message || 'The autosaved performance could not be opened.')
  } finally {
    busy(false)
  }
}

async function openFile(file) {
  if (!file) return
  if (!(await confirmDiscard('Open another file'))) return
  busy(`Opening ${file.name}…`)
  try {
    const { project, media, missing } = await readProjectFile(file)
    store.loadProject(project, media, { dirty: false })
    await db.replaceAll(project, media, false).catch((err) => {
      console.error(err)
      toast('Opened, but this device could not store all media. Keep the file safe.', { error: true, duration: 6000 })
    })
    sizeWarned = false
    enterApp()
    busy(false)
    if (missing) {
      await alertDialog(
        'Some media is not included',
        `${missing} image or audio file${missing === 1 ? ' is' : 's are'} referenced by the script but not included in this file. ` +
          'They are marked as missing in the editor. Open the .ensemble file to get them, or add them again.',
      )
    } else {
      toast(`Opened "${project.meta.title || file.name}"`)
    }
  } catch (err) {
    console.error(err)
    busy(false)
    await alertDialog('Could not open file', err.message || String(err))
  }
}

async function chooseAndOpen() {
  const [file] = await pickFiles({ accept: OPEN_ACCEPT })
  if (file) await openFile(file)
}

async function saveEnsemble() {
  if (!started) return
  busy('Packing script and media…')
  try {
    const p = store.getProject()
    const blob = await buildEnsemble(p, store.allMedia())
    const name = exportFileName(p, 'ensemble')
    await downloadBlob(blob, name)
    store.setDirty(false)
    toast(`Saved ${name} (${formatBytes(blob.size)})`)
  } catch (err) {
    console.error(err)
    await alertDialog('Could not save', err.message || String(err))
  } finally {
    busy(false)
  }
}

async function exportJson() {
  const p = store.getProject()
  await downloadBlob(buildJson(p, store.allMedia()), exportFileName(p, 'json'))
  toast('Script exported as JSON (without media)')
}

function toggleTheme() {
  const root = document.documentElement
  const dark = getComputedStyle(root).colorScheme.includes('dark')
  const next = dark ? 'light' : 'dark'
  root.dataset.theme = next
  localStorage.setItem('ep-theme', next)
  updateThemeLabel()
}

function updateThemeLabel() {
  const dark = getComputedStyle(document.documentElement).colorScheme.includes('dark')
  $('#theme-label').textContent = dark ? 'Light mode' : 'Stage mode (dark)'
}

/* ---------- Print dialog ---------- */

const PRINT_TOGGLES = ['cover', 'thumbs', 'captions', 'narration', 'music', 'scores', 'notes', 'credits']

function syncPrintToggles() {
  const layout = $('#print-form').elements.layout.value
  for (const label of $$('.pf-include label')) label.hidden = !label.dataset.layouts.split(' ').includes(layout)
}

function openPrintDialog(layout) {
  const form = $('#print-form')
  const o = loadOptions()
  if (layout) o.layout = layout
  form.elements.layout.value = o.layout
  form.elements.paper.value = o.paper
  form.elements.size.value = o.size
  for (const name of PRINT_TOGGLES) form.elements[name].checked = Boolean(o[name])
  syncPrintToggles()
  const dlg = $('#print-dialog')
  dlg.returnValue = '' // otherwise pressing Escape would repeat the previous choice
  dlg.showModal()
}

function readPrintForm() {
  const f = $('#print-form').elements
  const o = { layout: f.layout.value, paper: f.paper.value, size: f.size.value }
  for (const name of PRINT_TOGGLES) o[name] = f[name].checked
  return o
}

function bindPrintDialog() {
  const dlg = $('#print-dialog')
  $('#print-form').elements.layout.addEventListener('change', syncPrintToggles)
  dlg.addEventListener('close', () => {
    if (dlg.returnValue !== 'print') return
    const opts = readPrintForm()
    saveOptions(opts)
    printLayout(opts.layout, opts)
  })
}

/* ---------- Bindings ---------- */

function closeMenus(except) {
  for (const d of $$('details.menu[open]')) if (d !== except) d.open = false
}

function bindToolbar() {
  $('#btn-undo').addEventListener('click', () => store.undo())
  $('#btn-redo').addEventListener('click', () => store.redo())
  $('#btn-save').addEventListener('click', saveEnsemble)

  for (const d of $$('details.menu')) {
    d.addEventListener('toggle', () => d.open && closeMenus(d))
  }
  document.addEventListener('click', (e) => {
    // A click on the <details> element itself is a click on its mobile backdrop.
    if (!e.target.closest('details.menu') || e.target.matches('details.menu')) closeMenus()
  })

  $('#menu-print').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-print]')
    if (!btn) return
    closeMenus()
    openPrintDialog(btn.dataset.print)
  })

  $('#menu-more').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd]')
    if (!btn) return
    closeMenus()
    const cmd = btn.dataset.cmd
    if (cmd === 'new') startNew()
    else if (cmd === 'open') chooseAndOpen()
    else if (cmd === 'save') saveEnsemble()
    else if (cmd === 'export-json') exportJson()
    else if (cmd === 'theme') toggleTheme()
  })
}

function bindStart() {
  $('#start').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-start]')
    if (!btn) return
    const what = btn.dataset.start
    if (what === 'new') startNew()
    else if (what === 'open') chooseAndOpen()
    else if (what === 'continue') continueSaved()
  })
}

function hasFiles(e) {
  return [...(e.dataTransfer?.types || [])].includes('Files')
}

function bindGlobalDrop() {
  const overlay = $('#drop-overlay')
  let hideTimer = null
  const hide = () => (overlay.hidden = true)

  // Capture phase: decide before the editor's own drop zones see the event.
  window.addEventListener(
    'dragover',
    (e) => {
      if (!hasFiles(e)) return
      clearTimeout(hideTimer)
      hideTimer = setTimeout(hide, 150)
      if (e.target.closest?.('[data-drop]')) {
        hide()
        return
      }
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      overlay.hidden = false
    },
    true,
  )

  window.addEventListener(
    'drop',
    (e) => {
      hide()
      if (!hasFiles(e) || e.target.closest?.('[data-drop]')) return
      e.preventDefault()
      const file = e.dataTransfer.files[0]
      if (!file) return
      if (/\.(ensemble|json|zip)$/i.test(file.name)) openFile(file)
      else if (started) toast("To add images, audio or scores, drop them onto a cue's slide, audio or score area.", { duration: 5000 })
      else toast('Drop an .ensemble or .json file to open it.', { error: true })
    },
    true,
  )
}

function bindShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenus()
    if (!started || $('#app').hidden || $('#dialog').open || $('#print-dialog').open) return
    const mod = e.metaKey || e.ctrlKey
    if (!mod) return
    const key = e.key.toLowerCase()
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault()
      store.undo()
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault()
      store.redo()
    } else if (key === 's') {
      e.preventDefault()
      saveEnsemble()
    } else if (key === 'p') {
      e.preventDefault()
      openPrintDialog()
    }
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && saveTimer) flushSave()
  })
  window.addEventListener('pagehide', () => saveTimer && flushSave())
}

function handleLaunchQueue() {
  if (!('launchQueue' in window)) return
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return
    const file = await params.files[0].getFile()
    openFile(file)
  })
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker registration failed', err))
}

/* ---------- Boot ---------- */

async function boot() {
  initEditor()
  bindToolbar()
  bindStart()
  bindPrintDialog()
  bindGlobalDrop()
  bindShortcuts()
  store.subscribe(onStoreEvent)
  updateThemeLabel()
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateThemeLabel)

  try {
    const saved = await db.loadProject()
    if (saved?.project) {
      const title = saved.project.meta?.title?.trim() || 'Untitled performance'
      $('#continue-info').textContent = `${title} · last edited ${formatDateTime(saved.savedAt)}`
      $('#start-continue').hidden = false
    }
  } catch (err) {
    console.warn('No local storage available', err)
  }

  showStart()
  handleLaunchQueue()
  registerServiceWorker()
}

boot()

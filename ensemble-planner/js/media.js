const MAX_IMAGE_EDGE = 2400
const MAX_SCORE_EDGE = 2000
const KEEP_ORIGINAL_BELOW = 1.5 * 1024 * 1024

export const IMAGE_ACCEPT = 'image/*'
export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac'
export const SCORE_ACCEPT = 'image/*,application/pdf,.pdf'

export function isImage(file) {
  return file.type.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|avif|svg)$/i.test(file.name)
}

export function isAudio(file) {
  return file.type.startsWith('audio/') || /\.(mp3|m4a|wav|aac|ogg|oga|flac|opus)$/i.test(file.name)
}

export function isPdf(file) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode image'))), type, quality)
  })
}

function renameExt(name, ext) {
  return name.replace(/\.[^.]+$/, '') + ext
}

/**
 * Downscale large photos so projects stay portable. Small files and formats the
 * canvas cannot round-trip (SVG, GIF) are kept as-is.
 */
export async function prepareImage(file, maxEdge = MAX_IMAGE_EDGE) {
  const original = { blob: file, type: file.type || 'image/jpeg', name: file.name }
  if (/svg|gif/.test(file.type)) return original

  let bitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    try {
      bitmap = await loadViaImg(file)
    } catch {
      throw new Error(`"${file.name}" is not an image this browser can read.`)
    }
  }

  const { width, height } = bitmap
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  const browserFriendly = /^image\/(jpeg|png|webp)$/.test(file.type)
  if (scale === 1 && file.size < KEEP_ORIGINAL_BELOW && browserFriendly) {
    bitmap.close?.()
    return original
  }

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')
  const keepPng = file.type === 'image/png' && file.size < 4 * 1024 * 1024
  if (!keepPng) {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()

  const type = keepPng ? 'image/png' : 'image/jpeg'
  const blob = await canvasToBlob(canvas, type, 0.86)
  return { blob, type, name: renameExt(file.name, keepPng ? '.png' : '.jpg') }
}

function loadViaImg(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('decode failed'))
    }
    img.src = url
  })
}

export function prepareAudio(file) {
  let type = file.type
  if (!type) {
    const ext = file.name.split('.').pop().toLowerCase()
    type = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' }[ext] || 'audio/mpeg'
  }
  return { blob: file, type, name: file.name }
}

let pdfjsPromise = null
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdf.min.js').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href
      return pdfjs
    })
  }
  return pdfjsPromise
}

/** Render every page of a PDF score to a JPEG so it can be previewed and printed. */
export async function pdfToImages(file, onProgress) {
  const pdfjs = await loadPdfJs()
  const data = new Uint8Array(await file.arrayBuffer())
  const doc = await pdfjs.getDocument({ data }).promise
  const base = file.name.replace(/\.pdf$/i, '')
  const pages = []
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onProgress?.(i, doc.numPages)
      const page = await doc.getPage(i)
      const unscaled = page.getViewport({ scale: 1 })
      const scale = MAX_SCORE_EDGE / Math.max(unscaled.width, unscaled.height)
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport }).promise
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.85)
      pages.push({ blob, type: 'image/jpeg', name: `${base} – p${i}.jpg` })
      page.cleanup()
    }
  } finally {
    await doc.destroy()
  }
  return pages
}

/** Turn a mix of images and PDFs into an ordered list of score page records. */
export async function prepareScoreFiles(files, onProgress) {
  const out = []
  for (const file of files) {
    if (isPdf(file)) {
      out.push(...(await pdfToImages(file, (i, n) => onProgress?.(`Reading ${file.name} – page ${i} of ${n}`))))
    } else if (isImage(file)) {
      onProgress?.(`Preparing ${file.name}`)
      out.push(await prepareImage(file, MAX_SCORE_EDGE))
    } else {
      throw new Error(`"${file.name}" is not an image or PDF.`)
    }
  }
  return out
}

// Pure helpers (no DOM) that turn narration text and a music instruction into
// printable blocks. Conventions in the narration text:
//   [I. A Chapter Heading]   a paragraph that is only square brackets -> chapter heading
//   (Slowing down)           a paragraph that is only round brackets  -> stage direction
//   ... (whispering) ...     round brackets inside a paragraph        -> inline direction
// In a music instruction, a quoted “phrase” says where in the narration it happens.

const QUOTE = /“[^”]*”|"[^"\n]*"/g

/** Split narration into blocks: { type: 'heading' | 'direction' | 'para', text }. */
export function parseBlocks(text) {
  return String(text || '')
    .split(/\n[ \t]*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((raw) => {
      if (/^\[[^\]\n]+\]$/.test(raw)) return { type: 'heading', text: raw.slice(1, -1).trim() }
      if (/^\([^()]*\)$/.test(raw)) return { type: 'direction', text: raw }
      return { type: 'para', text: raw }
    })
}

const unquote = (q) => q.slice(1, -1).trim()

/**
 * Break a music instruction into sentences.
 * Returns { top, anchored }: `top` is text that applies at the start of the cue;
 * each `anchored` item has a quoted trigger phrase and the sentence(s) that belong to it.
 */
export function parseInstruction(instruction) {
  const text = String(instruction || '').trim()
  if (!text) return { top: '', anchored: [] }

  // Hide quoted spans so a full stop inside a quote ("Mr. Jin smiled.") never splits a sentence.
  const quotes = []
  const masked = text.replace(QUOTE, (m) => {
    quotes.push(m)
    return `\u0000${quotes.length - 1}\u0000`
  })
  const restore = (s) => s.replace(/\u0000(\d+)\u0000/g, (_, i) => quotes[Number(i)])

  const sentences = masked
    .split(/(?<=[.!?])\s+(?=[A-Z0-9\u0000])/)
    .map((s) => restore(s.trim()))
    .filter(Boolean)

  const top = []
  const anchored = []
  for (const s of sentences) {
    const q = s.match(QUOTE)?.[0]
    if (q) anchored.push({ text: s, quote: unquote(q) })
    else if (anchored.length) anchored.at(-1).text += ` ${s}`
    else top.push(s)
  }
  return { top: top.join(' '), anchored }
}

/** Lower-case letters and digits only, with a map back to positions in the original text. */
function squash(text) {
  let str = ''
  const map = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i].toLowerCase()
    if (/[\p{L}\p{N}]/u.test(ch)) {
      str += ch
      map.push(i)
    }
  }
  return { str, map }
}

const TRAILING = /["”’')\]…!?.,;:]/

function locate(blocks, phrase) {
  const needle = squash(phrase).str
  if (needle.length < 3) return null
  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi]
    if (b.type === 'heading') continue
    const { str, map } = squash(b.text)
    const idx = str.indexOf(needle)
    if (idx < 0) continue
    let end = map[idx + needle.length - 1] + 1
    // Keep closing quotes and punctuation attached to the matched words.
    while (end < b.text.length && TRAILING.test(b.text[end])) end++
    return { bi, end }
  }
  return null
}

/**
 * Insert callouts into the block list, splitting a paragraph right after the quoted phrase.
 * Returns { seq, unplaced }: `seq` has the original blocks plus { type: 'callout', text } items;
 * `unplaced` are anchored items whose phrase could not be found in the narration.
 */
export function placeCallouts(blocks, anchored) {
  const inserts = []
  const unplaced = []
  for (const a of anchored) {
    // Try the whole phrase first, then just its last few words (quotes are often abbreviated).
    const tail = a.quote.split(/\s+/).slice(-4).join(' ')
    const hit = locate(blocks, a.quote) || locate(blocks, tail)
    if (hit) inserts.push({ ...hit, text: a.text })
    else unplaced.push(a)
  }
  inserts.sort((x, y) => x.bi - y.bi || x.end - y.end)

  const seq = []
  blocks.forEach((b, bi) => {
    const here = inserts.filter((x) => x.bi === bi)
    if (!here.length) {
      seq.push(b)
      return
    }
    let pos = 0
    for (const ins of here) {
      const piece = b.text.slice(pos, ins.end).trim()
      if (piece) seq.push({ ...b, text: piece, cont: pos > 0 })
      seq.push({ type: 'callout', text: ins.text })
      pos = ins.end
    }
    const rest = b.text.slice(pos).trim()
    if (rest) seq.push({ ...b, text: rest, cont: true })
  })
  return { seq, unplaced }
}

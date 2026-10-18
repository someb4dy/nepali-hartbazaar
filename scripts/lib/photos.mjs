// Pure helpers for the bulk photo uploader (no network, unit-tested).
import { extname, basename } from 'node:path'

export const MAX_BYTES = 5 * 1024 * 1024
export const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif' }

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim()

/** Is this file an acceptable photo? Returns null if fine, otherwise a human reason. */
export function checkFile(name, size) {
  const ext = extname(name).toLowerCase()
  if (!MIME[ext]) return `unsupported type "${ext || 'none'}" (use JPG, PNG, WebP or AVIF)`
  if (size > MAX_BYTES) return `larger than 5 MB (${(size / 1048576).toFixed(1)} MB)`
  if (size === 0) return 'empty file'
  return null
}

/**
 * "burgundy-1.jpg" -> { colour: "Burgundy", order: 1 }; "all-2.png" or "2.png" or "main.jpg" -> colour null.
 * Colours are matched against the product's real variant colours, longest first ("dark walnut" before "walnut").
 */
export function parsePhotoName(fileName, colours) {
  const stem = norm(basename(fileName, extname(fileName)))
  const m = stem.match(/(?:^|\s)(\d{1,3})$/)
  const order = m ? Number(m[1]) : null
  const base = (m ? stem.slice(0, m.index) : stem).trim()
  if (!base || base === 'all' || base === 'main' || base === 'photo' || base === 'image') return { colour: null, order }
  const sorted = [...colours].sort((a, b) => norm(b).length - norm(a).length)
  const hit = sorted.find((c) => norm(c) === base)
  return { colour: hit ?? null, order, unmatched: hit ? undefined : base }
}

/** Stable display order: files with a number first (by number), then the rest by name. */
export function orderFiles(parsed) {
  return [...parsed].sort((a, b) => {
    const ao = a.order ?? Infinity, bo = b.order ?? Infinity
    if (ao !== bo) return ao - bo
    return a.file.localeCompare(b.file)
  })
}

export function parseArgs(argv) {
  const o = { dir: 'photos', dryRun: false, replaceSample: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') o.dryRun = true
    else if (a === '--replace-sample') o.replaceSample = true
    else if (a === '--dir') o.dir = argv[++i]
    else throw new Error(`Unknown option: ${a}`)
  }
  return o
}

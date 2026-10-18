/**
 * "Recently viewed" product slugs, kept per browser only.
 * This is a convenience, not data we need to keep reliably, so every access is guarded:
 * private windows, blocked storage and corrupted values all fall back to an empty list.
 */
const KEY = 'nhb.recent.v1'
export const RECENT_LIMIT = 12

export function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 200).slice(0, RECENT_LIMIT)
  } catch {
    return []
  }
}

export function rememberRecent(slug: string): void {
  if (!slug) return
  try {
    const next = [slug, ...readRecent().filter((s) => s !== slug)].slice(0, RECENT_LIMIT)
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // storage unavailable; the feature simply does not remember this view
  }
}

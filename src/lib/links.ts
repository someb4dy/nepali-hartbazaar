/**
 * Turns an admin-entered link into something safe to render.
 * Only site-relative paths and http(s) URLs are allowed, so a banner can never carry a javascript: or data: URL.
 */
export interface SafeLink {
  href: string
  external: boolean
}

export function safeLink(raw: string | null | undefined): SafeLink | null {
  if (!raw) return null
  const url = raw.trim()
  if (!url) return null
  if (url.startsWith('/') && !url.startsWith('//')) return { href: url, external: false }
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return { href: parsed.href, external: true }
  } catch {
    // not an absolute URL; fall through
  }
  return null
}

/** Wraps an index so that stepping past either end wraps around (used by the banner carousel). */
export function wrapIndex(i: number, length: number): number {
  if (length <= 0) return 0
  return ((i % length) + length) % length
}

import { HttpError } from './types.ts'

/** CORS: only the configured site (and optional extra origins) may call these functions from a browser. */
export function corsFor(req: Request, siteUrl: string, extra: string | undefined): Record<string, string> {
  const allowed = [siteUrl, ...(extra ?? '').split(',').map((s) => s.trim()).filter(Boolean)]
  const origin = req.headers.get('origin') ?? ''
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : siteUrl,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** Known errors become a clean JSON error; anything unexpected is logged and hidden from the client. */
export function errorResponse(e: unknown, headers: Record<string, string> = {}): Response {
  if (e instanceof HttpError) return json({ error: e.status >= 500 ? e.code : e.message || e.code, code: e.code }, e.status, headers)
  console.error('unhandled error', e)
  return json({ error: 'Something went wrong. Please try again.', code: 'INTERNAL' }, 500, headers)
}

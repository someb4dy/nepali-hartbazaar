// Edge Function: checkout. Actions: config | place | retry | verify. Requires a signed-in user.
import { createClient } from '@supabase/supabase-js'
import { handleConfig, handlePlace, handleRetry, handleVerify, type Deps } from '../_shared/core.ts'
import { supabaseStore, sendOrderEmail } from '../_shared/store.ts'
import { esewa } from '../_shared/providers/esewa.ts'
import { khalti } from '../_shared/providers/khalti.ts'
import { paypal } from '../_shared/providers/paypal.ts'
import { corsFor, errorResponse, json } from '../_shared/http.ts'
import { HttpError, type Env } from '../_shared/types.ts'

const env: Env = { get: (n) => Deno.env.get(n) }

Deno.serve(async (req) => {
  const siteUrl = env.get('SITE_URL') ?? 'http://localhost:5173'
  const cors = corsFor(req, siteUrl, env.get('ALLOWED_ORIGINS'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED')
    const url = env.get('SUPABASE_URL') as string
    // identity comes from the verified JWT, never from the request body
    const userClient = createClient(url, env.get('SUPABASE_ANON_KEY') as string, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } })
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) throw new HttpError(401, 'AUTH_REQUIRED', 'Please sign in to continue.')
    const service = createClient(url, env.get('SUPABASE_SERVICE_ROLE_KEY') as string, { auth: { persistSession: false } })

    const deps: Deps = {
      store: supabaseStore(service), adapters: { paypal, esewa, khalti }, env, siteUrl, fetch,
      notify: (order, template) => sendOrderEmail(service, env, fetch, siteUrl, order.id, template),
      log: (m, x) => console.error(m, x),
    }
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    switch (body.action) {
      case 'config': return json(await handleConfig(deps), 200, cors)
      case 'place': return json(await handlePlace(deps, user, body), 200, cors)
      case 'retry': return json(await handleRetry(deps, user, body), 200, cors)
      case 'verify': return json(await handleVerify(deps, user, body), 200, cors)
      default: throw new HttpError(400, 'UNKNOWN_ACTION')
    }
  } catch (e) { return errorResponse(e, cors) }
})

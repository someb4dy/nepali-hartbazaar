// Edge Function: expire-orders. Cancels unpaid orders past their 30 minute reservation and returns the stock.
// Invoke on a schedule (Supabase cron / pg_cron + pg_net) with header "x-cron-secret: $CRON_SECRET".
import { createClient } from '@supabase/supabase-js'
import { safeEqual } from '../_shared/crypto.ts'
import { json } from '../_shared/http.ts'

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET')
  const given = req.headers.get('x-cron-secret') ?? ''
  if (!secret || !safeEqual(secret, given)) return json({ error: 'unauthorized' }, 401)
  const db = createClient(Deno.env.get('SUPABASE_URL') as string, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') as string, { auth: { persistSession: false } })
  const { data, error } = await db.rpc('expire_unpaid_orders')
  if (error) { console.error(error); return json({ error: 'failed' }, 500) }
  return json({ expired: data })
})

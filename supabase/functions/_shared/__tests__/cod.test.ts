import { describe, expect, it } from 'vitest'
import { handleConfig, handlePlace, handleRetry } from '../core.ts'
import { HttpError } from '../types.ts'
import { PLACE_BODY, USER, fakeDeps, fakeStore, mkEnv, scriptedFetch } from './fakes.ts'

const paypalRoutes = {
  'POST /v1/oauth2/token': { body: { access_token: 'tok' } },
  'POST /v2/checkout/orders': { body: { id: 'PP-DEP', status: 'CREATED', links: [{ rel: 'payer-action', href: 'https://paypal.test/approve' }] } },
}
const codBody = () => ({ ...PLACE_BODY('paypal'), provider: 'cod' })
const rejects = async (p: Promise<unknown>, code: string) => { const e = await p.then(() => null, (x) => x); expect(e).toBeInstanceOf(HttpError); expect((e as HttpError).code).toBe(code) }

describe('cash on delivery config', () => {
  it('offers COD with the published limits by default', async () => {
    const cfg = await handleConfig(fakeDeps(fakeStore(), scriptedFetch({}).f))
    expect(cfg).toMatchObject({ cod: true, cod_limit_usd: 50, cod_limit_npr: 6000, deposit_pct: 10 })
  })
  it('hides COD when the admin switches it off', async () => {
    const s = fakeStore(); s.settings = { ...s.settings, cod: { ...s.settings.cod, enabled: false } }
    expect((await handleConfig(fakeDeps(s, scriptedFetch({}).f))).cod).toBe(false)
  })
  it('does not need payment credentials', async () => {
    expect((await handleConfig(fakeDeps(fakeStore(), scriptedFetch({}).f, { env: mkEnv() }))).cod).toBe(true)
  })
})

describe('placing a cash on delivery order', () => {
  it('places the order without calling any payment provider', async () => {
    const s = fakeStore()
    s.planResult = { ok: true, mode: 'cod', online_due: 0, cod_balance: 414 }
    const f = scriptedFetch({})
    const res = await handlePlace(fakeDeps(s, f.f), USER, codBody())
    expect(s.plans).toEqual([{ orderId: 'ord-1', provider: 'cod' }])
    expect(s.calls).not.toContain('insertPayment')
    expect(f.calls).toHaveLength(0)
    expect(res.payable.amount).toBe(0)
    expect(res.next).toEqual({ type: 'redirect', url: 'https://shop.test/orders/ord-1?placed=cod' })
  })
  it('refuses COD when the database says the order is over the limit', async () => {
    const s = fakeStore()
    s.planResult = { ok: false, code: 'COD_NOT_AVAILABLE', online_due: 0, cod_balance: 0 }
    await rejects(handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, codBody()), 'COD_NOT_AVAILABLE')
  })
  it('refuses COD when COD is switched off', async () => {
    const s = fakeStore(); s.settings = { ...s.settings, cod: { ...s.settings.cod, enabled: false } }
    await rejects(handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, codBody()), 'PROVIDER_UNAVAILABLE')
  })
})

describe('deposit orders (over the COD limit, paid online)', () => {
  it('charges only the deposit through the provider', async () => {
    const s = fakeStore({ total: 110, online_due: 21, cod_balance: 89 })
    s.planResult = { ok: true, mode: 'deposit', online_due: 21, cod_balance: 89 }
    const f = scriptedFetch(paypalRoutes)
    await handlePlace(fakeDeps(s, f.f), USER, PLACE_BODY('paypal'))
    expect(s.payments[0].amount).toBe(21)
    const order = f.calls.find((c) => c.url.includes('/v2/checkout/orders') && c.method === 'POST')
    expect(JSON.stringify(order?.body)).toContain('"21.00"')
  })
  it('returns the full order total, not the deposit, in the summary', async () => {
    const s = fakeStore({ total: 110, online_due: 21, cod_balance: 89 })
    s.planResult = { ok: true, mode: 'deposit', online_due: 21, cod_balance: 89 }
    const res = await handlePlace(fakeDeps(s, scriptedFetch(paypalRoutes).f), USER, PLACE_BODY('paypal'))
    expect(res.order.total).toBe(110)
  })
  it('does not let a cash-on-delivery order be paid online on retry', async () => {
    const id = '00000000-0000-4000-8000-0000000000aa'
    const s = fakeStore({ online_due: 0, cod_balance: 414, status: 'order_placed' })
    s.orders.set(id, { ...s.orders.get('ord-1')!, id })
    await rejects(handleRetry(fakeDeps(s, scriptedFetch(paypalRoutes).f), USER, { order_id: id, provider: 'paypal' }), 'ORDER_NOT_PAYABLE')
  })
})

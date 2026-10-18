import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { handleConfig, handlePlace, handleRetry, handleVerify } from '../core.ts'
import { HttpError } from '../types.ts'
import { PLACE_BODY, USER, fakeDeps, fakeStore, mkEnv, scriptedFetch } from './fakes.ts'

const SECRET = '8gBm/:&EnhH.1/q'
const paypalRoutes = {
  'POST /v1/oauth2/token': { body: { access_token: 'tok' } },
  'POST /v2/checkout/orders/PP-1/capture': { body: { id: 'PP-1', status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value: '414.00', currency_code: 'USD' } }] } }] } },
  'POST /v2/checkout/orders': { body: { id: 'PP-1', status: 'CREATED', links: [{ rel: 'payer-action', href: 'https://paypal.test/approve' }] } },
}
const rejects = async (p: Promise<unknown>, code: string) => { const e = await p.then(() => null, (x) => x); expect(e).toBeInstanceOf(HttpError); expect((e as HttpError).code).toBe(code) }

describe('payment availability', () => {
  it('offers nothing until credentials exist', async () => {
    const d = fakeDeps(fakeStore(), scriptedFetch({}).f, { env: mkEnv() })
    expect(await handleConfig(d)).toMatchObject({ paypal: false, esewa: false, khalti: false })
  })
  it('offers a provider only with complete credentials', async () => {
    const d = fakeDeps(fakeStore(), scriptedFetch({}).f, { env: mkEnv({ PAYPAL_CLIENT_ID: 'x' }) }) // secret missing
    expect((await handleConfig(d)).paypal).toBe(false)
    expect(await handleConfig(fakeDeps(fakeStore(), scriptedFetch({}).f))).toMatchObject({ paypal: true, esewa: true, khalti: true })
  })
  it('hides NPR wallets without an FX rate and honours admin switches', async () => {
    const s = fakeStore(); s.settings = { ...s.settings, usdToNpr: 0, methods: { paypal: false } }
    expect(await handleConfig(fakeDeps(s, scriptedFetch({}).f))).toMatchObject({ paypal: false, esewa: false, khalti: false })
  })
})

describe('placing an order', () => {
  it('rejects malformed input, and never reserves stock for an unavailable provider', async () => {
    const s = fakeStore()
    await rejects(handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, { ...PLACE_BODY('paypal'), items: [] }), 'INVALID_REQUEST')
    await rejects(handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, { ...PLACE_BODY('paypal'), items: [{ variant_id: 'nope', quantity: 1 }] }), 'INVALID_REQUEST')
    await rejects(handlePlace(fakeDeps(s, scriptedFetch({}).f, { env: mkEnv() }), USER, PLACE_BODY('paypal')), 'PROVIDER_UNAVAILABLE')
    expect(s.calls).not.toContain('createOrder')
  })
  it('ignores client-sent prices: only variant ids and quantities reach the database', async () => {
    const s = fakeStore(); const f = scriptedFetch(paypalRoutes)
    const body = { ...PLACE_BODY('paypal'), items: [{ variant_id: PLACE_BODY('paypal').items[0].variant_id, quantity: 2, unit_price: 0.01 }], total: 1 }
    await handlePlace(fakeDeps(s, f.f), USER, body)
    expect(JSON.stringify(s.createdWith)).not.toContain('0.01')
  })
  it('PayPal: charges the server-side order total in USD and records the attempt before redirecting', async () => {
    const s = fakeStore(); const f = scriptedFetch(paypalRoutes)
    const r = await handlePlace(fakeDeps(s, f.f), USER, PLACE_BODY('paypal'))
    const create = f.calls.find((c) => c.url.endsWith('/v2/checkout/orders'))!
    expect((create.body as { purchase_units: { amount: { value: string; currency_code: string } }[] }).purchase_units[0].amount).toEqual({ value: '414.00', currency_code: 'USD' })
    expect(r.next).toEqual({ type: 'redirect', url: 'https://paypal.test/approve' })
    expect(s.payments[0]).toMatchObject({ provider: 'paypal', provider_reference: 'PP-1', amount: 414, currency: 'USD', status: 'pending' })
    expect(s.payable).toEqual({ currency: null, amount: null, fx: null })
  })
  it('eSewa: shows an explicit NPR conversion and signs the form', async () => {
    const s = fakeStore(); const r = await handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, PLACE_BODY('esewa'))
    expect(r.payable).toEqual({ currency: 'NPR', amount: 55062, fx_rate: 133 })
    expect(s.payable).toEqual({ currency: 'NPR', amount: 55062, fx: 133 })
    if (r.next.type !== 'form') throw new Error('expected form')
    const f = r.next.fields
    expect(f.total_amount).toBe('55062.00')
    expect(f.success_url).toBe('https://shop.test/payment/return/esewa/ord-1') // no query string: eSewa appends ?data=
    expect(f.signature).toBe(createHmac('sha256', SECRET).update(`total_amount=55062.00,transaction_uuid=${f.transaction_uuid},product_code=EPAYTEST`).digest('base64'))
    expect(s.payments[0]).toMatchObject({ provider: 'esewa', amount: 55062, currency: 'NPR' })
  })
  it('Khalti: sends paisa and stores the NPR amount', async () => {
    const s = fakeStore(); const f = scriptedFetch({ 'POST /epayment/initiate/': { body: { pidx: 'PIDX1', payment_url: 'https://khalti.test/pay' } } })
    const r = await handlePlace(fakeDeps(s, f.f), USER, PLACE_BODY('khalti'))
    expect((f.calls[0].body as { amount: number }).amount).toBe(5506200)
    expect(f.calls[0].headers.Authorization).toBe('Key ksec')
    expect(r.next).toEqual({ type: 'redirect', url: 'https://khalti.test/pay' })
    expect(s.payments[0]).toMatchObject({ provider: 'khalti', provider_reference: 'PIDX1', amount: 55062, currency: 'NPR' })
  })
  it('does not expose provider error details', async () => {
    const f = scriptedFetch({ 'POST /v1/oauth2/token': { status: 401, body: { error: 'secret detail' } } })
    const e = await handlePlace(fakeDeps(fakeStore(), f.f), USER, PLACE_BODY('paypal')).then(() => null, (x) => x as HttpError)
    expect(e?.code).toBe('PROVIDER_ERROR'); expect(e?.message).not.toContain('secret')
  })
  it('refuses to pay an order that is already paid or expired', async () => {
    await rejects(handlePlace(fakeDeps(fakeStore({ status: 'order_placed' }), scriptedFetch(paypalRoutes).f), USER, PLACE_BODY('paypal')), 'ORDER_NOT_PAYABLE')
    await rejects(handleRetry(fakeDeps(fakeStore({ payment_expires_at: new Date(Date.now() - 1000).toISOString() }), scriptedFetch(paypalRoutes).f), USER, { order_id: '0b1f3c1e-3a53-4d43-8c3a-2f6c5f3b0c11', provider: 'paypal' }), 'ORDER_NOT_FOUND')
  })
  it("retry is limited to the order's owner", async () => {
    const s = fakeStore(); s.orders.set('0b1f3c1e-3a53-4d43-8c3a-2f6c5f3b0c11', { ...s.orders.get('ord-1')!, id: '0b1f3c1e-3a53-4d43-8c3a-2f6c5f3b0c11' })
    await rejects(handleRetry(fakeDeps(s, scriptedFetch(paypalRoutes).f), { id: 'someone-else' }, { order_id: '0b1f3c1e-3a53-4d43-8c3a-2f6c5f3b0c11', provider: 'paypal' }), 'ORDER_NOT_FOUND')
    await expect(handleRetry(fakeDeps(s, scriptedFetch(paypalRoutes).f), USER, { order_id: '0b1f3c1e-3a53-4d43-8c3a-2f6c5f3b0c11', provider: 'paypal' })).resolves.toBeTruthy()
  })
})

describe('verifying a payment (the redirect is only a hint)', () => {
  const OID = '0b1f3c1e-3a53-4d43-8c3a-2f6c5f3b0c11'
  const setup = (over = {}) => { const s = fakeStore({ id: OID, ...over }); return s }
  const pay = (s: ReturnType<typeof fakeStore>, p: Partial<{ provider: 'paypal' | 'esewa' | 'khalti'; reference: string; amount: number; currency: string }> = {}) =>
    s.payments.unshift({ id: 'p1', order_id: OID, provider: p.provider ?? 'paypal', provider_reference: p.reference ?? 'PP-1', status: 'pending', amount: p.amount ?? 414, currency: p.currency ?? 'USD' })

  it('PayPal: captures an approved order, then marks it paid with the provider-reported amount', async () => {
    const s = setup(); pay(s)
    const f = scriptedFetch({ ...paypalRoutes, 'GET /v2/checkout/orders/PP-1': { body: { id: 'PP-1', status: 'APPROVED' } } })
    const d = fakeDeps(s, f.f)
    const r = await handleVerify(d, USER, { order_id: OID, provider: 'paypal', params: { token: 'PP-1', PayerID: 'X' } })
    expect(r.status).toBe('paid')
    expect(s.paid[0]).toMatchObject({ reference: 'PP-1', amount: 414, currency: 'USD' })
    expect(f.calls.find((c) => c.url.endsWith('/capture'))?.headers['PayPal-Request-Id']).toBe('capture-PP-1')
    expect(d.notified).toEqual([OID])
  })
  it('PayPal: a buyer who never approved is not paid', async () => {
    const s = setup(); pay(s)
    const f = scriptedFetch({ ...paypalRoutes, 'GET /v2/checkout/orders/PP-1': { body: { id: 'PP-1', status: 'CREATED' } } })
    expect((await handleVerify(fakeDeps(s, f.f), USER, { order_id: OID, provider: 'paypal', params: { token: 'PP-1' } })).status).toBe('pending')
    expect(s.paid).toHaveLength(0)
  })
  it('refuses a token that belongs to some other payment', async () => {
    const s = setup(); pay(s)
    const f = scriptedFetch({ ...paypalRoutes, 'GET /v2/checkout/orders/OTHER': { body: { id: 'OTHER', status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'C', status: 'COMPLETED', amount: { value: '414.00', currency_code: 'USD' } }] } }] } } })
    await rejects(handleVerify(fakeDeps(s, f.f), USER, { order_id: OID, provider: 'paypal', params: { token: 'OTHER' } }), 'PAYMENT_NOT_FOUND')
    expect(s.paid).toHaveLength(0)
  })
  it("another user cannot verify (or probe) someone else's order", async () => {
    const s = setup(); pay(s)
    await rejects(handleVerify(fakeDeps(s, scriptedFetch(paypalRoutes).f), { id: 'mallory' }, { order_id: OID, provider: 'paypal', params: {} }), 'ORDER_NOT_FOUND')
  })
  it('is idempotent once the order is paid', async () => {
    const s = setup({ payment_status: 'paid', status: 'order_placed' })
    const f = scriptedFetch({}); const d = fakeDeps(s, f.f)
    expect((await handleVerify(d, USER, { order_id: OID, provider: 'paypal', params: { token: 'PP-1' } })).status).toBe('paid')
    expect(f.calls).toHaveLength(0); expect(d.notified).toHaveLength(0)
  })
  it('does not send a second confirmation email on replay', async () => {
    const s = setup(); pay(s); s.markPaidResult = { already_paid: true, status: 'order_placed' }
    const f = scriptedFetch({ ...paypalRoutes, 'GET /v2/checkout/orders/PP-1': { body: { id: 'PP-1', status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value: '414.00', currency_code: 'USD' } }] } }] } } })
    const d = fakeDeps(s, f.f)
    expect((await handleVerify(d, USER, { order_id: OID, provider: 'paypal', params: { token: 'PP-1' } })).status).toBe('paid')
    expect(d.notified).toHaveLength(0)
  })
  it('surfaces an amount mismatch from the database instead of marking paid', async () => {
    const s = setup(); pay(s); s.markPaidError = new HttpError(409, 'AMOUNT_MISMATCH')
    const f = scriptedFetch({ ...paypalRoutes, 'GET /v2/checkout/orders/PP-1': { body: { id: 'PP-1', status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value: '1.00', currency_code: 'USD' } }] } }] } } })
    await rejects(handleVerify(fakeDeps(s, f.f), USER, { order_id: OID, provider: 'paypal', params: { token: 'PP-1' } }), 'AMOUNT_MISMATCH')
  })
  it('reports a queued refund when payment arrives after the order expired and stock is gone', async () => {
    const s = setup(); pay(s); s.markPaidResult = { refund_queued: true, status: 'refund_pending' }
    const f = scriptedFetch({ ...paypalRoutes, 'GET /v2/checkout/orders/PP-1': { body: { id: 'PP-1', status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value: '414.00', currency_code: 'USD' } }] } }] } } })
    const d = fakeDeps(s, f.f)
    expect((await handleVerify(d, USER, { order_id: OID, provider: 'paypal', params: { token: 'PP-1' } })).status).toBe('refund_pending')
    expect(d.notified).toHaveLength(0)
  })

  const esewaData = (o: Record<string, string>, secret = SECRET) => {
    const signed = 'transaction_code,status,total_amount,transaction_uuid,product_code'
    const full = { transaction_code: '000AF', status: 'COMPLETE', total_amount: '55062.00', transaction_uuid: 'NHB-1-ab12', product_code: 'EPAYTEST', signed_field_names: signed, ...o } as Record<string, string>
    full.signature = createHmac('sha256', secret).update(signed.split(',').map((k) => `${k}=${full[k]}`).join(',')).digest('base64')
    return btoa(JSON.stringify(full))
  }
  it('eSewa: confirms with the status API, not just the signed redirect', async () => {
    const s = setup(); pay(s, { provider: 'esewa', reference: 'NHB-1-ab12', amount: 55062, currency: 'NPR' })
    const f = scriptedFetch({ 'GET /api/epay/transaction/status/': { body: { status: 'COMPLETE', ref_id: '0001AF', total_amount: 55062, transaction_uuid: 'NHB-1-ab12' } } })
    const r = await handleVerify(fakeDeps(s, f.f), USER, { order_id: OID, provider: 'esewa', params: { data: esewaData({}) } })
    expect(r.status).toBe('paid')
    expect(f.calls[0].url).toContain('total_amount=55062.00')
    expect(s.paid[0]).toMatchObject({ reference: 'NHB-1-ab12', txn: '0001AF', amount: 55062, currency: 'NPR' })
  })
  it('eSewa: a forged or wrongly-signed redirect never reaches the provider or the database', async () => {
    const s = setup(); pay(s, { provider: 'esewa', reference: 'NHB-1-ab12', amount: 55062, currency: 'NPR' })
    const f = scriptedFetch({})
    const r = await handleVerify(fakeDeps(s, f.f), USER, { order_id: OID, provider: 'esewa', params: { data: esewaData({}, 'attacker-secret') } })
    expect(r.status).toBe('failed'); expect(s.paid).toHaveLength(0); expect(f.calls).toHaveLength(0)
  })
  it('eSewa: signed "COMPLETE" is still rejected when the status API says otherwise', async () => {
    const s = setup(); pay(s, { provider: 'esewa', reference: 'NHB-1-ab12', amount: 55062, currency: 'NPR' })
    const f = scriptedFetch({ 'GET /api/epay/transaction/status/': { body: { status: 'PENDING' } } })
    expect((await handleVerify(fakeDeps(s, f.f), USER, { order_id: OID, provider: 'esewa', params: { data: esewaData({}) } })).status).toBe('pending')
    expect(s.paid).toHaveLength(0)
  })
  it('eSewa: the failure redirect cancels pending attempts', async () => {
    const s = setup(); pay(s, { provider: 'esewa', reference: 'NHB-1-ab12', amount: 55062, currency: 'NPR' })
    expect((await handleVerify(fakeDeps(s, scriptedFetch({}).f), USER, { order_id: OID, provider: 'esewa', params: { cancelled: '1' } })).status).toBe('canceled')
    expect(s.attempts).toEqual([{ reference: 'NHB-1-ab12', status: 'canceled' }])
  })
  it('Khalti: only "Completed" from the lookup API marks paid, using paisa -> NPR', async () => {
    const s = setup(); pay(s, { provider: 'khalti', reference: 'PIDX1', amount: 55062, currency: 'NPR' })
    const done = scriptedFetch({ 'POST /epayment/lookup/': { body: { status: 'Completed', total_amount: 5506200, transaction_id: 'TXN9' } } })
    expect((await handleVerify(fakeDeps(s, done.f), USER, { order_id: OID, provider: 'khalti', params: { pidx: 'PIDX1', status: 'Completed' } })).status).toBe('paid')
    expect(s.paid[0]).toMatchObject({ amount: 55062, currency: 'NPR', txn: 'TXN9' })
    // the redirect claims Completed but the lookup disagrees
    const s2 = setup(); pay(s2, { provider: 'khalti', reference: 'PIDX1', amount: 55062, currency: 'NPR' })
    const lie = scriptedFetch({ 'POST /epayment/lookup/': { body: { status: 'Pending' } } })
    expect((await handleVerify(fakeDeps(s2, lie.f), USER, { order_id: OID, provider: 'khalti', params: { pidx: 'PIDX1', status: 'Completed' } })).status).toBe('pending')
    expect(s2.paid).toHaveLength(0)
  })
  it('Khalti: user cancel and expiry are recorded, not paid', async () => {
    const s = setup(); pay(s, { provider: 'khalti', reference: 'PIDX1', amount: 55062, currency: 'NPR' })
    const c = scriptedFetch({ 'POST /epayment/lookup/': { body: { status: 'User canceled' } } })
    expect((await handleVerify(fakeDeps(s, c.f), USER, { order_id: OID, provider: 'khalti', params: { pidx: 'PIDX1' } })).status).toBe('canceled')
    const e = scriptedFetch({ 'POST /epayment/lookup/': { body: { status: 'Expired' } } })
    expect((await handleVerify(fakeDeps(s, e.f), USER, { order_id: OID, provider: 'khalti', params: { pidx: 'PIDX1' } })).status).toBe('failed')
    expect(s.paid).toHaveLength(0)
  })
})

describe('coupon codes at checkout', () => {
  it('passes the coupon code to the database and never sends a price', async () => {
    const s = fakeStore()
    await handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, { ...PLACE_BODY('cod'), coupon: '  save10 ' })
    expect(s.createdWith).toMatchObject({ coupon: 'save10' })
    expect(JSON.stringify(s.createdWith)).not.toMatch(/price|amount|total/i)
  })
  it('treats an empty coupon as no coupon', async () => {
    const s = fakeStore()
    await handlePlace(fakeDeps(s, scriptedFetch({}).f), USER, { ...PLACE_BODY('cod'), coupon: '   ' })
    expect((s.createdWith as { coupon?: string }).coupon).toBeUndefined()
  })
})

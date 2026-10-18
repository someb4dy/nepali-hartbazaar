import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { decodeEsewaData, signEsewa, verifyEsewaCallback } from '../providers/esewa.ts'
import { toPaisa, fixed2, toNpr } from '../money.ts'
import { renderEmail, sendEmail, esc } from '../email.ts'
import { mkEnv } from './fakes.ts'

const SECRET = '8gBm/:&EnhH.1/q'
const b64 = (o: unknown) => btoa(JSON.stringify(o))

describe('eSewa signing', () => {
  it('matches an independent HMAC-SHA256 implementation', async () => {
    const fields = { total_amount: '100', transaction_uuid: '11-201-13', product_code: 'EPAYTEST' }
    const msg = 'total_amount=100,transaction_uuid=11-201-13,product_code=EPAYTEST'
    expect(await signEsewa(SECRET, fields, 'total_amount,transaction_uuid,product_code')).toBe(createHmac('sha256', SECRET).update(msg).digest('base64'))
  })
  it('accepts a correctly signed callback and rejects a tampered one', async () => {
    const d = { transaction_code: '000AF', status: 'COMPLETE', total_amount: '1396.50', transaction_uuid: 'NHB-1-ab12', product_code: 'EPAYTEST', signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code' } as Record<string, string>
    const sig = createHmac('sha256', SECRET).update('transaction_code=000AF,status=COMPLETE,total_amount=1396.50,transaction_uuid=NHB-1-ab12,product_code=EPAYTEST').digest('base64')
    expect(await verifyEsewaCallback(SECRET, { ...d, signature: sig })).toBe(true)
    expect(await verifyEsewaCallback(SECRET, { ...d, total_amount: '1.00', signature: sig })).toBe(false)
    expect(await verifyEsewaCallback('wrong-secret', { ...d, signature: sig })).toBe(false)
    expect(await verifyEsewaCallback(SECRET, { ...d })).toBe(false)
  })
  it('decodes callback data and survives garbage', () => {
    expect(decodeEsewaData(b64({ status: 'COMPLETE' }))?.status).toBe('COMPLETE')
    expect(decodeEsewaData('%%%not-base64')).toBeNull()
  })
})

describe('money helpers', () => {
  it('converts and formats without float drift', () => {
    expect(toNpr(10.5, 133)).toBe(1396.5)
    expect(fixed2(1396.5)).toBe('1396.50')
    expect(toPaisa(1396.5)).toBe(139650)
    expect(toPaisa(0.1 + 0.2)).toBe(30)
  })
})

describe('emails', () => {
  const base = { order_number: 'NHB-1', total: 414, currency: 'USD', siteUrl: 'https://shop.test', orderId: 'o1' }
  it('escapes customer-controlled text', () => {
    const m = renderEmail('order_paid', { ...base, items: [{ name: '<script>alert(1)</script>', variant: null, qty: 1, unit: 5 }] })
    expect(m.html).not.toContain('<script>')
    expect(m.html).toContain('&lt;script&gt;')
    expect(esc(`"'&`)).toBe('&quot;&#39;&amp;')
  })
  it('never links a non-http tracking url', () => {
    expect(renderEmail('order_shipped', { ...base, tracking_url: 'javascript:alert(1)', tracking_number: 'T1' }).text).not.toContain('javascript:')
    expect(renderEmail('order_shipped', { ...base, tracking_url: 'https://carrier.test/t/1' }).text).toContain('https://carrier.test/t/1')
  })
  it('is skipped, not faked, when no provider is configured', async () => {
    const r = await sendEmail(mkEnv(), (() => { throw new Error('must not call network') }) as unknown as typeof fetch, 'a@b.co', { subject: 's', html: 'h', text: 't' })
    expect(r.status).toBe('skipped')
  })
  it('reports provider failures', async () => {
    const f = (async () => new Response('no', { status: 500 })) as typeof fetch
    expect((await sendEmail(mkEnv({ RESEND_API_KEY: 'k', EMAIL_FROM: 'x@y.z' }), f, 'a@b.co', { subject: 's', html: 'h', text: 't' })).status).toBe('failed')
  })
})

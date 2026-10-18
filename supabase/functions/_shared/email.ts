import type { Env } from './types.ts'
import { usd } from './money.ts'

export type EmailTemplate = 'order_paid' | 'order_shipped' | 'order_delivered' | 'request_decided' | 'refund_completed'
export interface EmailData {
  order_number: string; total: number; currency: string; siteUrl: string; orderId: string
  items?: { name: string; variant: string | null; qty: number; unit: number }[]
  carrier?: string | null; tracking_number?: string | null; tracking_url?: string | null
  note?: string | null; approved?: boolean; requestType?: string; refundAmount?: number
}

export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
/** Only http(s) links are ever put into an email. */
const safeUrl = (u: string | null | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u : null)

export function renderEmail(t: EmailTemplate, d: EmailData): { subject: string; html: string; text: string } {
  const link = `${d.siteUrl}/orders/${d.orderId}`
  const lines: string[] = []
  let subject = ''
  let headline = ''
  switch (t) {
    case 'order_paid':
      subject = `Order ${d.order_number} confirmed`; headline = 'Thank you, your order is confirmed.'
      for (const i of d.items ?? []) lines.push(`${i.qty} x ${i.name}${i.variant ? ` (${i.variant})` : ''} - ${usd(i.unit * i.qty)}`)
      lines.push(`Total: ${usd(d.total)} ${d.currency}`)
      break
    case 'order_shipped':
      subject = `Order ${d.order_number} has shipped`; headline = 'Your order is on its way.'
      if (d.carrier) lines.push(`Carrier: ${d.carrier}`)
      if (d.tracking_number) lines.push(`Tracking number: ${d.tracking_number}`)
      if (safeUrl(d.tracking_url)) lines.push(`Track it: ${d.tracking_url}`)
      break
    case 'order_delivered':
      subject = `Order ${d.order_number} was delivered`; headline = 'Your order has been delivered.'
      lines.push('If anything is not as expected, you can request an exchange from your order page within 7 days.')
      break
    case 'request_decided':
      subject = `Update on your ${d.requestType ?? 'request'} for order ${d.order_number}`
      headline = d.approved ? 'Your request was approved.' : 'Your request was not approved.'
      if (d.note) lines.push(`Note from our team: ${d.note}`)
      if (d.approved && d.refundAmount) lines.push(`Refund of ${usd(d.refundAmount)} will be issued through the original payment method once the payment provider confirms it.`)
      break
    case 'refund_completed':
      subject = `Refund issued for order ${d.order_number}`; headline = 'Your refund has been issued.'
      lines.push(`Amount: ${usd(d.refundAmount ?? 0)}. It may take several business days to appear, depending on your bank or wallet.`)
      break
  }
  const text = [headline, '', ...lines, '', `View your order: ${link}`, '', 'Nepali HartBazaar - Crafted in Nepal. Cherished Worldwide.'].join('\n')
  const html = `<div style="font-family:Georgia,serif;max-width:560px;margin:auto;color:#33261a">
<h1 style="color:#4f1621;font-size:24px">${esc(headline)}</h1>
<p style="font-family:Arial,sans-serif;font-size:14px;color:#5e4630">Order <strong>${esc(d.order_number)}</strong></p>
${lines.map((l) => `<p style="font-family:Arial,sans-serif;font-size:14px;margin:6px 0">${esc(l)}</p>`).join('\n')}
<p><a href="${esc(link)}" style="display:inline-block;background:#641c2a;color:#fdfaf4;padding:10px 20px;text-decoration:none;font-family:Arial,sans-serif;font-size:14px">View your order</a></p>
<p style="font-family:Arial,sans-serif;font-size:12px;color:#8a6a4d">Nepali HartBazaar - Crafted in Nepal. Cherished Worldwide.</p></div>`
  return { subject, html, text }
}

export type SendResult = { status: 'sent' } | { status: 'skipped'; reason: string } | { status: 'failed'; error: string }

/** Sends through Resend. Without RESEND_API_KEY nothing is sent and the notification is recorded as skipped. */
export async function sendEmail(env: Env, f: typeof fetch, to: string, m: { subject: string; html: string; text: string }): Promise<SendResult> {
  const key = env.get('RESEND_API_KEY'); const from = env.get('EMAIL_FROM')
  if (!key || !from) return { status: 'skipped', reason: 'Email provider not configured' }
  try {
    const res = await f('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject: m.subject, html: m.html, text: m.text }),
    })
    if (!res.ok) return { status: 'failed', error: `Resend responded ${res.status}` }
    return { status: 'sent' }
  } catch (e) { return { status: 'failed', error: e instanceof Error ? e.message : 'network error' } }
}

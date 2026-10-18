export type Provider = 'paypal' | 'esewa' | 'khalti'
export const PROVIDERS: Provider[] = ['paypal', 'esewa', 'khalti']

export type NextAction =
  | { type: 'redirect'; url: string }
  | { type: 'form'; url: string; fields: Record<string, string> }

/** What the customer's order is paid with: COD, or an online provider (possibly only a deposit). */
export type PlaceProvider = Provider | 'cod'

export interface OrderRow {
  id: string; order_number: string; user_id: string; email: string
  status: string; payment_status: string; total: number; currency: string; payment_expires_at: string | null
  /** amount to pay online now (USD); the rest is cod_balance, collected on delivery */
  online_due: number; cod_balance: number
}
export interface CodSettings { enabled: boolean; max_total_usd: number; max_total_npr: number; deposit_pct: number }
export interface PaymentPlan { ok: boolean; code?: string; mode?: 'cod' | 'prepaid' | 'deposit'; online_due: number; cod_balance: number }
export interface PaymentRow {
  id: string; order_id: string; provider: Provider; provider_reference: string
  provider_transaction_id?: string | null; status: string; amount: number; currency: string
}
export interface OrderSummary {
  id: string; order_number: string; status: string; payment_status: string; total: number; currency: string
  subtotal?: number; shipping_cost?: number; tax_amount?: number
}

/** Result of asking a provider what happened to a payment. Only 'paid' ever results from the provider's own API. */
export type Outcome =
  | { kind: 'paid'; reference: string; txn: string; amount: number; currency: string; raw: unknown }
  | { kind: 'pending'; reference?: string }
  | { kind: 'failed'; reference?: string; raw?: unknown }
  | { kind: 'canceled'; reference?: string; raw?: unknown }

export interface Env { get(name: string): string | undefined }

export interface InitiateInput {
  order: OrderRow; siteUrl: string; attempt: string; fxRate: number
}
export interface Initiated { reference: string; amount: number; currency: string; fxRate: number | null; next: NextAction }

export interface VerifyInput {
  order: OrderRow; params: Record<string, string>; pending: PaymentRow[]; cancelled: boolean
}

export interface Adapter {
  provider: Provider
  /** true only when every credential this provider needs is present */
  configured(env: Env): boolean
  /** true when the provider charges NPR rather than USD */
  usesNpr: boolean
  initiate(env: Env, f: typeof fetch, i: InitiateInput): Promise<Initiated>
  verify(env: Env, f: typeof fetch, v: VerifyInput): Promise<Outcome>
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) { super(message ?? code) }
}

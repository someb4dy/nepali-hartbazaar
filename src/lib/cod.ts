// Cash on delivery rules, mirrored from the database (set_order_payment_plan). The server decides for real;
// this only shows the customer the right options and amounts before they pay.
export interface CodRules { enabled: boolean; cod_limit_usd: number; cod_limit_npr: number; deposit_pct: number }

export interface CodPlan {
  /** COD is allowed for this order total */
  eligible: boolean
  /** shipping + deposit_pct of the total: what an over-limit order pays online now */
  deposit: number
  /** the rest, paid in cash on delivery, for over-limit orders */
  balanceAfterDeposit: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Under the USD limit AND under the NPR limit (stricter of the two; NPR 6000 is about $45 at 133). */
export function codPlan(total: number, shipping: number, usdToNpr: number, rules: CodRules): CodPlan {
  const eligible = total < rules.cod_limit_usd && (usdToNpr <= 0 || total * usdToNpr < rules.cod_limit_npr)
  const deposit = Math.min(total, round2(shipping + (total * rules.deposit_pct) / 100))
  return { eligible, deposit: round2(deposit), balanceAfterDeposit: round2(total - deposit) }
}

import { describe, expect, it } from 'vitest'
import { codPlan, type CodRules } from './cod'

const rules: CodRules = { enabled: true, cod_limit_usd: 50, cod_limit_npr: 6000, deposit_pct: 10 }

describe('codPlan', () => {
  it('allows COD for small orders', () => {
    expect(codPlan(40, 10, 133, rules).eligible).toBe(true)
  })
  it('is strictly under $50', () => {
    expect(codPlan(49.99, 0, 0, rules).eligible).toBe(true)
    expect(codPlan(50, 0, 0, rules).eligible).toBe(false)
  })
  it('also applies the NPR 6000 limit when a rate is known', () => {
    // $46 x 133 = NPR 6118, over NPR 6000
    expect(codPlan(46, 0, 133, rules).eligible).toBe(false)
    expect(codPlan(44, 0, 133, rules).eligible).toBe(true)
  })
  it('asks shipping plus 10% upfront above the limit', () => {
    const p = codPlan(110, 10, 133, rules)
    expect(p.eligible).toBe(false)
    expect(p.deposit).toBe(21)
    expect(p.balanceAfterDeposit).toBe(89)
  })
  it('never asks for more than the total', () => {
    expect(codPlan(55, 80, 133, rules).deposit).toBe(55)
  })
})

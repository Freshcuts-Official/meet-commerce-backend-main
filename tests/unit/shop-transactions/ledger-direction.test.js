import { describe, expect, it } from 'vitest'
import { directionOf, directionSql } from '../../../src/modules/shop-transactions/ledger-direction.js'

describe('ledger direction', () => {
  it('sales are money in; commission, rider cost, refunds and payouts are money out', () => {
    expect(['ORDER_REVENUE', 'DELIVERY_FEE'].map(directionOf)).toEqual(['CREDIT', 'CREDIT'])
    for (const type of ['PLATFORM_COMMISSION', 'RIDER_COST', 'REFUND', 'PAYOUT', 'COUPON_DISCOUNT']) {
      expect(directionOf(type)).toBe('DEBIT')
      expect(directionSql()).toContain(`'${type}'`)
    }
  })
})

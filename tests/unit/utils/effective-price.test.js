import { describe, expect, it } from 'vitest'
import { resolveShopPrice, salePriceProblem } from '../../../src/utils/effectivePrice.js'
import { PRICE_CASES } from './effective-price.cases.js'

describe('resolveShopPrice', () => {
  it.each(PRICE_CASES)('%s', (_name, shopPrice, shopSalePrice, catalogPrice, catalogSalePrice, list, sale) => {
    expect(resolveShopPrice({ shopPrice, shopSalePrice, catalogPrice, catalogSalePrice })).toEqual({
      list,
      sale,
      effective: sale ?? list,
    })
  })
})

describe('salePriceProblem', () => {
  it('accepts no sale and a lower sale, rejects equal or higher', () => {
    expect(salePriceProblem('300.00', null)).toBeNull()
    expect(salePriceProblem('300.00', 250)).toBeNull()
    expect(salePriceProblem('100.00', '95.00')).toBeNull()
    expect(salePriceProblem('300.00', 300)).toMatch(/lower than the price/)
    expect(salePriceProblem(300, 350)).toMatch(/lower than the price/)
  })
})

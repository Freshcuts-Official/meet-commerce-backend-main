import { describe, expect, it } from 'vitest'
import { createShopSchema, updateShopSchema } from '../../../src/modules/shops/shops.schema.js'

const input = {
  name: 'Kolkata', address_line1: '1 Rd', city: 'Kolkata', state: 'WB', pincode: '700 016', lat: 22.5, lng: 88.3,
}

describe('store forms with empty optional fields', () => {
  it('create accepts a blank email and cleans the PIN', () => {
    const { success, data } = createShopSchema.safeParse({ ...input, email: '', phone: ' ' })
    expect(success).toBe(true)
    expect(data.email).toBeUndefined()
    expect(data.pincode).toBe('700016')
  })

  it('update clears a field set to blank, and leaves missing ones alone', () => {
    const { data } = updateShopSchema.safeParse({ email: '' })
    expect(data.email).toBeNull()
    expect(data.phone).toBeUndefined()
  })

  it('still refuses a wrong email or PIN', () => {
    expect(createShopSchema.safeParse({ ...input, email: 'nope' }).success).toBe(false)
    expect(createShopSchema.safeParse({ ...input, pincode: '12' }).success).toBe(false)
  })
})

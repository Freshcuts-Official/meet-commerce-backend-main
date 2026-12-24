// Real AJV options from src/app.js: a partial update must not reset the
// fields it leaves out, and null must clear an optional price, not become 0.
import Fastify from 'fastify'
import { describe, expect, it } from 'vitest'
import { createProductSchema, updateProductSchema } from '../../../src/modules/products/products.schema.js'

async function run(schema, body) {
  const app = Fastify({ ajv: { customOptions: { removeAdditional: 'all', useDefaults: true, coerceTypes: 'array' } } })
  app.post('/', { schema: { body: schema.body } }, async (request) => request.body)
  const res = await app.inject({ method: 'POST', url: '/', payload: body })
  await app.close()
  return { ok: res.statusCode === 200, data: res.json() }
}
const FAMILY = '11111111-1111-4111-8111-111111111111'

describe('updateProductSchema', () => {
  it('leaves a family-only update exactly as sent', async () => {
    const body = { productFamilyId: FAMILY, optionLabel: '500 g' }
    expect(await run(updateProductSchema, body)).toEqual({ ok: true, data: body })
  })

  it('keeps null for cleared prices and limits instead of turning it into 0', async () => {
    const body = { salePrice: null, costPrice: null, wholesalePrice: null, maxOrderQty: null, displayDeliveryMinutes: null, thumbnailUrl: null, productFamilyId: null }
    expect(await run(updateProductSchema, body)).toEqual({ ok: true, data: body })
  })

  it('rejects a zero price', async () => {
    expect((await run(updateProductSchema, { price: 0 })).ok).toBe(false)
  })
})

describe('createProductSchema', () => {
  const base = { name: 'Chicken', price: 300, categoryId: FAMILY }
  it('requires a real price and accepts "no sale"', async () => {
    expect((await run(createProductSchema, { ...base, price: 0 })).ok).toBe(false)
    const { ok, data } = await run(createProductSchema, { ...base, salePrice: null })
    expect(ok).toBe(true)
    expect(data.salePrice).toBeNull()
  })
})

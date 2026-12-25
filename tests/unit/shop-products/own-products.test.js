import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ query: vi.fn(), getClient: vi.fn() }))
vi.mock('../../../src/config/database.js', () => db)
vi.mock('../../../src/config/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../../../src/config/env.js', () => ({ env: { MULTI_VENDOR_PRODUCT_APPROVAL: false } }))
vi.mock('../../../src/utils/audit-log.js', () => ({ emit: vi.fn(), emitInTx: vi.fn() }))
vi.mock('../../../src/utils/cache.js', () => ({ cacheDeletePattern: vi.fn(), cacheGet: vi.fn(), cacheSet: vi.fn() }))
vi.mock('../../../src/utils/catalogCaches.js', () => ({ clearCatalogListCaches: vi.fn() }))

const { OwnProductsService } = await import('../../../src/modules/shop-products/own-products.service.js')
const { ALL_PRODUCTS, buildCustomerVisibilitySnippet } = await import('../../../src/modules/products/products.repository.js')

const client = { query: vi.fn(), release: vi.fn() }
let products
let service
beforeEach(() => {
  vi.clearAllMocks()
  db.query.mockResolvedValue({ rows: [] })
  db.getClient.mockResolvedValue(client)
  client.query.mockResolvedValue({ rows: [{ id: 'sp1' }] })
  products = { repo: { create: vi.fn(async () => ({ id: 'p1' })) }, update: vi.fn(async () => ({ success: true })), delete: vi.fn() }
  service = new OwnProductsService({ productsService: products, shopProducts: { applyStockChange: vi.fn() } })
})

describe('OwnProductsService', () => {
  it('always records the store as owner and drops what a store may not set', async () => {
    await service.create('A', { name: 'X', price: 10, stock: 3, ownerShopId: 'B', ratingCount: 99, productFamilyId: 'f', sku: 's' }, {})
    const [saved] = products.repo.create.mock.calls[0]
    expect(saved.ownerShopId).toBe('A')
    for (const key of ['ratingCount', 'productFamilyId', 'sku', 'stock']) expect(saved).not.toHaveProperty(key)
    expect(client.query.mock.calls.at(-1)[0]).toBe('COMMIT')
  })

  it("does not touch a product the store does not own", async () => {
    expect((await service.update('A', 'p', { name: 'hack' }, {})).code).toBe('OWN_PRODUCT_NOT_FOUND')
    expect((await service.remove('A', 'p', {})).code).toBe('OWN_PRODUCT_NOT_FOUND')
    expect(products.update).not.toHaveBeenCalled()
    expect(products.delete).not.toHaveBeenCalled()
  })

  it('never deletes photo files on edit: they may be shared with HQ', async () => {
    db.query.mockResolvedValue({ rows: [{ id: 'p' }] })
    await service.update('A', 'p', { images: [] }, {})
    expect(products.update.mock.calls[0][4]).toEqual({ keepPhotoFiles: true })
  })
})

describe('who sees store products', () => {
  const sql = (scope) => { const params = []; return [buildCustomerVisibilitySnippet(scope, params, 1).sql, params] }
  it('hides them unless asked for', () => {
    expect(sql(null)[0]).toBe('AND p.owner_shop_id IS NULL')
    expect(sql(undefined)[0]).toBe('AND p.owner_shop_id IS NULL')
    expect(sql({ ownerShopId: 'A' })).toEqual(['AND (p.owner_shop_id IS NULL OR p.owner_shop_id = $1)', ['A']])
    expect(sql(ALL_PRODUCTS)[0]).toBe('')
  })
  it('customers go by what their store lists, and only active products', () => {
    expect(sql(['A'])[0]).toMatch(/p\.is_active = true AND EXISTS[\s\S]*shop_products/)
  })
})

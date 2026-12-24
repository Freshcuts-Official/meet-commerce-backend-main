import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/utils/cache.js', () => ({ cacheGet: vi.fn(), cacheSet: vi.fn(), cacheDeletePattern: vi.fn() }))
vi.mock('../../../src/utils/activityLogger.js', () => ({ logAdminActivity: vi.fn() }))
const destroy = vi.fn(async () => ({}))
vi.mock('../../../src/config/cloudinary.js', async (original) => ({
  ...(await original()),
  cloudinary: { uploader: { destroy: (...args) => destroy(...args) } },
}))
const { ProductsService } = await import('../../../src/modules/products/products.service.js')

const existing = { id: 'p1', name: 'Chicken', price: '300.00', sale_price: '250.00', product_family_id: 'f1' }
let repo
let service
beforeEach(() => {
  repo = {
    findById: vi.fn(async () => existing),
    create: vi.fn(async (d) => ({ id: 'p1', ...d })),
    update: vi.fn(async (_id, d) => ({ ...existing, ...d })),
    clearOtherDefaultOptions: vi.fn(),
  }
  service = new ProductsService(repo, { allocationService: {} })
})

describe('ProductsService price rules', () => {
  it('rejects a sale price that is not below the price', async () => {
    expect(await service.create({ name: 'x', price: 300, salePrice: 300 })).toMatchObject({ success: false, code: 'SALE_PRICE_INVALID' })
    expect(await service.update('p1', { salePrice: 310 })).toMatchObject({ success: false, code: 'SALE_PRICE_INVALID' })
    expect(await service.update('p1', { price: 200 })).toMatchObject({ success: false, code: 'SALE_PRICE_INVALID' })
    expect(repo.create).not.toHaveBeenCalled()
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('clears a sale with null, and treats 0 as no sale', async () => {
    await service.update('p1', { salePrice: null })
    await service.update('p1', { salePrice: 0 })
    expect(repo.update.mock.calls.map(([, d]) => d.salePrice)).toEqual([null, null])
  })

  it('does not re-check prices when an edit does not touch them', async () => {
    repo.findById.mockResolvedValue({ ...existing, sale_price: '400.00' })
    expect((await service.update('p1', { optionLabel: '1 kg' })).success).toBe(true)
  })

  it('keeps one default option per family', async () => {
    await service.update('p1', { isDefaultOption: true })
    expect(repo.clearOtherDefaultOptions).toHaveBeenCalledWith('f1', 'p1')
  })
})

describe('ProductsService photo cleanup', () => {
  const RAW = 'https://res.cloudinary.com/x/image/upload/v1/products/a.jpg'
  const DELIVERED = 'https://res.cloudinary.com/x/image/upload/f_auto,q_auto,dpr_auto/v1/products/a'
  const OTHER = 'https://res.cloudinary.com/x/image/upload/v1/products/b.jpg'

  it('keeps a photo that is saved back under its delivery address', async () => {
    destroy.mockClear()
    repo.findById.mockResolvedValue({ ...existing, images: [RAW, OTHER], thumbnail_url: RAW })
    await service.update('p1', { images: [DELIVERED], thumbnailUrl: DELIVERED })
    expect(destroy.mock.calls).toEqual([['products/b']])
  })
})

// Who may add, change or reset whom, and what happens to an existing email.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/middlewares/shop-scope.js', () => ({ invalidateStaffActiveCache: vi.fn() }))
vi.mock('../../../src/utils/audit-log.js', () => ({ emit: vi.fn(), emitInTx: vi.fn() }))
vi.mock('../../../src/config/database.js', () => ({
  query: vi.fn(),
  getClient: vi.fn(async () => ({ query: vi.fn(async () => ({ rows: [] })), release: vi.fn() })),
}))

import { ShopStaffService } from '../../../src/modules/shop-staff/shop-staff.service.js'
import { ShopStaffController } from '../../../src/modules/shop-staff/shop-staff.controller.js'

const HQ = { actorUserId: 'hq', actorPlatformRole: 'SUPER_ADMIN' }
const STORE = { actorUserId: 'boss', actorRole: 'SHOP_ADMIN' }
const input = { shop_id: 'A', email: 'a@x.in', name: 'A', role: 'SHOP_STAFF' }

let repo
let service
beforeEach(() => {
  repo = {
    countActiveByShop: vi.fn(async () => 0),
    countActiveByUser: vi.fn(async () => 0),
    findUserByEmailCI: vi.fn(async () => ({ id: 'u', role: 'ADMIN', platform_role: null })),
    findByUserAndShopAny: vi.fn(async () => null),
    reattachWithClient: vi.fn(async (_c, row) => ({ id: 'st', ...row })),
    resetPasswordTx: vi.fn(),
    findById: vi.fn(async () => ({ id: 'st', user_id: 'u', shop_id: 'A', role: 'SHOP_ADMIN' })),
    update: vi.fn(async (_id, _shop, data) => ({ id: 'st', user_id: 'u', shop_id: 'A', ...data })),
    endUserSessions: vi.fn(),
    isHqUser: vi.fn(async () => false),
  }
  service = new ShopStaffService(repo)
})

describe('adding someone whose email exists', () => {
  it('revives a removed person with a fresh password', async () => {
    repo.findByUserAndShopAny.mockResolvedValue({ id: 'st', deleted_at: new Date() })
    const { success, data } = await service.create(input, HQ)
    expect(success).toBe(true)
    expect(data.temp_password).toHaveLength(12)
  })

  it('keeps the password of someone working at another store', async () => {
    repo.countActiveByUser.mockResolvedValue(1)
    const { data } = await service.create(input, HQ)
    expect(data.temp_password).toBeUndefined()
    expect(repo.resetPasswordTx).not.toHaveBeenCalled()
  })

  it.each([
    ['an HQ account', { id: 'u', role: 'ADMIN', platform_role: 'ADMIN' }],
    ['a customer', { id: 'u', role: 'CUSTOMER', platform_role: null }],
  ])('never takes over %s', async (_name, user) => {
    repo.findUserByEmailCI.mockResolvedValue(user)
    await expect(service.create(input, HQ)).rejects.toMatchObject({ code: 'EMAIL_TAKEN' })
  })

  it("a store cannot pull in another store's staff", async () => {
    repo.countActiveByUser.mockResolvedValue(1)
    await expect(service.create(input, STORE)).rejects.toMatchObject({ code: 'EMAIL_TAKEN' })
  })
})

describe('changing access', () => {
  it('a new role replaces the old permissions and ends the session', async () => {
    await service.update('st', { role: 'SHOP_VIEWER' }, 'A', HQ)
    const { permissions } = repo.update.mock.calls[0][2]
    expect(permissions).not.toContain('shop_staff.create')
    expect(permissions.length).toBeGreaterThan(0)
    expect(repo.endUserSessions).toHaveBeenCalledWith('u')
  })

  it('a store admin cannot change, remove or reset another store admin', async () => {
    const denied = { statusCode: 403 }
    await expect(service.update('st', { is_active: false }, 'A', STORE)).rejects.toMatchObject(denied)
    await expect(service.deactivate('st', 'A', STORE)).rejects.toMatchObject(denied)
    await expect(service.resetPassword('st', 'A', STORE)).rejects.toMatchObject(denied)
  })

  it('an HQ password is never reset from a store page', async () => {
    repo.isHqUser.mockResolvedValue(true)
    await expect(service.resetPassword('st', 'A', HQ)).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('which store a request is about', () => {
  const list = async (user, params, headers = {}) => {
    const svc = { list: vi.fn(async () => ({ staff: [] })) }
    const reply = { code: () => reply, send: () => reply }
    await new ShopStaffController(svc).list({ user, params, headers, query: {} }, reply)
    return svc.list.mock.calls[0][0]
  }
  it('is always the own store for a store login', async () => {
    expect(await list({ id: 'x', shopId: 'A' }, { shopId: 'B' }, { 'x-shop-id': 'B' })).toBe('A')
  })
  it('is the URL for HQ', async () => {
    expect(await list({ id: 'x', role: 'ADMIN' }, { shopId: 'B' }, { 'x-shop-id': 'C' })).toBe('B')
  })
})

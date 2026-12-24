import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('../../../src/config/database.js', () => db)
vi.mock('../../../src/utils/audit-log.js', () => ({ emit: vi.fn() }))

const { guardStoreRiders, guardStoreStatusChange, requireStorePermission } = await import('../../../src/middlewares/permission-check.js')
const { SHOP_ROLE_DEFAULT_PERMISSIONS } = await import('../../../src/utils/permissions.js')
const { AdminOrdersService } = await import('../../../src/modules/admin/orders/orders.service.js')

const store = (role) => ({ role: 'STORE_STAFF', shopId: 'A', shopRole: role, permissions: [...SHOP_ROLE_DEFAULT_PERMISSIONS[role]] })
const HQ = { role: 'ADMIN', platform_role: 'HQ_MANAGER' }
const run = async (guard, user, body = {}) => {
  const reply = { code: vi.fn(() => reply), send: vi.fn() }
  await guard({ user, body, shopId: user.shopId }, reply)
  return reply.code.mock.calls[0]?.[0] ?? 'ok'
}
beforeEach(() => db.query.mockReset())

describe('what each store role may do', () => {
  it.each([
    ['shop_orders.refund', ['ok', 403, 403]], ['shop_orders.cancel', ['ok', 403, 403]],
    ['shop_orders.assign_rider', ['ok', 403, 403]], ['shop_orders.update_status', ['ok', 'ok', 403]],
    ['shop_products.delete', ['ok', 403, 403]], ['shop_products.update', ['ok', 'ok', 403]], ['shop_orders.view', ['ok', 'ok', 'ok']],
  ])('%s: manager, staff, viewer', async (perm, expected) => {
    const got = []
    for (const role of ['SHOP_MANAGER', 'SHOP_STAFF', 'SHOP_VIEWER']) got.push(await run(requireStorePermission(perm), store(role)))
    expect(got).toEqual(expected)
  })

  it('does not change what HQ may do', async () => {
    expect(await run(requireStorePermission('shop_orders.refund'), HQ)).toBe('ok')
    expect(await run(guardStoreStatusChange, HQ, { status: 'CANCELLED' })).toBe('ok')
    expect(await run(guardStoreRiders, HQ, { riderId: 'x' })).toBe('ok')
  })

  it('staff cannot cancel by changing the status', async () => {
    expect(await run(guardStoreStatusChange, store('SHOP_STAFF'), { status: 'CANCELLED' })).toBe(403)
    expect(await run(guardStoreStatusChange, store('SHOP_STAFF'), { status: 'PACKED' })).toBe('ok')
  })

  it("only the store's own riders can be assigned, one by one or in bulk", async () => {
    db.query.mockResolvedValue({ rows: [{ rider_id: 'r1' }] })
    expect(await run(guardStoreRiders, store('SHOP_MANAGER'), { riderId: 'r1' })).toBe('ok')
    expect(await run(guardStoreRiders, store('SHOP_MANAGER'), { assignments: [{ riderId: 'r1' }, { riderId: 'r2' }] })).toBe(403)
  })
})

describe('order ownership', () => {
  const check = (order, shop) => () => AdminOrdersService.prototype._assertShopAccess(order, shop)
  it("refuses another store's order and an order with no store", () => {
    expect(check({ shop_id: 'B' }, 'A')).toThrow()
    expect(check({ shop_id: null }, 'A')).toThrow()
    expect(check({ shop_id: 'A' }, 'A')).not.toThrow()
    expect(check({ shop_id: 'B' }, null)).not.toThrow()
  })
})

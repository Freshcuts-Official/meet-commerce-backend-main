// Store staff are stored with the base role 'ADMIN'. Their login must never
// pass an HQ admin check, and may only enter routes that opt in to store use.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'

const db = vi.hoisted(() => ({ query: vi.fn(), pool: {}, getClient: vi.fn() }))
vi.mock('../../../src/config/database.js', () => db)
vi.mock('../../../src/utils/session.js', () => ({ isSessionActive: vi.fn(async () => true) }))

const { default: authPlugin } = await import('../../../src/plugins/auth.plugin.js')

let platformRole
async function build() {
  const app = Fastify()
  await app.register(authPlugin)
  const send = async (request) => ({ role: request.user.role })
  app.get('/admin', { preHandler: [app.authenticate, app.requireAdmin] }, send)
  app.get('/authorize', { preHandler: [app.authenticate, app.authorize(['ADMIN'])] }, send)
  app.route({ method: ['GET', 'POST'], url: '/store', preHandler: [app.authenticate, app.requireAdminOrStore], handler: send })
  await app.ready()
  return app
}
const hit = async (app, method, url, claims) => {
  const token = app.jwt.sign({ id: 'u1', role: 'ADMIN', ...claims })
  return (await app.inject({ method, url, headers: { authorization: `Bearer ${token}` } })).statusCode
}

beforeEach(() => {
  db.query.mockImplementation(async (sql) =>
    sql.startsWith('SELECT') ? { rows: [{ is_blocked: false, session_version: 1, platform_role: platformRole }] } : { rows: [] })
})

describe('store login vs HQ admin', () => {
  it('blocks store staff from admin routes, with or without a shop in the token', async () => {
    platformRole = null
    const app = await build()
    for (const claims of [{ shopId: 's1', shopRole: 'SHOP_ADMIN' }, {}, { platform_role: 'SUPER_ADMIN' }]) {
      expect(await hit(app, 'GET', '/admin', claims)).toBe(403)
      expect(await hit(app, 'GET', '/authorize', claims)).toBe(403)
    }
  })

  it('lets store staff into opted-in routes only with a shop; viewers cannot write', async () => {
    platformRole = null
    const app = await build()
    expect(await hit(app, 'POST', '/store', { shopId: 's1', shopRole: 'SHOP_STAFF' })).toBe(200)
    expect(await hit(app, 'GET', '/store', { shopId: 's1', shopRole: 'SHOP_VIEWER' })).toBe(200)
    expect(await hit(app, 'POST', '/store', { shopId: 's1', shopRole: 'SHOP_VIEWER' })).toBe(403)
    expect(await hit(app, 'GET', '/store', {})).toBe(403)
  })

  it('leaves HQ admins untouched', async () => {
    platformRole = 'SUPER_ADMIN'
    const app = await build()
    for (const url of ['/admin', '/authorize', '/store']) {
      expect(await hit(app, 'GET', url, { platform_role: 'SUPER_ADMIN' })).toBe(200)
    }
  })
})

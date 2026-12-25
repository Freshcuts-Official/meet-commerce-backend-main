// Installed app versions older than the doodle sections draw an unknown type as
// an empty grey banner, so the public manifest must hide them unless asked.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const databaseMock = vi.hoisted(() => ({ query: vi.fn() }))
const redisMock = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), del: vi.fn() }))
vi.mock('../../../src/config/database.js', () => databaseMock)
vi.mock('../../../src/config/redis.js', () => ({ redis: redisMock }))
vi.mock('../../../src/config/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import * as controllers from '../../../src/modules/themes/public.controller.js'

const { supportsDoodleSections, withoutDoodleSections } = controllers
const Controller = Object.values(controllers).find(
  (value) => typeof value === 'function' && value.prototype?.getSectionManifest
)

const stored = ['spacer', 'doodle_cuts', 'shop_to_door', 'text_header'].map((type, order) => ({
  id: `s${order}`,
  type,
  order,
  visible: true,
  config: {},
  merch_binding: null,
}))

const load = async (query) => {
  const controller = new Controller()
  controller._resolveThemeShopId = async () => null
  controller._resolveAllocatedShopIds = async () => []
  const reply = { code: vi.fn(), header: vi.fn() }
  const body = await controller.getSectionManifest(
    { query, params: { tabKey: 'all' }, headers: {} },
    reply
  )
  return body.data.sections.map((section) => section.type)
}

beforeEach(() => {
  vi.clearAllMocks()
  redisMock.get.mockResolvedValue(null)
  databaseMock.query.mockImplementation(async (sql) => ({
    rows: sql.includes('FROM theme_tabs')
      ? [{ id: 't1', store_key: 'zepto', key: 'all' }]
      : sql.includes('FROM section_manifests')
        ? stored
        : [],
  }))
})

describe('doodle sections in the public manifest', () => {
  it('are left out for an app that does not ask for them', async () => {
    expect(await load({})).toEqual(['spacer', 'text_header'])
  })

  it('are sent to an app that does', async () => {
    expect(await load({ features: 'doodle' })).toEqual(stored.map((section) => section.type))
  })

  it('are cached apart, so one app version never gets the other list', async () => {
    await load({})
    await load({ features: 'doodle' })
    const [plain, doodle] = redisMock.set.mock.calls.map(([key]) => key)
    expect(doodle).not.toBe(plain)
  })

  it('reads the ability from a list', () => {
    expect(supportsDoodleSections('video, doodle')).toBe(true)
    expect(supportsDoodleSections('doodles')).toBe(false)
    expect(supportsDoodleSections(undefined)).toBe(false)
    expect(withoutDoodleSections(stored)).toHaveLength(2)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/config/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../../src/config/database.js', () => ({ query: vi.fn() }))

const { OlaMapsService } = await import('../../../src/modules/ola-maps/ola-maps.service.js')

const service = () => {
  const svc = new OlaMapsService()
  svc._getApiKey = async () => 'secret-key'
  return svc
}
afterEach(() => vi.unstubAllGlobals())

describe('OlaMapsService.autocomplete', () => {
  it('returns only what the address box needs, never the key', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      predictions: [
        { place_id: 'p1', description: 'Park Street, Kolkata', structured_formatting: { main_text: 'Park Street', secondary_text: 'Kolkata' }, geometry: { location: { lat: 22.55, lng: 88.35 } } },
        { place_id: 'p2', description: 'No position' },
      ],
    })))
    vi.stubGlobal('fetch', fetch)
    const found = await service().autocomplete('park', 22.5, 88.3)
    expect(found).toEqual([{ id: 'p1', title: 'Park Street', subtitle: 'Kolkata', lat: 22.55, lng: 88.35 }])
    expect(String(fetch.mock.calls[0][0])).toContain('location=22.5%2C88.3')
  })

  it('is null, not empty, when the map service fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    expect(await service().autocomplete('park')).toBeNull()
  })
})

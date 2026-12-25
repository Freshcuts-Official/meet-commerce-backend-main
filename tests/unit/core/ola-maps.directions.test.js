import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/config/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../../src/config/database.js', () => ({ query: vi.fn() }))

const { OlaMapsService } = await import('../../../src/modules/ola-maps/ola-maps.service.js')

const directions = (legs) => {
  const svc = new OlaMapsService()
  svc._getApiKey = async () => 'secret-key'
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    status: 'SUCCESS',
    routes: [{ overview_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@', legs }],
  }))))
  return svc.directions(22.51, 88.36, 22.52, 88.37)
}
afterEach(() => vi.unstubAllGlobals())

describe('OlaMapsService.directions', () => {
  it('sends the turns with the route: what, where and into which road', async () => {
    const result = await directions([{
      distance: 723.4,
      duration: 158.6,
      steps: [
        { maneuver: 'depart', instructions: 'Head west on Purna Das Road', start_location: { lat: 22.5151, lng: 88.3621 } },
        { maneuver: 'turn-right', instructions: 'Turn right onto Jatin Bagchi Road', start_location: { lat: 22.5162, lng: 88.3592 } },
        { maneuver: 'turn-left', instructions: 'Turn left onto Unnamed Road', start_location: { lat: 22.5179, lng: 88.3621 } },
      ],
    }])

    expect(result.points).toHaveLength(3)
    expect(result.distanceMeters).toBe(723)
    expect(result.durationSeconds).toBe(159)
    expect(result.steps).toEqual([
      { maneuver: 'depart', lat: 22.5151, lng: 88.3621, road: 'Purna Das Road' },
      { maneuver: 'turn-right', lat: 22.5162, lng: 88.3592, road: 'Jatin Bagchi Road' },
      { maneuver: 'turn-left', lat: 22.5179, lng: 88.3621, road: null },
    ])
  })

  it('also reads the type-and-modifier shape', async () => {
    const { steps } = await directions([{
      distance: 10,
      duration: 10,
      steps: [{ name: 'Gariahat Road', maneuver: { type: 'turn', modifier: 'sharp left', location: [88.36, 22.51] } }],
    }])
    expect(steps).toEqual([{ maneuver: 'turn-sharp left', lat: 22.51, lng: 88.36, road: 'Gariahat Road' }])
  })

  it('still returns the route when Ola sends no usable steps', async () => {
    const without = await directions([{ distance: 10, duration: 10 }])
    expect(without.steps).toEqual([])
    expect(without.points).toHaveLength(3)

    const broken = await directions([{ distance: 10, duration: 10, steps: [null, {}, { maneuver: 'turn-left' }, { maneuver: 'turn-left', start_location: { lat: 'x', lng: 1 } }] }])
    expect(broken.steps).toEqual([])
  })
})

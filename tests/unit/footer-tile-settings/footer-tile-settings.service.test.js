import { describe, it, expect, vi } from 'vitest'
import { FooterTileSettingsService } from '../../../src/modules/footer-tile-settings/footer-tile-settings.service.js'

function make() {
  const repo = {
    get: vi.fn().mockResolvedValue(null),
    save: vi.fn(async (data) => ({
      enabled: true, label: 'X', image_url: null, background_color: '#C32D2E',
      target_type: 'tab', target_id: null, updated_at: 'now', ...data,
    })),
  }
  return { repo, svc: new FooterTileSettingsService(repo) }
}

describe('FooterTileSettingsService', () => {
  it('returns defaults when no row exists', async () => {
    const { svc } = make()
    const v = await svc.get()
    expect(v.label).toBe('READY TO COOK')
    expect(v.enabled).toBe(true)
  })

  it('saves and normalises valid input', async () => {
    const { svc, repo } = make()
    const v = await svc.save({ label: ' Fish ', backgroundColor: '#aabbcc', targetType: 'category', targetId: ' abc ' }, 'u1')
    expect(repo.save).toHaveBeenCalledWith(
      { label: 'Fish', background_color: '#AABBCC', target_type: 'category', target_id: 'abc' }, 'u1')
    expect(v.targetType).toBe('category')
  })

  it('rejects bad colour, target type, image and empty label', async () => {
    const { svc } = make()
    await expect(svc.save({ backgroundColor: 'red' })).rejects.toMatchObject({ code: 'INVALID_COLOR' })
    await expect(svc.save({ targetType: 'x' })).rejects.toMatchObject({ code: 'INVALID_TARGET_TYPE' })
    await expect(svc.save({ imageUrl: 'ftp://a' })).rejects.toMatchObject({ code: 'INVALID_IMAGE_URL' })
    await expect(svc.save({ label: '  ' })).rejects.toMatchObject({ code: 'INVALID_LABEL' })
  })

  it('empty imageUrl clears it', async () => {
    const { svc, repo } = make()
    await svc.save({ imageUrl: '' })
    expect(repo.save).toHaveBeenCalledWith({ image_url: null }, null)
  })
})

import { FooterTileSettingsRepository } from './footer-tile-settings.repository.js'

export const TARGET_TYPES = ['category', 'tab', 'product', 'url']
const COLOR_RE = /^#[0-9a-fA-F]{6}$/

function bad(message, code) {
  const err = new Error(message)
  err.statusCode = 400
  err.code = code
  return err
}

export class FooterTileSettingsService {
  constructor(repository = new FooterTileSettingsRepository()) {
    this.repository = repository
  }

  async get() {
    return this._toView(await this.repository.get())
  }

  async save(input = {}, updatedBy = null) {
    const data = {}
    if (input.enabled !== undefined) data.enabled = !!input.enabled
    if (input.label !== undefined) {
      const label = String(input.label || '').trim()
      if (!label) throw bad('Label cannot be empty', 'INVALID_LABEL')
      data.label = label
    }
    if (input.imageUrl !== undefined) {
      const url = String(input.imageUrl || '').trim()
      if (url && !/^https?:\/\//i.test(url)) throw bad('Image must be an http(s) URL', 'INVALID_IMAGE_URL')
      data.image_url = url || null
    }
    if (input.backgroundColor !== undefined) {
      const c = String(input.backgroundColor || '').trim()
      if (!COLOR_RE.test(c)) throw bad('Colour must look like #C32D2E', 'INVALID_COLOR')
      data.background_color = c.toUpperCase()
    }
    if (input.targetType !== undefined) {
      if (!TARGET_TYPES.includes(input.targetType)) throw bad('Unknown target type', 'INVALID_TARGET_TYPE')
      data.target_type = input.targetType
    }
    if (input.targetId !== undefined) {
      data.target_id = String(input.targetId || '').trim() || null
    }
    if (Object.keys(data).length === 0) return this.get()
    const row = await this.repository.save(data, updatedBy)
    return this._toView(row)
  }

  _toView(row) {
    if (!row) {
      return {
        enabled: true,
        label: 'READY TO COOK',
        imageUrl: null,
        backgroundColor: '#C32D2E',
        targetType: 'tab',
        targetId: null,
        updatedAt: null,
      }
    }
    return {
      enabled: row.enabled,
      label: row.label,
      imageUrl: row.image_url || null,
      backgroundColor: row.background_color,
      targetType: row.target_type,
      targetId: row.target_id || null,
      updatedAt: row.updated_at,
    }
  }
}

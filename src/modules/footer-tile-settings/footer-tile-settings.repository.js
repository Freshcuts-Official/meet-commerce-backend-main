import { query } from '../../config/database.js'

const CACHE_TTL_MS = 30_000
let cache = { value: undefined, expiresAt: 0 }

const COLUMNS = `id, enabled, label, image_url, background_color, target_type, target_id, updated_at`
const UPDATABLE = ['enabled', 'label', 'image_url', 'background_color', 'target_type', 'target_id']

export class FooterTileSettingsRepository {
  async get() {
    const now = Date.now()
    if (cache.value !== undefined && now < cache.expiresAt) return cache.value
    const { rows } = await query(`SELECT ${COLUMNS} FROM footer_tile_settings LIMIT 1`)
    const row = rows[0] || null
    cache = { value: row, expiresAt: now + CACHE_TTL_MS }
    return row
  }

  async save(data, updatedBy = null) {
    const fields = []
    const params = []
    let idx = 1
    for (const key of UPDATABLE) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        fields.push(`${key} = $${idx++}`)
        params.push(data[key])
      }
    }
    fields.push(`updated_by = $${idx++}`)
    params.push(updatedBy)
    fields.push('updated_at = NOW()')
    const { rows } = await query(
      `UPDATE footer_tile_settings SET ${fields.join(', ')} RETURNING ${COLUMNS}`,
      params,
    )
    this.invalidate()
    return rows[0] || null
  }

  invalidate() {
    cache = { value: undefined, expiresAt: 0 }
  }
}

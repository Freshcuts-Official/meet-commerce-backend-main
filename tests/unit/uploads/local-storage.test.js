import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import sharp from 'sharp'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'media-'))
process.env.MEDIA_ROOT = root
process.env.PUBLIC_MEDIA_BASE_URL = 'https://api.example.test/media'
process.env.STORAGE_DRIVER = 'local'

const {
  saveImage, localImageVariantUrl, parseLocalMediaUrl, deleteLocalAsset, saveRawFile,
} = await import('../../../src/utils/local-storage.js')

describe('local storage', () => {
  let png
  beforeAll(async () => {
    png = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#cc3333' } })
      .png().toBuffer()
  })
  afterAll(async () => { await fs.rm(root, { recursive: true, force: true }) })

  it('compresses to webp variants and returns the Cloudinary-shaped response', async () => {
    const r = await saveImage(Readable.from(png), { folder: 'products' })
    expect(r.url).toMatch(/^https:\/\/api\.example\.test\/media\/products\/[0-9a-f]{20}-default\.webp$/)
    expect(r.format).toBe('webp')
    expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(1600)
    expect(Object.keys(r.variants)).toEqual(['thumb', 'card', 'detail'])
    const thumb = await sharp(path.join(root, parseLocalMediaUrl(r.variants.thumb))).metadata()
    expect(thumb.width).toBe(240)
    expect(r.bytes).toBeLessThan(png.length)
  })

  it('is content-addressed (same bytes => same url)', async () => {
    const a = await saveImage(png, { folder: 'products' })
    const b = await saveImage(png, { folder: 'products' })
    expect(a.url).toBe(b.url)
  })

  it('maps urls to delivery profiles and ignores foreign urls', async () => {
    const r = await saveImage(png, { folder: 'categories' })
    expect(localImageVariantUrl(r.url, 'card')).toBe(r.url.replace('-default.webp', '-card.webp'))
    expect(localImageVariantUrl('https://res.cloudinary.com/x/image/upload/a.jpg', 'card')).toBeNull()
  })

  it('deletes every variant', async () => {
    const r = await saveImage(png, { folder: 'del' })
    expect((await deleteLocalAsset(r.url)).success).toBe(true)
    const left = await fs.readdir(path.join(root, 'del'))
    expect(left).toEqual([])
  })

  it('rejects path traversal in folder and raw filename', async () => {
    const f = await saveRawFile(Buffer.from('{}'), '../../etc/passwd', '../../x')
    expect(parseLocalMediaUrl(f.url).split('/')).not.toContain('..')
    expect(path.resolve(root, parseLocalMediaUrl(f.url)).startsWith(root)).toBe(true)
  })
})

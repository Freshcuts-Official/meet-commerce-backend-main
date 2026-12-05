import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { promises as fs, createWriteStream } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

import sharp from 'sharp'

import { env } from '../config/env.js'
import { logger } from '../config/logger.js'

/**
 * Self-hosted media storage (replaces Cloudinary).
 *
 * Layout under MEDIA_ROOT:
 *   <folder>/<hash>-<variant>.webp     images (variants generated ONCE, at upload)
 *   <folder>/<hash>.mp4                videos (transcoded to H.264 + faststart)
 *   <folder>/<name>                    raw files (Lottie, etc.)
 *
 * <hash> is a content hash, so URLs never change for the same bytes and can be
 * served with `Cache-Control: public, immutable` straight from nginx.
 * Every URL is `${PUBLIC_MEDIA_BASE_URL}/<path>`.
 */

// 2 GB box: keep sharp lean and predictable.
sharp.cache(false)
sharp.concurrency(1)

export const IMAGE_VARIANTS = {
  icon: { width: 96, height: 96, fit: 'cover', quality: 78 },
  thumb: { width: 240, height: 240, fit: 'cover', quality: 78 },
  card: { width: 640, height: 640, fit: 'cover', quality: 80 },
  banner: { width: 1440, height: 720, fit: 'cover', quality: 80 },
  detail: { width: 1280, height: 1280, fit: 'inside', quality: 82 },
  default: { width: 1600, height: 1600, fit: 'inside', quality: 82 },
}

// Variants written for every uploaded image (banner only makes sense for wide art,
// but it is cheap and keeps profile URLs always resolvable).
const WRITE_VARIANTS = ['icon', 'thumb', 'card', 'detail', 'default']

const VARIANT_SUFFIX = new RegExp(
  `-(${Object.keys(IMAGE_VARIANTS).join('|')})\\.webp$`
)

export function isLocalStorageEnabled() {
  return env.STORAGE_DRIVER === 'local'
}

function mediaBase() {
  return env.PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, '')
}

function safeFolder(folder = 'misc') {
  const cleaned = `${folder}`
    .split('/')
    .map((seg) => seg.replace(/[^\w.-]+/g, '_').replace(/^\.+/, ''))
    .filter(Boolean)
    .join('/')
  return cleaned || 'misc'
}

function absolutePath(relative) {
  const root = path.resolve(env.MEDIA_ROOT)
  const full = path.resolve(root, relative)
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Path escapes media root')
  }
  return full
}

export function localUrl(relative) {
  return `${mediaBase()}/${relative}`
}

/** Returns the relative media path for a URL we host, else null. */
export function parseLocalMediaUrl(source) {
  if (typeof source !== 'string') return null
  const base = mediaBase()
  const trimmed = source.trim()
  if (!trimmed.startsWith(`${base}/`)) return null
  const rel = trimmed.slice(base.length + 1).split(/[?#]/)[0]
  return rel || null
}

async function streamToBuffer(stream) {
  const chunks = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

async function writeAtomic(fullPath, buffer) {
  await fs.mkdir(path.dirname(fullPath), { recursive: true })
  const tmp = `${fullPath}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, buffer)
  await fs.rename(tmp, fullPath)
}

/**
 * Compress + store an image. Accepts a Readable or a Buffer.
 * Response shape matches the old Cloudinary-backed UploadsService.uploadImage.
 */
export async function saveImage(input, { folder = 'products' } = {}) {
  const buffer = Buffer.isBuffer(input) ? input : await streamToBuffer(input)
  if (buffer.length === 0) throw new Error('Empty image upload')

  const dir = safeFolder(folder)
  const hash = createHash('sha256').update(buffer).digest('hex').slice(0, 20)
  const publicId = `${dir}/${hash}`

  // Auto-orient, drop EXIF/GPS, never upscale.
  const base = sharp(buffer, { failOn: 'none' }).rotate()
  const meta = await sharp(buffer, { failOn: 'none' }).rotate().metadata()

  const variants = {}
  let defaultInfo = null
  let defaultBytes = 0

  for (const name of WRITE_VARIANTS) {
    const spec = IMAGE_VARIANTS[name]
    const out = await base
      .clone()
      .resize({
        width: spec.width,
        height: spec.height,
        fit: spec.fit,
        withoutEnlargement: true,
      })
      .webp({ quality: spec.quality, effort: 4 })
      .toBuffer({ resolveWithObject: true })

    const rel = `${publicId}-${name}.webp`
    await writeAtomic(absolutePath(rel), out.data)
    if (name === 'default') {
      defaultInfo = out.info
      defaultBytes = out.data.length
    }
    if (name === 'thumb' || name === 'card' || name === 'detail') {
      variants[name] = localUrl(rel)
    }
  }

  const url = localUrl(`${publicId}-default.webp`)
  return {
    url,
    originalUrl: url,
    publicId,
    width: defaultInfo?.width ?? meta.width ?? null,
    height: defaultInfo?.height ?? meta.height ?? null,
    format: 'webp',
    bytes: defaultBytes,
    variants,
  }
}

/** Map any stored image URL to a delivery profile (thumb/card/detail/...). */
export function localImageVariantUrl(source, profile = 'default') {
  const rel = parseLocalMediaUrl(source)
  if (!rel || !VARIANT_SUFFIX.test(rel)) return null
  const name = IMAGE_VARIANTS[profile] ? profile : 'default'
  return localUrl(rel.replace(VARIANT_SUFFIX, `-${name}.webp`))
}

let transcodeQueue = Promise.resolve()

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('nice', ['-n', '10', 'ffmpeg', ...args], {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-2000)
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), 5 * 60 * 1000)
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg exited ${code}: ${stderr}`))
    })
  })
}

/**
 * Store a video. The upload is streamed to disk, then transcoded (serialised,
 * one at a time) to H.264/AAC MP4 with faststart so every Android/iOS player
 * can stream it. If ffmpeg is unavailable the original bytes are kept.
 */
export async function saveVideo(fileStream, { folder = 'evidence' } = {}) {
  const dir = safeFolder(folder)
  const tmpName = `upload-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const tmpPath = absolutePath(`.tmp/${tmpName}`)
  await fs.mkdir(path.dirname(tmpPath), { recursive: true })

  const hasher = createHash('sha256')
  fileStream.on('data', (c) => hasher.update(c))
  await pipeline(fileStream, createWriteStream(tmpPath))
  if (fileStream.truncated) {
    await fs.rm(tmpPath, { force: true })
    throw new Error('Video exceeds the maximum allowed size')
  }
  const hash = hasher.digest('hex').slice(0, 20)
  const publicId = `${dir}/${hash}`
  const rel = `${publicId}.mp4`
  const finalPath = absolutePath(rel)
  await fs.mkdir(path.dirname(finalPath), { recursive: true })

  const outTmp = `${finalPath}.${process.pid}.tmp.mp4`
  const job = transcodeQueue.then(async () => {
    try {
      await runFfmpeg([
        '-y', '-i', tmpPath,
        '-vf', "scale='min(1280,iw)':-2",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k',
        '-movflags', '+faststart',
        outTmp,
      ])
      await fs.rename(outTmp, finalPath)
      return true
    } catch (err) {
      logger.warn({ err: err.message }, 'ffmpeg transcode unavailable/failed — keeping original upload')
      await fs.rm(outTmp, { force: true })
      await fs.copyFile(tmpPath, finalPath)
      return false
    }
  })
  transcodeQueue = job.catch(() => {})
  const transcoded = await job
  await fs.rm(tmpPath, { force: true })

  const stat = await fs.stat(finalPath)
  return {
    url: localUrl(rel),
    publicId,
    duration: null,
    format: 'mp4',
    bytes: stat.size,
    transcoded,
  }
}

/** Store an arbitrary file (Lottie, etc.) under its (sanitised) name. */
export async function saveRawFile(buffer, filename, folder = 'files') {
  const safeName = `${filename || 'asset'}`.trim().replace(/[^\w.-]+/g, '_').replace(/^\.+/, '') || 'asset'
  const rel = `${safeFolder(folder)}/${safeName}`
  await writeAtomic(absolutePath(rel), buffer)
  return { url: localUrl(rel), publicId: rel }
}

/** Delete a stored asset by publicId or URL. Removes every image variant. */
export async function deleteLocalAsset(publicIdOrUrl) {
  let rel = parseLocalMediaUrl(publicIdOrUrl)
  if (!rel) rel = `${publicIdOrUrl || ''}`.replace(/^\/+/, '')
  if (!rel) return { success: false }
  rel = rel.replace(VARIANT_SUFFIX, '').replace(/\.(mp4)$/, '')

  const candidates = [
    ...Object.keys(IMAGE_VARIANTS).map((v) => `${rel}-${v}.webp`),
    `${rel}.mp4`,
    rel,
  ]
  let removed = false
  for (const c of candidates) {
    try {
      await fs.rm(absolutePath(c))
      removed = true
    } catch {
      /* not present */
    }
  }
  return { success: removed }
}

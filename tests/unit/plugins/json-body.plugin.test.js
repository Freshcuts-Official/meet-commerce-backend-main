import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import Fastify from 'fastify'

vi.mock('../../../src/config/env.js', () => ({ env: { NODE_ENV: 'production' } }))

const { default: errorHandler } = await import('../../../src/plugins/errorHandler.plugin.js')
const { default: jsonBody } = await import('../../../src/plugins/json-body.plugin.js')
const { default: rawBody } = await import('fastify-raw-body')

describe('json body plugin', () => {
  let app
  beforeAll(async () => {
    app = Fastify()
    await app.register(errorHandler)
    await app.register(jsonBody)
    await app.register(rawBody, { field: 'rawBody', global: false, encoding: 'utf8', runFirst: true })
    app.delete('/cart', async (req) => ({ body: req.body }))
    app.post('/act', async (req) => ({ body: req.body }))
    app.post('/hook', { config: { rawBody: true } }, async (req) => ({ raw: req.rawBody, body: req.body }))
    await app.ready()
  })
  afterAll(() => app.close())

  const send = (method, url, payload) => app.inject({
    method, url, payload,
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) },
  })

  it.each([['DELETE', '/cart'], ['POST', '/act']])('%s with an empty JSON body reaches the handler', async (method, url) => {
    const res = await send(method, url, '')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ body: {} })
  })

  it('still parses a normal body', async () => {
    expect((await send('POST', '/act', '{"a":1}')).json()).toEqual({ body: { a: 1 } })
  })

  it('keeps the exact raw bytes for webhook signature checks', async () => {
    const payload = '{ "event": "payment.captured" }'
    expect((await send('POST', '/hook', payload)).json().raw).toBe(payload)
  })

  it.each(['{bad', '{"__proto__":{"admin":true}}'])('rejects %s without leaking parser text', async (payload) => {
    const res = await send('POST', '/act', payload)
    expect(res.statusCode).toBe(400)
    expect(res.json().message).not.toMatch(/JSON|token|prototype|forbidden/i)
  })
})

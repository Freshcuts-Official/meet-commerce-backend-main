import fp from 'fastify-plugin'

/**
 * JSON body parser that treats an EMPTY body as `{}`.
 *
 * Fastify's default parser rejects `Content-Type: application/json` with a
 * zero-length body (FST_ERR_CTP_EMPTY_JSON_BODY). Browsers and our apps send
 * exactly that for actions with nothing to say (clear cart, remove item,
 * delete address…), so customers saw the raw framework error. Fixed here so
 * no client, old or new, can hit it again.
 *
 * Non-empty bodies still go through Fastify's own secure parser, so
 * malformed JSON and prototype poisoning are rejected as before.
 */
async function jsonBodyPlugin(fastify) {
  const { onProtoPoisoning, onConstructorPoisoning } = fastify.initialConfig
  const parseJson = fastify.getDefaultJsonParser(
    onProtoPoisoning || 'error',
    onConstructorPoisoning || 'error'
  )

  fastify.removeContentTypeParser('application/json')
  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (request, body, done) => {
      if (!body || body.trim() === '') return done(null, {})
      return parseJson(request, body, done)
    }
  )
}

export default fp(jsonBodyPlugin, { name: 'json-body' })

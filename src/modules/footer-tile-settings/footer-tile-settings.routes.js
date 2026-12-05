import { success, error } from '../../utils/apiResponse.js'
import { FooterTileSettingsService } from './footer-tile-settings.service.js'

const service = new FooterTileSettingsService()

const bodySchema = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    label: { type: 'string', minLength: 1, maxLength: 40 },
    imageUrl: { type: 'string', maxLength: 1000 },
    backgroundColor: { type: 'string', maxLength: 9 },
    targetType: { type: 'string', enum: ['category', 'tab', 'product', 'url'] },
    targetId: { type: 'string', maxLength: 500 },
  },
}

/** Public: GET /api/v1/footer-tile (no auth) — read by the mobile bottom nav. */
export async function publicFooterTileRoutes(fastify) {
  fastify.get('/', { schema: { tags: ['Footer Tile'] } }, async (_req, reply) =>
    reply.send(success(await service.get(), 'Footer tile')))
}

/** Admin: GET/PUT /api/v1/admin/footer-tile */
export async function adminFooterTileRoutes(fastify) {
  const pre = [fastify.authenticate, fastify.requireAdmin]
  fastify.get('/', { schema: { tags: ['Footer Tile'] }, preHandler: pre }, async (_req, reply) =>
    reply.send(success(await service.get(), 'Footer tile')))
  fastify.put('/', { schema: { tags: ['Footer Tile'], body: bodySchema }, preHandler: pre }, async (req, reply) => {
    try {
      return reply.send(success(await service.save(req.body, req.user?.id ?? null), 'Footer tile saved'))
    } catch (err) {
      return reply.code(err.statusCode || 500).send(error(err.message, err.code))
    }
  })
}

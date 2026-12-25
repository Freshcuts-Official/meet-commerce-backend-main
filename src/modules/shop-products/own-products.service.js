import { getClient, query } from '../../config/database.js'
import { env } from '../../config/env.js'
import { logger } from '../../config/logger.js'
import { emit as emitAudit, emitInTx as emitAuditInTx } from '../../utils/audit-log.js'
import { cacheDeletePattern } from '../../utils/cache.js'
import { clearCatalogListCaches } from '../../utils/catalogCaches.js'
import { salePriceProblem } from '../../utils/effectivePrice.js'
import { generateSlug } from '../../utils/slugify.js'

/**
 * Products a store creates for itself. Each one is a `products` row with
 * `owner_shop_id` set, plus that store's one `shop_products` listing.
 *
 * The shop is always the one resolved by requireShopScope, and every write
 * checks ownership in SQL, so a product id from another store (or from HQ's
 * catalogue) is simply "not found" here.
 */

/** Set by HQ or by the system, whatever the form sends. */
const NOT_FOR_STORES = [
  'ownerShopId', 'productFamilyId', 'optionLabel', 'optionSortOrder', 'isDefaultOption',
  'avgRating', 'ratingCount', 'isAuthentic', 'sku', 'variants', 'stock',
]
const DEFAULT_MAX_ORDER_QTY = 50

const ownFields = (body) => {
  const data = { ...body }
  for (const key of NOT_FOR_STORES) delete data[key]
  return data
}
const notFound = { success: false, code: 'OWN_PRODUCT_NOT_FOUND', message: 'Product not found' }

export class OwnProductsService {
  /**
   * @param {object} deps
   * @param {import('../products/products.service.js').ProductsService} deps.productsService
   * @param {import('./shop-products.repository.js').ShopProductsRepository} deps.shopProducts
   */
  constructor({ productsService, shopProducts }) {
    this.products = productsService
    this.shopProducts = shopProducts
  }

  async find(shopId, productId) {
    const { rows } = await query(
      `SELECT id, name, is_active FROM products
        WHERE id = $1 AND owner_shop_id = $2 AND deleted_at IS NULL`,
      [productId, shopId]
    )
    return rows[0] || null
  }

  /** The same name and pack twice in one store is a double tap, not a product. */
  async hasTwin(shopId, name, netQuantity) {
    const { rows } = await query(
      `SELECT 1 FROM products
        WHERE owner_shop_id = $1 AND deleted_at IS NULL
          AND LOWER(BTRIM(name)) = LOWER(BTRIM($2))
          AND LOWER(BTRIM(COALESCE(net_quantity, ''))) = LOWER(BTRIM(COALESCE($3, '')))
        LIMIT 1`,
      [shopId, name, netQuantity ?? null]
    )
    return rows.length > 0
  }

  /** Product + listing + opening stock, all or nothing. */
  async create(shopId, body, actor) {
    const data = ownFields(body)
    if (data.salePrice === 0) data.salePrice = null
    const problem = salePriceProblem(data.price, data.salePrice)
    if (problem) return { success: false, code: 'SALE_PRICE_INVALID', message: problem }
    if (await this.hasTwin(shopId, data.name, data.netQuantity)) {
      return { success: false, code: 'OWN_PRODUCT_EXISTS', message: 'You already have a product with this name and pack size.' }
    }

    const stock = Math.max(0, Math.trunc(Number(body.stock) || 0))
    const client = await getClient()
    let product
    try {
      await client.query('BEGIN')
      product = await this.products.repo.create(
        { ...data, slug: generateSlug(data.name), ownerShopId: shopId },
        client
      )
      // Price stays NULL: the listing follows the product's own price.
      const { rows } = await client.query(
        `INSERT INTO shop_products (shop_id, product_id, stock_quantity, max_order_qty, is_available, approval_status)
         VALUES ($1, $2, 0, $3, true, $4) RETURNING id`,
        [shopId, product.id, data.maxOrderQty || DEFAULT_MAX_ORDER_QTY, env.MULTI_VENDOR_PRODUCT_APPROVAL ? 'PENDING' : 'APPROVED']
      )
      if (stock > 0) {
        await this.shopProducts.applyStockChange(client, {
          shopProductId: rows[0].id,
          delta: stock,
          type: 'MANUAL_ADJUSTMENT',
          reason: 'Opening stock of a new store product',
          actor: { userId: actor.id || null, shopRole: actor.shopRole || null },
          source: 'DASHBOARD',
          metadata: { ip: actor.ip || null, action: 'own_product_created' },
          orderId: null,
        })
      }
      await emitAuditInTx(client, 'own_product_created', this.audit(shopId, product.id, actor, null, { name: data.name, price: data.price, stock }))
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }

    await this.clearCaches(shopId)
    logger.info({ shopId, productId: product.id, userId: actor.id, action: 'own_product_created' }, 'Store product created')
    return { success: true, product }
  }

  async update(shopId, productId, body, actor) {
    const existing = await this.find(shopId, productId)
    if (!existing) return notFound

    const data = ownFields(body)
    // Photo files are left alone: a store may have reused a photo that HQ or
    // another product still shows.
    const result = await this.products.update(productId, data, actor.id, actor.ip, { keepPhotoFiles: true })
    if (!result.success) return result

    // The form edits one price. Drop any price set on the listing (Staff can
    // do that), or it would keep winning over the new one.
    if (data.price !== undefined || data.salePrice !== undefined) {
      await query(
        `UPDATE shop_products SET price = NULL, sale_price = NULL, updated_at = NOW()
          WHERE shop_id = $1 AND product_id = $2`,
        [shopId, productId]
      )
    }
    if (data.maxOrderQty !== undefined) {
      await query(
        `UPDATE shop_products SET max_order_qty = $3, updated_at = NOW() WHERE shop_id = $1 AND product_id = $2`,
        [shopId, productId, data.maxOrderQty || DEFAULT_MAX_ORDER_QTY]
      )
    }
    emitAudit('own_product_updated', this.audit(shopId, productId, actor, existing, data))
    await this.clearCaches(shopId)
    return result
  }

  /** Off the shelf everywhere; past orders keep their own copy of the details. */
  async remove(shopId, productId, actor) {
    const existing = await this.find(shopId, productId)
    if (!existing) return notFound
    await this.products.delete(productId, actor.id, actor.ip)
    await query(
      `UPDATE shop_products SET deleted_at = NOW(), is_available = false, updated_at = NOW()
        WHERE shop_id = $1 AND product_id = $2 AND deleted_at IS NULL`,
      [shopId, productId]
    )
    emitAudit('own_product_deleted', this.audit(shopId, productId, actor, existing, null))
    await this.clearCaches(shopId)
    return { success: true }
  }

  audit(shopId, productId, actor, before, after) {
    return {
      actor_user_id: actor.id || null,
      actor_role: actor.platformRole || actor.shopRole || actor.role || null,
      actor_shop_id: shopId,
      target_type: 'product',
      target_id: productId,
      before,
      after,
      ip_address: actor.ip || null,
      user_agent: actor.userAgent || null,
    }
  }

  async clearCaches(shopId) {
    await cacheDeletePattern(`bakaloo:shop-products:v1:${shopId}:*`)
    await cacheDeletePattern('products:*')
    await cacheDeletePattern('categories:*')
    await clearCatalogListCaches()
  }
}

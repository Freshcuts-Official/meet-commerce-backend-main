import { cacheGet, cacheSet, cacheDel, cacheDeletePattern } from '../../utils/cache.js'
import { logger } from '../../config/logger.js'
import { emit as emitAudit, emitInTx as emitAuditInTx } from '../../utils/audit-log.js'
import { allocationQueue } from '../../config/bullmq.js'
import { invalidateServiceablePincodeCache } from '../../utils/serviceable-pincode-cache.js'
import { cleanPincode, cleanPincodeList, isValidPincode } from '../../utils/pincode.js'
import { invalidateShopStaffCache } from '../../middlewares/shop-scope.js'

const CACHE_PREFIX = 'bakaloo:shops:v1'
const CACHE_TTL = 300 // 300 seconds

/**
 * Persisted shop columns used for the before/after diff that gates
 * `shop_updated` audit emission. `updated_at` is intentionally excluded
 * because the repository bumps it on every write — including it would
 * cause the audit to fire even when no caller-supplied field actually
 * changed (per design §12.2: "when any field besides `updated_at`
 * changes"). `bank_account_number` is included so a real change still
 * triggers the audit; the value itself is stripped from before/after
 * snapshots by `audit-log.js` `redact()` (R28 AC#5) so the secret never
 * reaches the audit row.
 */
const SHOP_AUDIT_COMPARE_FIELDS = Object.freeze([
  'lat',
  'lng',
  'serviceable_pincodes',
  'delivery_radius_km',
  'pincode_only',
  'name',
  'slug',
  'description',
  'logo_url',
  'banner_url',
  'phone',
  'email',
  'address_line1',
  'address_line2',
  'city',
  'state',
  'pincode',
  'is_active',
  'is_verified',
  'operating_hours',
  'commission_rate',
  'bank_account_number',
  'bank_ifsc',
  'bank_name',
  'bank_holder_name',
  'gst_number',
  'pan_number',
])

/**
 * Project a shop row to only the persisted columns we audit on, in a
 * stable key order, so JSON.stringify comparison is deterministic
 * regardless of how the underlying repository orders columns.
 *
 * @param {object} row
 * @returns {Record<string, unknown>}
 */
function projectShopForAudit(row) {
  const out = {}
  for (const key of SHOP_AUDIT_COMPARE_FIELDS) {
    out[key] = row?.[key] ?? null
  }
  return out
}

/**
 * Returns true when at least one persisted column on `before` differs
 * from `after` (JSON-stable comparison over the audit-relevant subset).
 *
 * @param {object} before
 * @param {object} after
 * @returns {boolean}
 */
function shopFieldsChanged(before, after) {
  return (
    JSON.stringify(projectShopForAudit(before)) !==
    JSON.stringify(projectShopForAudit(after))
  )
}

/**
 * Shops service — business logic with Redis caching
 * Handles slug generation, branch code generation, cache invalidation
 */
export class ShopsService {
  /**
   * @param {object} repository
   * @param {object} [stats] - ShopStatsRepository; live counts for list/summary
   */
  constructor(repository, stats = null) {
    this.repo = repository
    this.stats = stats
  }

  /**
   * Create a new shop
   * Generates unique slug and branch_code
   * @param {object} data - Validated shop data
   * @param {string} userId - Creator's user ID
   * @returns {Promise<object>}
   */
  async create(data, userId) {
    // A store always serves its own PIN code; the list is matched literally,
    // so it has to be in there.
    const ownPin = cleanPincode(data.pincode)
    const serviceable_pincodes = cleanPincodeList([
      ...(isValidPincode(ownPin) ? [ownPin] : []),
      ...(data.serviceable_pincodes || []),
    ])

    let shop
    for (let attempt = 1; !shop; attempt++) {
      try {
        shop = await this.repo.create({
          ...data,
          serviceable_pincodes,
          slug: await this.generateUniqueSlug(data.name),
          branch_code: await this.generateBranchCode(data.city),
          order_prefix: await this.generateOrderPrefix(data.city, data.name),
          created_by: userId,
        })
      } catch (err) {
        // Two stores created at the same moment can pick the same code.
        if (err?.code !== '23505' || attempt >= 3) throw err
      }
    }

    await this.afterVisibilityChange(shop.id)

    emitAudit('shop_created', {
      actor_user_id: userId, actor_shop_id: shop.id, target_type: 'shop', target_id: shop.id,
      before: null, after: shop,
    })

    logger.info({ userId, shopId: shop.id, action: 'shop_created' }, 'Shop created')

    return shop
  }

  /**
   * Get shop by ID (cached)
   * @param {string} id - Shop UUID
   * @returns {Promise<object|null>}
   */
  async getById(id) {
    const cacheKey = `${CACHE_PREFIX}:${id}`
    const cached = await cacheGet(cacheKey)
    if (cached) return cached

    const shop = await this.repo.findById(id)
    if (shop) {
      await cacheSet(cacheKey, shop, CACHE_TTL)
    }
    return shop
  }

  /**
   * Live overview of one shop. `blockers` is what must be finished before the
   * shop can be deleted; the dashboard shows it in the confirm dialog.
   */
  async getSummary(id) {
    const shop = await this.repo.findById(id)
    if (!shop) return null
    const [summary, recent_orders] = await Promise.all([
      this.stats.summary(id),
      this.stats.recentOrders(id),
    ])
    const { open_orders, scheduled_orders, bulk_orders, supply_orders, pending_refunds } = summary
    const blockers = { open_orders, scheduled_orders, bulk_orders, supply_orders, pending_refunds }
    return {
      ...summary,
      recent_orders,
      blockers,
      can_delete: Object.values(blockers).every((n) => n === 0),
    }
  }

  /**
   * List shops with filters and pagination
   * @param {object} filters - Query filters
   * @returns {Promise<object>}
   */
  async list(filters) {
    const { shops: rows, total } = await this.repo.findMany(filters)
    const stats = this.stats ? await this.stats.forShops(rows.map((shop) => shop.id)) : null
    const shops = stats ? rows.map((shop) => ({ ...shop, ...stats.get(shop.id) })) : rows
    return {
      shops,
      total,
      page: filters.page,
      limit: filters.limit,
    }
  }

  /**
   * Update shop by ID
   *
   * Regenerates slug if name changes. After persisting, emits a
   * `shop_updated` audit row whenever any persisted column on the
   * `shops` row actually changed (R28 AC#9 / R28.9 / design §10 /
   * design §12.2 — "when any field besides `updated_at` changes").
   * Emission is fire-and-forget via `audit-log.js` `emit()` so request
   * latency is unaffected; the helper redacts `bank_account_number`
   * from the before/after JSON snapshots (R28 AC#5).
   *
   * @param {string} id - Shop UUID
   * @param {object} data - Fields to update
   * @param {string} userId - Updater's user ID
   * @param {object} [ctx] - Request context for the audit row
   * @param {string|null} [ctx.ip] - Source IP from request.ip
   * @param {string|null} [ctx.userAgent] - User-agent header
   * @param {string|null} [ctx.actorRole] - Resolved HQ_Role or Shop_Role
   * @returns {Promise<{success: boolean, shop?: object, message?: string}>}
   */
  async update(id, data, userId, { ip = null, userAgent = null, actorRole = null } = {}) {
    const existing = await this.repo.findById(id)
    if (!existing) {
      return { success: false, message: 'Shop not found', code: 'SHOP_NOT_FOUND' }
    }

    const updateData = { ...data }

    // Regenerate slug if name changed
    if (updateData.name && updateData.name !== existing.name) {
      updateData.slug = await this.generateUniqueSlug(updateData.name)
    }

    const shop = await this.repo.update(id, updateData)
    if (!shop) {
      return { success: false, message: 'Shop not found', code: 'SHOP_NOT_FOUND' }
    }

    // Invalidate caches
    await cacheDel(`${CACHE_PREFIX}:${id}`)

    // Anything that changes which customers this shop serves must re-run the
    // customer allocation (Requirements 4.8, 4.9). DECIMAL columns come back
    // as strings, so numbers are compared as numbers.
    const numberChanged = (key) => data[key] !== undefined && Number(data[key]) !== Number(existing[key])
    const areaChanged =
      (data.serviceable_pincodes !== undefined &&
        JSON.stringify(cleanPincodeList(data.serviceable_pincodes)) !==
          JSON.stringify(existing.serviceable_pincodes || [])) ||
      numberChanged('delivery_radius_km') ||
      numberChanged('lat') ||
      numberChanged('lng') ||
      (data.pincode_only !== undefined && data.pincode_only !== existing.pincode_only)
    const activeChanged = data.is_active !== undefined && data.is_active !== existing.is_active

    if (areaChanged || activeChanged) {
      await this.afterVisibilityChange(id, { staff: activeChanged })
    } else {
      await cacheDeletePattern('bakaloo:shops:active:*')
      invalidateServiceablePincodeCache()
    }

    // R28 AC#9 / design §10 / §12.2: emit `shop_updated` only when at
    // least one persisted column actually changed. Skipping no-op
    // updates keeps the audit trail signal-rich and avoids noisy rows
    // for requests that submit identical values (e.g. idempotent
    // dashboard saves). The redaction of `bank_account_number` from
    // both snapshots happens inside `emitAudit`.
    if (shopFieldsChanged(existing, shop)) {
      emitAudit('shop_updated', {
        actor_user_id: userId,
        actor_role: actorRole,
        actor_shop_id: id,
        target_type: 'shop',
        target_id: id,
        before: existing,
        after: shop,
        ip_address: ip,
        user_agent: userAgent,
      })
    }

    logger.info({ userId, shopId: id, action: 'shop_updated' }, 'Shop updated')

    return { success: true, shop }
  }

  /**
   * The set of customers a shop serves may have changed: drop every cache that
   * answers "which store serves me", and re-run allocation in the background.
   *
   * No fixed jobId: BullMQ rejects ids containing ':' and silently ignores an
   * id it has seen in the last 24h, so either would lose a real edit.
   */
  async afterVisibilityChange(id, { staff = false } = {}) {
    await cacheDeletePattern('bakaloo:shops:active:*')
    await cacheDeletePattern('bakaloo:allocation:v1:*')
    invalidateServiceablePincodeCache()
    if (staff) await invalidateShopStaffCache(id)
    try {
      await allocationQueue.add('recompute-by-shop', { type: 'recompute-by-shop', shopId: id })
      logger.info({ shopId: id, action: 'allocation_recompute_enqueued' }, 'Allocation recompute enqueued')
    } catch (err) {
      logger.error(
        { shopId: id, err: err.message, action: 'allocation_recompute_enqueue_failed' },
        'Failed to enqueue allocation recompute'
      )
    }
  }

  /**
   * Delete a shop. The row and all its history stay (soft delete); staff
   * logins and rider links are switched off with it. Refused while there is
   * unfinished work.
   *
   * @param {string} id - Shop UUID
   * @param {string} userId - Deleter's user ID
   * @returns {Promise<{success: boolean, message?: string, code?: string, blockers?: object}>}
   */
  async delete(id, userId, { ip = null, userAgent = null, actorRole = null } = {}) {
    const existing = await this.repo.findById(id)
    if (!existing) {
      return { success: false, message: 'Shop not found', code: 'SHOP_NOT_FOUND' }
    }

    const result = await this.repo.retire(id, {
      onDeleted: (client, removed) =>
        emitAuditInTx(client, 'shop_deleted', {
          actor_user_id: userId, actor_role: actorRole, actor_shop_id: id,
          target_type: 'shop', target_id: id, before: existing, after: removed,
          ip_address: ip, user_agent: userAgent,
        }),
    })
    if (result.status === 'NOT_FOUND') {
      return { success: false, message: 'Shop not found', code: 'SHOP_NOT_FOUND' }
    }
    if (result.status === 'BLOCKED') {
      return {
        success: false,
        code: 'SHOP_HAS_OPEN_WORK',
        message: 'This store still has unfinished work. Finish or cancel it, then delete the store.',
        blockers: result.blockers,
      }
    }

    await cacheDel(`${CACHE_PREFIX}:${id}`)
    await this.afterVisibilityChange(id, { staff: true })

    logger.info({ userId, shopId: id, action: 'shop_deleted' }, 'Shop soft-deleted')

    return { success: true }
  }

  /**
   * A free 3-character prefix for order numbers (FC-KOL-20261224-0001). It
   * must be unique: orders.order_number is, and each shop counts from 1 daily.
   */
  async generateOrderPrefix(city, name) {
    const used = new Set(await this.repo.listOrderPrefixes())
    used.add('STR')
    const letters = `${city || ''}${name || ''}`.toUpperCase().replace(/[^A-Z]/g, '')
    const base = `${letters}XXX`.slice(0, 3)
    if (!used.has(base)) return base
    for (let n = 2; n <= 999; n++) {
      const suffix = String(n)
      const candidate = base.slice(0, 3 - suffix.length) + suffix
      if (!used.has(candidate)) return candidate
    }
    throw new Error('No free order prefix left')
  }

  /**
   * Generate a unique slug from shop name
   * 1. Lowercase the name
   * 2. Replace spaces and special characters with hyphens
   * 3. Remove consecutive hyphens
   * 4. If slug exists, append -1, -2, etc. until unique
   * @param {string} name - Shop name
   * @returns {Promise<string>}
   */
  async generateUniqueSlug(name) {
    const baseSlug = name
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/[\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')

    // Check for existing slugs with same base
    const existingSlugs = await this.repo.findSlugsLike(baseSlug)

    if (existingSlugs.length === 0) {
      return baseSlug
    }

    // Find the highest numeric suffix
    let maxSuffix = 0
    for (const slug of existingSlugs) {
      if (slug === baseSlug) {
        maxSuffix = Math.max(maxSuffix, 0)
        continue
      }
      const match = slug.match(new RegExp(`^${baseSlug}-(\\d+)$`))
      if (match) {
        maxSuffix = Math.max(maxSuffix, parseInt(match[1], 10))
      }
    }

    return `${baseSlug}-${maxSuffix + 1}`
  }

  /**
   * Generate a unique branch code
   * Format: CITY_PREFIX + sequential number (e.g., MUM001, DEL002)
   * @param {string} city - City name
   * @returns {Promise<string>}
   */
  async generateBranchCode(city) {
    const prefix = city
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 3)
      .padEnd(3, 'X')

    // Find highest existing branch code with this prefix
    let code
    let counter = 1
    const maxAttempts = 100

    while (counter <= maxAttempts) {
      code = `${prefix}${String(counter).padStart(3, '0')}`
      const existing = await this.repo.findByBranchCode(code)
      if (!existing) break
      counter++
    }

    return code
  }
}

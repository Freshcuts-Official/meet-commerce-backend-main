import { query } from '../../config/database.js'
import { ACTIVE_ORDER_STATUSES } from '../../constants/orderStatus.js'
import { VALID_ORDER } from '../admin/overview/overview.repository.js'

/**
 * Live numbers for stores, always counted from the source tables.
 * `shops.total_orders` / `total_revenue` are never written by anything, so
 * they must not be shown.
 *
 * A "sale" and "net sales" mean exactly what they mean in the Business
 * Overview: not cancelled, not an unpaid online order; items minus discounts
 * minus approved refunds.
 */
export class ShopStatsRepository {
  /** Lifetime sales + team/catalogue counts for a page of shops. */
  async forShops(shopIds) {
    if (!shopIds.length) return new Map()
    const { rows } = await query(
      `SELECT s.id,
              COALESCE(o.orders, 0)      AS total_orders,
              COALESCE(o.net_sales, 0)   AS total_revenue,
              COALESCE(o.open_orders, 0) AS open_orders,
              (SELECT COUNT(*)::int FROM shop_staff ss
                WHERE ss.shop_id = s.id AND ss.is_active AND ss.deleted_at IS NULL) AS staff_count,
              (SELECT COUNT(*)::int FROM shop_products sp
                 JOIN products p ON p.id = sp.product_id AND p.deleted_at IS NULL
                WHERE sp.shop_id = s.id AND sp.deleted_at IS NULL) AS product_count
         FROM shops s
         LEFT JOIN (
           SELECT o.shop_id,
                  COUNT(*) FILTER (WHERE ${VALID_ORDER('o')})::int AS orders,
                  COUNT(*) FILTER (WHERE o.status = ANY($2::text[]))::int AS open_orders,
                  SUM(COALESCE(o.subtotal, 0) - COALESCE(o.discount_amount, 0)
                      - LEAST(COALESCE(o.total_payable, 0),
                          CASE WHEN COALESCE(r.amount, 0) > 0 THEN r.amount
                               WHEN o.status = 'REFUNDED' THEN COALESCE(o.total_payable, 0)
                               ELSE 0 END)
                  ) FILTER (WHERE ${VALID_ORDER('o')}) AS net_sales
             FROM orders o
             LEFT JOIN (
               SELECT order_id, SUM(COALESCE(resolved_amount, computed_amount)) AS amount
                 FROM refund_requests WHERE status = 'APPROVED' GROUP BY order_id
             ) r ON r.order_id = o.id
            WHERE o.shop_id = ANY($1::uuid[])
            GROUP BY o.shop_id
         ) o ON o.shop_id = s.id
        WHERE s.id = ANY($1::uuid[])`,
      [shopIds, ACTIVE_ORDER_STATUSES]
    )
    return new Map(rows.map(({ id, ...stats }) => [id, stats]))
  }

  /**
   * Everything attached to one shop: feeds the store overview AND the
   * deactivate/delete confirmation, so both always agree.
   */
  async summary(shopId) {
    const { rows } = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM orders WHERE shop_id = $1 AND status = ANY($2::text[])) AS open_orders,
         (SELECT COUNT(*)::int FROM orders WHERE shop_id = $1) AS all_orders,
         (SELECT COUNT(*)::int FROM scheduled_orders WHERE shop_id = $1 AND status IN ('SCHEDULED', 'PROCESSING')) AS scheduled_orders,
         (SELECT COUNT(*)::int FROM bulk_orders WHERE shop_id = $1 AND status IN ('SUBMITTED', 'CONFIRMED', 'PROCESSING', 'READY')) AS bulk_orders,
         (SELECT COUNT(*)::int FROM procurement_supply_orders WHERE shop_id = $1
             AND status NOT IN ('RECEIVED', 'CLOSED', 'CANCELLED', 'REJECTED_AT_RECEIPT')) AS supply_orders,
         (SELECT COUNT(*)::int FROM refund_requests WHERE shop_id = $1 AND status IN ('PENDING', 'PROCESSING')) AS pending_refunds,
         (SELECT COUNT(*)::int FROM shop_staff WHERE shop_id = $1 AND deleted_at IS NULL) AS staff_total,
         (SELECT COUNT(*)::int FROM shop_staff WHERE shop_id = $1 AND deleted_at IS NULL AND is_active) AS staff_active,
         (SELECT COUNT(*)::int FROM rider_store_assignments WHERE shop_id = $1 AND is_active) AS riders,
         (SELECT COUNT(*)::int FROM user_shop_allocations WHERE shop_id = $1) AS customers,
         st.products, st.available_products, st.low_stock, st.out_of_stock, st.units, st.stock_value, st.uncosted_products,
         pay.pending_payout, pay.held_payout, pay.paid_payout, pay.last_settled_day
       FROM (
         SELECT COUNT(*)::int AS products,
                COUNT(*) FILTER (WHERE sp.is_available AND sp.stock_quantity > 0)::int AS available_products,
                COUNT(*) FILTER (WHERE sp.stock_quantity > 0 AND sp.stock_quantity <= COALESCE(sp.low_stock_threshold, 0))::int AS low_stock,
                COUNT(*) FILTER (WHERE sp.stock_quantity <= 0)::int AS out_of_stock,
                COALESCE(SUM(GREATEST(sp.stock_quantity, 0)), 0) AS units,
                COALESCE(SUM(GREATEST(sp.stock_quantity, 0) * COALESCE(sp.cost_price, p.cost_price)), 0) AS stock_value,
                COUNT(*) FILTER (WHERE sp.stock_quantity > 0 AND COALESCE(sp.cost_price, p.cost_price) IS NULL)::int AS uncosted_products
           FROM shop_products sp
           JOIN products p ON p.id = sp.product_id AND p.deleted_at IS NULL
          WHERE sp.shop_id = $1 AND sp.deleted_at IS NULL
       ) st
       -- Weekly/monthly rows repeat the daily money, so only DAILY is summed.
       CROSS JOIN (
         SELECT COALESCE(SUM(payout_amount) FILTER (WHERE payout_status IN ('PENDING', 'PROCESSING')), 0) AS pending_payout,
                COALESCE(SUM(payout_amount) FILTER (WHERE payout_status = 'HELD'), 0) AS held_payout,
                COALESCE(SUM(payout_amount) FILTER (WHERE payout_status = 'PAID'), 0) AS paid_payout,
                MAX(period_start)::text AS last_settled_day
           FROM shop_financials WHERE shop_id = $1 AND period_type = 'DAILY'
       ) pay`,
      [shopId, ACTIVE_ORDER_STATUSES]
    )
    const row = rows[0]
    for (const key of ['units', 'stock_value', 'pending_payout', 'held_payout', 'paid_payout']) {
      row[key] = Number(row[key])
    }
    return row
  }

  /** Most recent orders of a shop, for the overview. */
  async recentOrders(shopId, limit = 6) {
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.status, o.payment_method, o.payment_status,
              o.total_payable, o.created_at, u.name AS customer_name
         FROM orders o LEFT JOIN users u ON u.id = o.customer_id
        WHERE o.shop_id = $1
        ORDER BY o.created_at DESC LIMIT $2`,
      [shopId, limit]
    )
    return rows.map((row) => ({ ...row, total_payable: Number(row.total_payable) }))
  }
}

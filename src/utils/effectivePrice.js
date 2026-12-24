/**
 * The one price rule. Every place that shows or charges a retail price uses
 * this file, so the app, the cart and the order can never disagree.
 *
 *   list price = the shop's price, or the catalogue price when the shop left
 *                it blank
 *   sale price = the shop's sale price; the catalogue sale price is inherited
 *                only together with the catalogue price (a shop with its own
 *                price owns its own promotion)
 *   A sale counts only when 0 < sale < list. The customer pays the sale price
 *   when there is one, otherwise the list price.
 *
 * `resolveShopPrice` (JS) and `shopPriceSql` (SQL) must stay equivalent —
 * tests/integration/effective-price.test.js runs one case table through both.
 */

function toPrice(value) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? num : null
}

/**
 * Values may be numbers or the strings node-postgres returns for DECIMAL.
 *
 * @returns {{ list: number|null, sale: number|null, effective: number|null }}
 *   `list` is null only when neither the shop nor the catalogue has a price.
 */
export function resolveShopPrice({ shopPrice, shopSalePrice, catalogPrice, catalogSalePrice } = {}) {
  const ownPrice = toPrice(shopPrice)
  const list = ownPrice ?? toPrice(catalogPrice)
  const candidate = toPrice(shopSalePrice) ?? (ownPrice === null ? toPrice(catalogSalePrice) : null)
  const sale = list !== null && candidate !== null && candidate < list ? candidate : null
  return { list, sale, effective: sale ?? list }
}

/**
 * SQL twin of resolveShopPrice(). Arguments are table aliases, never user input.
 *
 * @param {string} sp - alias of shop_products
 * @param {string} p - alias of products
 */
export function shopPriceSql(sp = 'sp', p = 'p') {
  const own = `NULLIF(${sp}.price, 0)`
  const list = `COALESCE(${own}, NULLIF(${p}.price, 0))`
  const candidate = `COALESCE(NULLIF(${sp}.sale_price, 0), CASE WHEN ${own} IS NULL THEN NULLIF(${p}.sale_price, 0) END)`
  const sale = `CASE WHEN ${candidate} < ${list} THEN ${candidate} END`
  return { list, sale, effective: `COALESCE(${sale}, ${list})` }
}

/**
 * Validation shared by every write path. Returns a message for the admin, or
 * null when the pair is fine.
 */
export function salePriceProblem(listPrice, salePrice) {
  const sale = toPrice(salePrice)
  const list = toPrice(listPrice)
  if (sale === null || list === null) return null
  return sale < list ? null : `Sale price must be lower than the price (₹${list})`
}

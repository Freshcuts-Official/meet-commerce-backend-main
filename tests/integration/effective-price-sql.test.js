// Runs the price table through real Postgres so the SQL twin cannot drift from
// the JS helper. Read-only (VALUES only, touches no table). Opt in with:
//   TEST_DATABASE_URL=postgres://user@localhost/any_db npx vitest run tests/integration/effective-price-sql.test.js
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { shopPriceSql } from '../../src/utils/effectivePrice.js'
import { PRICE_CASES } from '../unit/utils/effective-price.cases.js'

const url = process.env.TEST_DATABASE_URL
const pool = url ? new pg.Pool({ connectionString: url }) : null
afterAll(() => pool?.end())

describe.skipIf(!url)('shopPriceSql on Postgres', () => {
  it.each(PRICE_CASES)('%s', async (_name, shopPrice, shopSale, price, salePrice, list, sale) => {
    const sql = shopPriceSql('sp', 'p')
    const { rows } = await pool.query(
      `SELECT ${sql.list} AS list, ${sql.sale} AS sale, ${sql.effective} AS effective
         FROM (SELECT $1::numeric AS price, $2::numeric AS sale_price) sp,
              (SELECT $3::numeric AS price, $4::numeric AS sale_price) p`,
      [shopPrice, shopSale, price, salePrice]
    )
    const num = (v) => (v === null ? null : Number(v))
    expect({ list: num(rows[0].list), sale: num(rows[0].sale), effective: num(rows[0].effective) }).toEqual({
      list,
      sale,
      effective: sale ?? list,
    })
  })
})

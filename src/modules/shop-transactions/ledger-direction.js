import { CREDIT_TYPES, DEBIT_TYPES } from './shop-transactions.schema.js'

/**
 * Whether a ledger entry is money in (CREDIT) or out (DEBIT) follows from its
 * type alone: that is how `balance_after` is computed. Rows written before
 * this module all carry the column default 'CREDIT', so readers derive the
 * direction instead of trusting the stored value. Stored rows are not edited.
 */
export const directionOf = (type) => (CREDIT_TYPES.has(type) ? 'CREDIT' : 'DEBIT')

const debitList = [...DEBIT_TYPES].map((type) => `'${type}'`).join(', ')

/** SQL twin of {@link directionOf}. `column` is a trusted identifier. */
export const directionSql = (column = 'type') =>
  `(CASE WHEN ${column} IN (${debitList}) THEN 'DEBIT' ELSE 'CREDIT' END)`

export const withDirection = (row) => ({ ...row, direction: directionOf(row.type) })

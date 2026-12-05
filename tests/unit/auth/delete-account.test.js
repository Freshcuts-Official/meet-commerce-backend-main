import { describe, it, expect, vi } from 'vitest'

const query = vi.fn(async () => ({ rows: [] }))
vi.mock('../../../src/config/database.js', () => ({ query }))
vi.mock('../../../src/config/logger.js', () => ({ logger: { info: vi.fn() } }))

const { AuthRepository } = await import('../../../src/modules/auth/auth.repository.js')

describe('account deletion', () => {
  it('removes addresses and push tokens and erases the profile in one statement', async () => {
    await new AuthRepository().deleteUser('u1')
    expect(query).toHaveBeenCalledTimes(1)
    const [sql, params] = query.mock.calls[0]
    expect(params).toEqual(['u1'])
    expect(sql).toMatch(/UPDATE addresses\s+SET deleted_at = NOW\(\)/)
    expect(sql).toMatch(/DELETE FROM fcm_tokens WHERE user_id = \$1/)
    expect(sql).toMatch(/DELETE FROM rider_documents WHERE rider_id = \$1/)
    expect(sql).toMatch(/UPDATE rider_profiles[\s\S]*bank_account_number = NULL/)
    expect(sql).toMatch(/is_active = false/)
    expect(sql).not.toMatch(/orders|payments/)
  })
})

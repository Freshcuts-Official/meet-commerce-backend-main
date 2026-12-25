import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  SECTION_TYPES,
  createSectionSchema,
  updateSectionSchema,
} from '../../../src/modules/admin/sections/sections.schema.js'

const dir = new URL('../../../src/database/migrations/', import.meta.url)

// The newest migration that rewrites the constraint is the one the database has.
const constraintTypes = () => {
  const sql = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(new URL(name, dir), 'utf8'))
    .filter((text) => text.includes('ADD CONSTRAINT section_manifests_section_type_check'))
    .at(-1)
  const list = sql.slice(sql.indexOf('CHECK (section_type IN ('))
  return [...list.matchAll(/'([a-z_]+)'/g)].map((match) => match[1])
}

describe('section types', () => {
  it('are accepted by the database exactly as by the API', () => {
    expect([...constraintTypes()].sort()).toEqual([...SECTION_TYPES].sort())
  })

  it('include the doodle sections on create and update', () => {
    for (const type of [
      'doodle_cuts',
      'doodle_dishes',
      'doodle_products',
      'shop_to_door',
      'coupon_ticket',
      'doodle_footer',
    ]) {
      expect(createSectionSchema.body.properties.section_type.enum).toContain(type)
      expect(updateSectionSchema.body.properties.section_type.enum).toContain(type)
    }
  })
})

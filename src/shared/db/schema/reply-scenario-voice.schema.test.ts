import { getTableColumns, getTableName, type Table } from 'drizzle-orm'
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import * as schema from './index'
import * as migratable from './migratable'
import { properties } from './property.schema'
import { propertyReplyVoices } from './reply-library.schema'
import {
  REPLY_SCENARIO_VOICE_CASES,
  REPLY_SCENARIO_VOICE_LANGUAGES,
  REPLY_SCENARIO_VOICE_TOPICS,
  replyLibraryRotation,
  replyScenarioVoices,
  replyVoiceDetails,
} from './reply-scenario-voice.schema'

const dialect = new PgDialect()

function column(table: Table, name: string) {
  const found = Object.values(getTableColumns(table)).find((entry) => entry.name === name)
  if (!found) throw new Error(`${getTableName(table)} has no column ${name}`)
  return found
}

function checkSql(table: Parameters<typeof getTableConfig>[0], name: string): string {
  const found = getTableConfig(table).checks.find((check) => check.name === name)
  if (!found) throw new Error(`${getTableName(table)} has no check ${name}`)
  return dialect.sqlToQuery(found.value).sql
}

function foreignKey(table: Parameters<typeof getTableConfig>[0], name: string) {
  const found = getTableConfig(table).foreignKeys.find((key) => key.getName() === name)
  if (!found) throw new Error(`${getTableName(table)} has no foreign key ${name}`)
  const reference = found.reference()
  return {
    columns: reference.columns.map((entry) => entry.name),
    foreignTable: getTableName(reference.foreignTable),
    foreignColumns: reference.foreignColumns.map((entry) => entry.name),
    onDelete: found.onDelete,
  }
}

function keyColumns(table: Parameters<typeof getTableConfig>[0], name: string) {
  const config = getTableConfig(table)
  const primary = config.primaryKeys.find((key) => key.getName() === name)
  if (primary) return primary.columns.map((entry) => entry.name)
  const unique = config.uniqueConstraints.find((key) => key.getName() === name)
  if (unique) return unique.columns.map((entry) => entry.name)
  throw new Error(`${getTableName(table)} has no key ${name}`)
}

describe('property split flags on the property voice', () => {
  it('stores both split flags off by default, with the property voice only', () => {
    for (const name of ['split_low', 'split_high']) {
      const flag = column(propertyReplyVoices, name)
      expect(flag.getSQLType(), name).toBe('boolean')
      expect(flag.notNull, name).toBe(true)
      expect(flag.default, name).toBe(false)
    }
    const accountColumns = Object.values(getTableColumns(schema.organizationReplyVoices))
    expect(accountColumns.map((entry) => entry.name)).not.toContain('split_low')
    expect(accountColumns.map((entry) => entry.name)).not.toContain('split_high')
  })
})

describe('confirmed contact and signer details', () => {
  it('keeps one id per property with the kind, label, forms and confirmation', () => {
    expect(getTableName(replyVoiceDetails)).toBe('reply_voice_details')
    expect(column(replyVoiceDetails, 'id').getSQLType()).toBe('uuid')
    expect(column(replyVoiceDetails, 'label').getSQLType()).toBe('varchar(80)')
    expect(column(replyVoiceDetails, 'forms').getSQLType()).toBe('jsonb')
    expect(column(replyVoiceDetails, 'confirmed_by').getSQLType()).toBe('varchar(255)')
    expect(column(replyVoiceDetails, 'confirmed_at').getSQLType()).toBe(
      'timestamp with time zone',
    )
    for (const name of [
      'organization_id',
      'property_id',
      'kind',
      'label',
      'forms',
      'revision',
      'confirmed_by',
      'confirmed_at',
    ]) {
      expect(column(replyVoiceDetails, name).notNull, name).toBe(true)
    }
    expect(keyColumns(replyVoiceDetails, 'reply_voice_details_pk')).toEqual([
      'organization_id',
      'property_id',
      'id',
    ])
    expect(keyColumns(replyVoiceDetails, 'reply_voice_details_kind_key')).toEqual([
      'organization_id',
      'property_id',
      'id',
      'kind',
    ])
  })

  it('never confirms a detail by itself', () => {
    expect(column(replyVoiceDetails, 'confirmed_by').hasDefault).toBe(false)
    expect(column(replyVoiceDetails, 'confirmed_at').hasDefault).toBe(false)
  })

  it('checks the kind, label, forms and revision', () => {
    expect(checkSql(replyVoiceDetails, 'reply_voice_details_kind_valid')).toContain(
      "IN ('contact', 'signer')",
    )
    expect(checkSql(replyVoiceDetails, 'reply_voice_details_label_valid')).toContain(
      'btrim',
    )
    expect(checkSql(replyVoiceDetails, 'reply_voice_details_forms_valid')).toContain(
      'jsonb_typeof("reply_voice_details"."forms") = \'object\'',
    )
    expect(
      checkSql(replyVoiceDetails, 'reply_voice_details_revision_positive'),
    ).toContain('>= 1')
  })

  it('belongs to one property of the same account', () => {
    expect(
      foreignKey(replyVoiceDetails, 'reply_voice_details_property_tenant_fk'),
    ).toEqual({
      columns: ['organization_id', 'property_id'],
      foreignTable: getTableName(properties),
      foreignColumns: ['organization_id', 'id'],
      onDelete: 'restrict',
    })
  })
})

describe('scenario voice settings', () => {
  it('names the seven written cases, the star groups and the split stars', () => {
    expect(REPLY_SCENARIO_VOICE_CASES).toEqual([
      'serious',
      'money',
      'complaint',
      'mixed',
      'praise_with_issue',
      'praise',
      'unclear',
      'stars_1_2',
      'stars_3',
      'stars_4_5',
      'star_1',
      'star_2',
      'star_4',
      'star_5',
    ])
    expect(REPLY_SCENARIO_VOICE_LANGUAGES).toEqual([
      'all',
      'en-Latn',
      'es-Latn',
      'bg-Cyrl',
    ])
    expect(REPLY_SCENARIO_VOICE_TOPICS).toEqual([
      'base',
      'parking',
      'waiting_time',
      'room_cleanliness',
    ])
  })

  it('keeps one row per account, property, case, language and topic', () => {
    expect(getTableName(replyScenarioVoices)).toBe('reply_scenario_voices')
    expect(keyColumns(replyScenarioVoices, 'reply_scenario_voices_pk')).toEqual([
      'organization_id',
      'property_id',
      'scenario',
      'language',
      'topic',
    ])
    for (const name of ['scenario', 'language', 'topic', 'settings']) {
      expect(column(replyScenarioVoices, name).notNull, name).toBe(true)
    }
    expect(column(replyScenarioVoices, 'language').hasDefault).toBe(false)
    expect(column(replyScenarioVoices, 'topic').default).toBe('base')
  })

  it('checks every key part against the closed lists', () => {
    const scenario = checkSql(replyScenarioVoices, 'reply_scenario_voices_scenario_valid')
    for (const code of REPLY_SCENARIO_VOICE_CASES) expect(scenario).toContain(`'${code}'`)
    const language = checkSql(replyScenarioVoices, 'reply_scenario_voices_language_valid')
    for (const code of REPLY_SCENARIO_VOICE_LANGUAGES)
      expect(language).toContain(`'${code}'`)
    const topic = checkSql(replyScenarioVoices, 'reply_scenario_voices_topic_valid')
    for (const code of REPLY_SCENARIO_VOICE_TOPICS) expect(topic).toContain(`'${code}'`)
    expect(topic).toContain("= 'base'")
  })

  it('holds contact and signer references in their own typed columns', () => {
    expect(column(replyScenarioVoices, 'contact_id').notNull).toBe(false)
    expect(column(replyScenarioVoices, 'signer_id').notNull).toBe(false)
    expect(column(replyScenarioVoices, 'contact_kind').default).toBe('contact')
    expect(column(replyScenarioVoices, 'signer_kind').default).toBe('signer')
    expect(
      checkSql(replyScenarioVoices, 'reply_scenario_voices_reference_kinds_valid'),
    ).toContain("'contact'")
    expect(foreignKey(replyScenarioVoices, 'reply_scenario_voices_contact_fk')).toEqual({
      columns: ['organization_id', 'property_id', 'contact_id', 'contact_kind'],
      foreignTable: 'reply_voice_details',
      foreignColumns: ['organization_id', 'property_id', 'id', 'kind'],
      onDelete: 'restrict',
    })
    expect(foreignKey(replyScenarioVoices, 'reply_scenario_voices_signer_fk')).toEqual({
      columns: ['organization_id', 'property_id', 'signer_id', 'signer_kind'],
      foreignTable: 'reply_voice_details',
      foreignColumns: ['organization_id', 'property_id', 'id', 'kind'],
      onDelete: 'restrict',
    })
  })

  it('hangs off the saved property voice of the same account', () => {
    expect(
      foreignKey(replyScenarioVoices, 'reply_scenario_voices_property_voice_fk'),
    ).toEqual({
      columns: ['organization_id', 'property_id'],
      foreignTable: 'property_reply_voices',
      foreignColumns: ['organization_id', 'property_id'],
      onDelete: 'restrict',
    })
  })
})

describe('library rotation order', () => {
  it('keeps one ordered key list per property and option set', () => {
    expect(getTableName(replyLibraryRotation)).toBe('reply_library_rotation')
    expect(keyColumns(replyLibraryRotation, 'reply_library_rotation_pk')).toEqual([
      'organization_id',
      'property_id',
      'set_key',
    ])
    expect(column(replyLibraryRotation, 'ordered_keys').getSQLType()).toBe('text[]')
    expect(
      Object.values(getTableColumns(replyLibraryRotation)).map((entry) => entry.name),
    ).toEqual(['organization_id', 'property_id', 'set_key', 'ordered_keys'])
    expect(
      checkSql(replyLibraryRotation, 'reply_library_rotation_set_key_valid'),
    ).toContain('^[0-9a-f]{64}$')
    expect(checkSql(replyLibraryRotation, 'reply_library_rotation_keys_valid')).toContain(
      'BETWEEN 1 AND 256',
    )
    expect(
      foreignKey(replyLibraryRotation, 'reply_library_rotation_property_tenant_fk'),
    ).toEqual({
      columns: ['organization_id', 'property_id'],
      foreignTable: getTableName(properties),
      foreignColumns: ['organization_id', 'id'],
      onDelete: 'restrict',
    })
  })
})

it('exposes the scoped tables through both the application and migration catalogues', () => {
  for (const catalogue of [schema, migratable]) {
    expect(catalogue.replyVoiceDetails).toBe(replyVoiceDetails)
    expect(catalogue.replyScenarioVoices).toBe(replyScenarioVoices)
    expect(catalogue.replyLibraryRotation).toBe(replyLibraryRotation)
  }
})

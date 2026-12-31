import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { getEnv } from '#/shared/config/env'
import type { Database } from '#/shared/db'
import {
  notificationPreferences,
  notificationPropertyDeliveryWindows,
  notificationUserSettings,
  properties,
} from '#/shared/db/schema'
import {
  notificationPreferenceId,
  organizationId,
  propertyId,
  userId,
} from '#/shared/domain/ids'
import { acquireTestLease, type TestLease } from '#/shared/testing/test-environment-lease'
import type {
  NotificationCategoryDefault,
  NotificationPreference,
} from '../domain/notification-types'
import * as store from './notification-preferences.server'

const ORG = organizationId('notification-preference-mute-org')
const USER = userId('notification-preference-mute-user')
const PROPERTY = propertyId('84000000-0000-4000-8000-000000000001')
const OTHER_PROPERTY = propertyId('84000000-0000-4000-8000-00000000000a')
const CREATED = new Date('2026-08-26T08:00:00.000Z')
const MUTED = new Date('2026-08-26T09:00:00.000Z')

const preference = (overrides: Partial<NotificationPreference> = {}) =>
  ({
    id: notificationPreferenceId('84000000-0000-4000-8000-000000000002'),
    userId: USER,
    organizationId: ORG,
    propertyId: PROPERTY,
    category: 'workflow_collaboration' as const,
    channel: 'in_app' as const,
    enabled: true,
    cadence: 'immediate' as const,
    createdAt: CREATED,
    updatedAt: CREATED,
    ...overrides,
  }) satisfies NotificationPreference

const categoryDefault = (
  overrides: Partial<NotificationCategoryDefault> = {},
): NotificationCategoryDefault => ({
  userId: USER,
  organizationId: ORG,
  category: 'workflow_collaboration',
  channel: 'email',
  enabled: true,
  cadence: 'daily',
  createdAt: CREATED,
  updatedAt: CREATED,
  ...overrides,
})

async function clearCategory(
  db: Database,
  user: string,
  org: string,
  property: string,
  category: NotificationPreference['category'],
) {
  for (const channel of ['in_app', 'email'] as const) {
    await store.deletePropertyPreference(db, user, org, property, category, channel)
  }
}

describe.sequential('notification preference repository (real PostgreSQL)', () => {
  let lease: TestLease
  let db: Database

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL)
    db = drizzle(lease.pool) as Database
    for (const id of [PROPERTY, OTHER_PROPERTY]) {
      await db.delete(properties).where(eq(properties.id, id))
    }
    await db.insert(properties).values([
      {
        id: PROPERTY,
        organizationId: ORG,
        name: 'Preference Test Property',
        slug: 'notification-preference-mute-test',
        timezone: 'UTC',
      },
      {
        id: OTHER_PROPERTY,
        organizationId: ORG,
        name: 'Second Preference Test Property',
        slug: 'notification-preference-mute-test-2',
        timezone: 'UTC',
      },
    ])
  })

  afterAll(async () => {
    await db
      ?.delete(notificationUserSettings)
      .where(
        and(
          eq(notificationUserSettings.userId, USER),
          eq(notificationUserSettings.organizationId, ORG),
        ),
      )
    for (const id of [PROPERTY, OTHER_PROPERTY]) {
      await db?.delete(properties).where(eq(properties.id, id))
    }
    await lease?.release()
  })

  it('preserves delivery settings when an existing category is muted', async () => {
    const original = await store.upsert(db, preference())
    const muted = await store.upsertEnabled(
      db,
      preference({
        id: notificationPreferenceId('84000000-0000-4000-8000-000000000003'),
        enabled: false,
        cadence: 'daily',
        createdAt: MUTED,
        updatedAt: MUTED,
      }),
    )

    expect(muted).toMatchObject({
      id: original.id,
      enabled: false,
      cadence: 'immediate',
      createdAt: CREATED,
      updatedAt: MUTED,
    })
  })

  it("finds and removes one Property's own row, leaving the other Property alone", async () => {
    await store.upsert(db, preference({ enabled: false }))
    await store.upsert(
      db,
      preference({
        id: notificationPreferenceId('84000000-0000-4000-8000-00000000000b'),
        propertyId: OTHER_PROPERTY,
        enabled: false,
      }),
    )
    const find = (property: string) =>
      store.findPropertyPreference(
        db,
        USER,
        ORG,
        property,
        'workflow_collaboration',
        'in_app',
      )

    expect(await find(PROPERTY)).toMatchObject({ enabled: false })

    await store.deletePropertyPreference(
      db,
      USER,
      ORG,
      PROPERTY,
      'workflow_collaboration',
      'in_app',
    )

    expect(await find(PROPERTY)).toBeNull()
    expect(await find(OTHER_PROPERTY)).toMatchObject({ enabled: false })
    await store.deletePropertyPreference(
      db,
      USER,
      ORG,
      OTHER_PROPERTY,
      'workflow_collaboration',
      'in_app',
    )
  })

  it('rejects non-configurable categories and enforces required channels at the database boundary', async () => {
    const base = {
      userId: USER,
      organizationId: ORG,
      propertyId: PROPERTY,
      enabled: false,
      cadence: 'immediate',
      createdAt: CREATED,
      updatedAt: CREATED,
    }

    await expect(
      db.insert(notificationPreferences).values({
        ...base,
        id: notificationPreferenceId('84000000-0000-4000-8000-000000000004'),
        category: 'mandatory',
        channel: 'email',
      }),
    ).rejects.toMatchObject({
      cause: {
        constraint: 'notification_preferences_configurable_category_check',
      },
    })

    await expect(
      db.insert(notificationPreferences).values({
        ...base,
        id: notificationPreferenceId('84000000-0000-4000-8000-000000000005'),
        category: 'urgent_operational',
        channel: 'in_app',
      }),
    ).rejects.toMatchObject({
      cause: { constraint: 'notification_preferences_required_enabled' },
    })

    await expect(
      db.insert(notificationPreferences).values({
        ...base,
        id: notificationPreferenceId('84000000-0000-4000-8000-000000000006'),
        category: 'urgent_operational',
        channel: 'email',
      }),
    ).resolves.toBeDefined()
  })
})

// ADR 0046, amended 2026-09-23 — quiet hours, the urgent bypass and the
// per-category default a new Property inherits.
describe.sequential('personal notification delivery (real PostgreSQL)', () => {
  let lease: TestLease
  let db: Database

  const clean = async () => {
    await db
      .delete(notificationPropertyDeliveryWindows)
      .where(eq(notificationPropertyDeliveryWindows.userId, USER))
    await db
      .delete(notificationPreferences)
      .where(eq(notificationPreferences.userId, USER))
    await db
      .delete(notificationUserSettings)
      .where(eq(notificationUserSettings.userId, USER))
  }

  beforeAll(async () => {
    lease = await acquireTestLease(getEnv().DATABASE_URL)
    db = drizzle(lease.pool) as Database
    for (const id of [PROPERTY, OTHER_PROPERTY]) {
      await db.delete(properties).where(eq(properties.id, id))
    }
    await db.insert(properties).values([
      {
        id: PROPERTY,
        organizationId: ORG,
        name: 'Personal Window Property',
        slug: 'notification-personal-window-test',
        timezone: 'UTC',
      },
      {
        id: OTHER_PROPERTY,
        organizationId: ORG,
        name: 'Personal Window Property Two',
        slug: 'notification-personal-window-test-2',
        timezone: 'UTC',
      },
    ])
  })

  beforeEach(clean)

  afterAll(async () => {
    await clean()
    for (const id of [PROPERTY, OTHER_PROPERTY]) {
      await db?.delete(properties).where(eq(properties.id, id))
    }
    await lease?.release()
  })

  const savePersonalWindow = async (
    start: string | null,
    end: string | null,
    urgentBypassEnabled = false,
  ) => {
    await store.upsertUserSettings(db, {
      userId: USER,
      organizationId: ORG,
      locale: 'en',
      timezone: 'Europe/Sofia',
      quietHoursStart: start,
      quietHoursEnd: end,
      urgentBypassEnabled,
      createdAt: CREATED,
      updatedAt: CREATED,
    })
  }

  it("gives every property the person's own window when none overrides it", async () => {
    await savePersonalWindow('22:00', '07:00', true)

    await expect(store.resolveDeliveryWindow(db, USER, ORG, PROPERTY)).resolves.toEqual({
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      urgentBypassEnabled: true,
    })
    await expect(
      store.resolveDeliveryWindow(db, USER, ORG, OTHER_PROPERTY),
    ).resolves.toEqual({
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      urgentBypassEnabled: true,
    })
  })

  it("replaces the person's window whole at a property that overrides it", async () => {
    await savePersonalWindow('22:00', '07:00', true)
    await store.upsertPropertyDeliveryWindow(db, {
      userId: USER,
      organizationId: ORG,
      propertyId: PROPERTY,
      quietHoursStart: null,
      quietHoursEnd: null,
      urgentBypassEnabled: false,
      createdAt: CREATED,
      updatedAt: CREATED,
    })

    // The override says "hold nothing back here", and it takes the bypass with
    // it: an override is one deliberate answer, not a patch of three fields.
    await expect(store.resolveDeliveryWindow(db, USER, ORG, PROPERTY)).resolves.toEqual({
      quietHoursStart: null,
      quietHoursEnd: null,
      urgentBypassEnabled: false,
    })
    // The digest passes no property, so no override can reach it.
    await expect(store.resolveDeliveryWindow(db, USER, ORG, null)).resolves.toEqual({
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      urgentBypassEnabled: true,
    })
  })

  it('follows the person again once the override is removed', async () => {
    await savePersonalWindow('22:00', '07:00')
    await store.upsertPropertyDeliveryWindow(db, {
      userId: USER,
      organizationId: ORG,
      propertyId: PROPERTY,
      quietHoursStart: '01:00',
      quietHoursEnd: '02:00',
      urgentBypassEnabled: false,
      createdAt: CREATED,
      updatedAt: CREATED,
    })

    const reviewed = {
      updatedAt: CREATED.toISOString(),
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      urgentBypassEnabled: false,
    }
    await expect(
      store.followPersonalWindow(db, USER, ORG, PROPERTY, {
        ...reviewed,
        urgentBypassEnabled: true,
      }),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(store.findPropertyDeliveryWindows(db, USER, ORG)).resolves.toHaveLength(
      1,
    )
    await store.followPersonalWindow(db, USER, ORG, PROPERTY, reviewed)

    await expect(
      store.resolveDeliveryWindow(db, USER, ORG, PROPERTY),
    ).resolves.toMatchObject({
      quietHoursStart: '22:00',
    })
    await expect(store.findPropertyDeliveryWindows(db, USER, ORG)).resolves.toEqual([])
  })

  it('refuses a stored window that starts and ends at the same time', async () => {
    await expect(
      db.insert(notificationUserSettings).values({
        userId: USER,
        organizationId: ORG,
        quietHoursStart: '22:00',
        quietHoursEnd: '22:00',
      }),
    ).rejects.toMatchObject({
      cause: { constraint: 'notification_user_settings_quiet_distinct' },
    })

    await expect(
      db.insert(notificationPropertyDeliveryWindows).values({
        userId: USER,
        organizationId: ORG,
        propertyId: PROPERTY,
        quietHoursStart: '22:00',
      }),
    ).rejects.toMatchObject({
      cause: { constraint: 'notification_property_delivery_windows_quiet_pair' },
    })
  })

  // Migration 0063 writes `portal_goals` rows while an old web server is still
  // serving (ADR 0046, amended 2026-10-17). Its reads only cast the stored
  // category, and its settings page draws the categories it knows, so the
  // copied rows must come back as rows, never as an error.
  it('an old web reads portal_goals rows without throwing', async () => {
    const copied = {
      userId: USER,
      organizationId: ORG,
      enabled: false,
      cadence: 'daily',
      createdAt: CREATED,
      updatedAt: CREATED,
    }
    for (const category of ['recognition', 'portal_goals']) {
      await db
        .insert(notificationPreferences)
        .values({ ...copied, propertyId: PROPERTY, category, channel: 'in_app' })
      await db
        .insert(notificationPreferences)
        .values({ ...copied, propertyId: null, category, channel: 'email' })
    }

    const stored = await store.findByUser(db, USER, ORG)
    const storedDefaults = await store.findCategoryDefaults(db, USER, ORG)

    expect(
      stored.map(({ category, channel, enabled }) => ({ category, channel, enabled })),
    ).toEqual(
      expect.arrayContaining([
        { category: 'recognition', channel: 'in_app', enabled: false },
        { category: 'portal_goals', channel: 'in_app', enabled: false },
      ]),
    )
    expect(stored).toHaveLength(2)
    expect(storedDefaults.map(({ category }) => category).sort()).toEqual([
      'portal_goals',
      'recognition',
    ])
    // Each goal's row answers for itself at delivery.
    await expect(
      store.resolveForDelivery(db, USER, ORG, PROPERTY, 'portal_goals', 'in_app'),
    ).resolves.toEqual({ enabled: false, cadence: 'daily' })
    await expect(
      store.resolveForDelivery(db, USER, ORG, OTHER_PROPERTY, 'portal_goals', 'email'),
    ).resolves.toEqual({ enabled: false, cadence: 'daily' })
  })

  it("gives a property with no row of its own the person's category default", async () => {
    await store.saveCategoryDefault(db, categoryDefault({ enabled: true }), PROPERTY)

    // A Property added or reassigned since falls to the default, not to ADR
    // 0046's versioned "email off" — the reason a brand-new Property used to
    // behave like a Property nobody had configured.
    await expect(
      store.resolveForDelivery(
        db,
        USER,
        ORG,
        OTHER_PROPERTY,
        'workflow_collaboration',
        'email',
      ),
    ).resolves.toEqual({ enabled: true, cadence: 'daily' })
  })

  it("lets one property's own row override the person's default", async () => {
    await store.saveCategoryDefault(
      db,
      categoryDefault({ enabled: true }),
      OTHER_PROPERTY,
    )
    await store.upsert(
      db,
      preference({
        id: notificationPreferenceId('84000000-0000-4000-8000-00000000000b'),
        channel: 'email',
        enabled: false,
        cadence: 'daily',
      }),
    )

    await expect(
      store.resolveForDelivery(
        db,
        USER,
        ORG,
        PROPERTY,
        'workflow_collaboration',
        'email',
      ),
    ).resolves.toEqual({ enabled: false, cadence: 'daily' })
    await expect(
      store.resolveForDelivery(
        db,
        USER,
        ORG,
        OTHER_PROPERTY,
        'workflow_collaboration',
        'email',
      ),
    ).resolves.toEqual({ enabled: true, cadence: 'daily' })
  })

  // D7: a default never deletes another Property's exception.
  it("keeps other properties' own rows, and lets the property it came from follow it", async () => {
    const own = (id: string, propertyId: typeof PROPERTY) =>
      store.upsert(
        db,
        preference({
          id: notificationPreferenceId(id),
          propertyId,
          channel: 'email',
          enabled: false,
          cadence: 'daily',
        }),
      )
    await own('84000000-0000-4000-8000-00000000000c', PROPERTY)
    await own('84000000-0000-4000-8000-00000000000d', OTHER_PROPERTY)

    await store.saveCategoryDefault(db, categoryDefault({ enabled: true }), PROPERTY)

    await expect(
      store.resolveForDelivery(
        db,
        USER,
        ORG,
        PROPERTY,
        'workflow_collaboration',
        'email',
      ),
    ).resolves.toEqual({ enabled: true, cadence: 'daily' })
    await expect(
      store.resolveForDelivery(
        db,
        USER,
        ORG,
        OTHER_PROPERTY,
        'workflow_collaboration',
        'email',
      ),
    ).resolves.toEqual({ enabled: false, cadence: 'daily' })
    await clearCategory(db, USER, ORG, OTHER_PROPERTY, 'workflow_collaboration')
  })

  it('resets only the reviewed channel and refuses a later mute or default change', async () => {
    await store.upsert(
      db,
      preference({
        id: notificationPreferenceId('84000000-0000-4000-8000-00000000000e'),
      }),
    )
    await store.upsert(
      db,
      preference({
        id: notificationPreferenceId('84000000-0000-4000-8000-00000000000f'),
        channel: 'email',
        enabled: true,
      }),
    )
    await store.upsert(
      db,
      preference({
        id: notificationPreferenceId('84000000-0000-4000-8000-000000000010'),
        category: 'recognition',
      }),
    )

    const reviewed = {
      propertyId: PROPERTY,
      category: 'workflow_collaboration',
      channel: 'in_app',
      preferenceId: '84000000-0000-4000-8000-00000000000e',
      updatedAt: CREATED.toISOString(),
      defaultUpdatedAt: null,
    } as const
    await store.upsertEnabled(db, preference({ enabled: false, updatedAt: MUTED }))
    await expect(
      store.resetPropertyCategory(db, USER, ORG, reviewed),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    await store.saveCategoryDefault(db, categoryDefault({ channel: 'in_app' }), null)
    const muted = { ...reviewed, updatedAt: MUTED.toISOString() }
    await expect(store.resetPropertyCategory(db, USER, ORG, muted)).rejects.toMatchObject(
      { code: 'invalid_input' },
    )
    const confirmed = { ...muted, defaultUpdatedAt: CREATED.toISOString() }
    await expect(
      store.resetPropertyCategory(db, 'another', ORG, confirmed),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(
      store.resetPropertyCategory(db, USER, 'another', confirmed),
    ).rejects.toMatchObject({ code: 'invalid_input' })
    await store.resetPropertyCategory(db, USER, ORG, confirmed)
    expect(await store.findByUser(db, USER, ORG)).toHaveLength(2)
    const [email] = (await store.findByUser(db, USER, ORG)).filter(
      (row) => row.channel === 'email',
    )
    const personal = (await store.findCategoryDefaults(db, USER, ORG)).find(
      (row) => row.channel === 'email',
    )
    await store.resetPropertyCategory(db, USER, ORG, {
      ...reviewed,
      channel: 'email',
      preferenceId: email!.id,
      defaultUpdatedAt: personal?.updatedAt.toISOString() ?? null,
    })

    const left = await store.findByUser(db, USER, ORG)
    expect(left.map((row) => [row.category, row.channel])).toEqual([
      ['recognition', 'in_app'],
    ])
    await clearCategory(db, USER, ORG, PROPERTY, 'recognition')
  })

  it('isolates defaults, preference mutations and quiet windows by user and Organization', async () => {
    const otherOrg = organizationId('notification-preference-isolation-org')
    const otherUser = userId('notification-preference-isolation-user')
    const otherProperty = propertyId('84000000-0000-4000-8000-000000000011')
    const scopes = [
      { user: USER, org: ORG, property: PROPERTY },
      { user: USER, org: otherOrg, property: otherProperty },
      { user: otherUser, org: ORG, property: PROPERTY },
    ]
    const reviewed = {
      updatedAt: CREATED.toISOString(),
      quietHoursStart: null,
      quietHoursEnd: null,
      urgentBypassEnabled: false,
    }
    await db.insert(properties).values({
      id: otherProperty,
      organizationId: otherOrg,
      name: 'Isolated Preference Property',
      slug: 'notification-preference-isolation',
      timezone: 'UTC',
    })
    try {
      for (const [index, scope] of scopes.entries()) {
        await store.saveCategoryDefault(
          db,
          categoryDefault({
            userId: scope.user,
            organizationId: scope.org,
            enabled: false,
          }),
          scope.property,
        )
        await store.upsert(
          db,
          preference({
            id: notificationPreferenceId(`84000000-0000-4000-8000-00000000002${index}`),
            userId: scope.user,
            organizationId: scope.org,
            propertyId: scope.property,
            channel: 'email',
          }),
        )
        await store.upsertPropertyDeliveryWindow(db, {
          userId: scope.user,
          organizationId: scope.org,
          propertyId: scope.property,
          quietHoursStart: '01:00',
          quietHoursEnd: '02:00',
          urgentBypassEnabled: true,
          createdAt: CREATED,
          updatedAt: CREATED,
        })
        await expect(store.findByUser(db, scope.user, scope.org)).resolves.toHaveLength(1)
        await expect(
          store.findCategoryDefaults(db, scope.user, scope.org),
        ).resolves.toHaveLength(1)
        await expect(
          store.findPropertyDeliveryWindows(db, scope.user, scope.org),
        ).resolves.toHaveLength(1)
      }

      // A mismatched Organization cannot read or remove the other account's row.
      await expect(
        store.findPropertyPreference(
          db,
          USER,
          ORG,
          otherProperty,
          'workflow_collaboration',
          'email',
        ),
      ).resolves.toBeNull()
      await expect(
        store.resolveDeliveryWindow(db, USER, ORG, otherProperty),
      ).resolves.toMatchObject({ quietHoursStart: null })
      await store.deletePropertyPreference(
        db,
        USER,
        ORG,
        otherProperty,
        'workflow_collaboration',
        'email',
      )
      await clearCategory(db, USER, ORG, otherProperty, 'workflow_collaboration')
      await expect(
        store.followPersonalWindow(db, USER, ORG, otherProperty, reviewed),
      ).rejects.toMatchObject({ code: 'invalid_input' })

      // Applying a default, resetting and undoing a mute must also leave another
      // user's own row at this very Property untouched.
      await store.saveCategoryDefault(db, categoryDefault({ enabled: false }), PROPERTY)
      await store.upsert(db, preference({ channel: 'email' }))
      await store.upsertEnabled(db, preference({ channel: 'email', enabled: false }))
      await store.deletePropertyPreference(
        db,
        USER,
        ORG,
        PROPERTY,
        'workflow_collaboration',
        'email',
      )
      await store.upsert(db, preference({ channel: 'email' }))
      await clearCategory(db, USER, ORG, PROPERTY, 'workflow_collaboration')
      await store.followPersonalWindow(db, USER, ORG, PROPERTY, reviewed)
      await expect(store.findByUser(db, USER, ORG)).resolves.toEqual([])
      await expect(store.findPropertyDeliveryWindows(db, USER, ORG)).resolves.toEqual([])

      for (const scope of scopes.slice(1)) {
        await expect(store.findByUser(db, scope.user, scope.org)).resolves.toEqual([
          expect.objectContaining({
            enabled: true,
            cadence: 'immediate',
            propertyId: scope.property,
          }),
        ])
        await expect(
          store.findCategoryDefaults(db, scope.user, scope.org),
        ).resolves.toEqual([
          expect.objectContaining({ enabled: false, cadence: 'daily' }),
        ])
        await expect(
          store.resolveForDelivery(
            db,
            scope.user,
            scope.org,
            scope.property,
            'workflow_collaboration',
            'email',
          ),
        ).resolves.toEqual({ enabled: true, cadence: 'immediate' })
        await expect(
          store.findPropertyDeliveryWindows(db, scope.user, scope.org),
        ).resolves.toHaveLength(1)
        await expect(
          store.resolveDeliveryWindow(db, scope.user, scope.org, scope.property),
        ).resolves.toEqual({
          quietHoursStart: '01:00',
          quietHoursEnd: '02:00',
          urgentBypassEnabled: true,
        })
      }
    } finally {
      for (const scope of scopes) {
        await clearCategory(
          db,
          scope.user,
          scope.org,
          scope.property,
          'workflow_collaboration',
        )
        const remaining = await store.findPropertyDeliveryWindows(
          db,
          scope.user,
          scope.org,
        )
        if (remaining.some((row) => row.propertyId === scope.property)) {
          await store.followPersonalWindow(
            db,
            scope.user,
            scope.org,
            scope.property,
            reviewed,
          )
        }
      }
      await db.delete(properties).where(eq(properties.id, otherProperty))
    }
  })
})

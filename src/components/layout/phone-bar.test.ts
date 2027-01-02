import { describe, expect, it } from 'vitest'
import type { PageIdentity } from './page-identity'
import { phoneBar } from './phone-bar'

const members: PageIdentity = { title: 'Members', tier: 'narrow', under: 'settings' }
const profile: PageIdentity = { title: 'Profile', tier: 'narrow', under: 'settings' }
const replies: PageIdentity = { title: 'Replies', tier: 'narrow', under: 'property' }

const accounts = [
  { key: '/settings/profile', group: 'Only you' },
  { key: '/settings/members', group: 'All properties' },
]
const toSettings = { to: '/settings', label: 'Back to settings' }

type Case = Readonly<{
  name: string
  pathname: string
  page: PageIdentity | undefined
  rows?: typeof accounts
  properties?: number
  admin?: boolean
  title: string
  settingsTitle: string
  group: string | undefined
  back: typeof toSettings | null
}>

const onMembers = { pathname: '/settings/members', page: members, back: toSettings }
const asMembers = { title: 'Members', settingsTitle: 'Settings' }

const cases: readonly Case[] = [
  {
    ...onMembers,
    name: 'the members of several properties',
    title: 'Team',
    settingsTitle: 'Team',
    group: 'All properties',
  },
  {
    ...onMembers,
    ...asMembers,
    name: 'the members of the one property',
    properties: 1,
    group: 'All properties',
  },
  {
    ...onMembers,
    ...asMembers,
    name: 'members before there is a property',
    properties: 0,
    group: 'All properties',
  },
  {
    ...onMembers,
    ...asMembers,
    name: 'members without a row or the right to update the organization',
    rows: [],
    admin: false,
    group: 'All properties',
  },
  {
    name: 'an account page',
    pathname: '/settings/profile',
    page: profile,
    title: 'Profile',
    settingsTitle: 'Settings',
    group: 'Only you',
    back: toSettings,
  },
  {
    name: 'a property settings page',
    pathname: '/properties/p1/settings/replies',
    page: replies,
    title: 'Replies',
    settingsTitle: 'Settings',
    group: undefined,
    back: toSettings,
  },
  {
    name: 'an address with no page',
    pathname: '/nowhere',
    page: undefined,
    title: 'Page not found',
    settingsTitle: 'Settings',
    group: undefined,
    back: null,
  },
]

describe('phoneBar', () => {
  it.each(cases)(
    'names $name',
    ({ pathname, page, rows, properties, admin, ...expected }) => {
      const bar = phoneBar({
        pathname,
        page,
        accounts: rows ?? accounts,
        propertyCount: properties ?? 3,
        canUpdateOrganization: admin ?? true,
      })

      expect({ settingsTitle: bar.settingsTitle, ...bar.phone }).toEqual({
        title: expected.title,
        settingsTitle: expected.settingsTitle,
        group: expected.group,
        back: expected.back,
      })
    },
  )
})

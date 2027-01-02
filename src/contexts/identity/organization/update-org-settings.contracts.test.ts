import { describe, expect, it } from 'vitest'
import { updateOrgSettingsSchema } from './update-org-settings.contracts'

const identityUpdate = {
  name: 'Meridian Hotels',
  contactEmail: 'operations@meridian.example',
}

describe('updateOrgSettingsSchema beta contract', () => {
  it('accepts organization identity fields', () => {
    expect(updateOrgSettingsSchema.parse(identityUpdate)).toEqual(identityUpdate)
  })

  it('refuses a slug, which is fixed when the organization is created', () => {
    const result = updateOrgSettingsSchema.safeParse({
      ...identityUpdate,
      slug: 'meridian-hotels',
    })

    expect(result.error?.issues).toMatchObject([
      { code: 'unrecognized_keys', keys: ['slug'] },
    ])
  })
})

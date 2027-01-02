import { describe, expect, it } from 'vitest'
import { updateOrganizationInputSchema } from './organizations.update'

describe('updateOrganizationInputSchema beta contract', () => {
  it('retains active identity and logo settings', () => {
    expect(
      updateOrganizationInputSchema.safeParse({
        name: 'Meridian Hotels',
        logo: null,
      }).success,
    ).toBe(true)
  })

  it('refuses a slug, which is fixed when the organization is created', () => {
    const result = updateOrganizationInputSchema.safeParse({
      name: 'Meridian Hotels',
      slug: 'meridian-hotels',
    })

    expect(result.error?.issues).toMatchObject([
      { code: 'unrecognized_keys', keys: ['slug'] },
    ])
  })
})

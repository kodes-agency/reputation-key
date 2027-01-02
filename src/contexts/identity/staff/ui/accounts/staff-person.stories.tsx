import type { Meta, StoryObj } from '@storybook/react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'
import {
  StaffManagerStory,
  STAFF_STORY_MEMBERS,
  STAFF_VIEWPORTS,
} from '../../../../../../.storybook/staff-manager-fixtures'
import type { StaffMember } from './staff-account-view'
function Scene({
  access = 'active',
  code = null,
  canInvite = true,
  fewRatings = false,
}: Readonly<{
  access?: StaffMember['access']
  code?: string | null
  canInvite?: boolean
  fewRatings?: boolean
}>) {
  return (
    <StaffManagerStory
      initialPersonId="person-0"
      canInvite={canInvite}
      fewRatings={fewRatings}
      members={[
        {
          ...STAFF_STORY_MEMBERS[0]!,
          access,
          code,
          operationId: access === 'failed' ? 'operation' : null,
          step: access === 'failed' ? 'publication' : null,
        },
      ]}
    />
  )
}
const meta = {
  title: 'Staff/Person',
  component: Scene,
  parameters: { layout: 'fullscreen', viewport: { viewports: STAFF_VIEWPORTS } },
} satisfies Meta<typeof Scene>
export default meta
type Story = StoryObj<typeof meta>
export const SignedIn: Story = {
  play: async () => {
    const ui = within(await screen.findByRole('dialog', { name: 'Ana Jones' }))
    await expect(ui.getByText(/Signed in/u)).toBeVisible()
    await expect(ui.getByRole('link', { name: 'View and print' })).toBeVisible()
    await expect(ui.getByText('Maya Chen')).toBeVisible()
    await userEvent.click(ui.getByRole('button', { name: 'Rename' }))
    await expect(ui.getByRole('textbox', { name: 'Name' })).toBeVisible()
  },
}
export const Invited: Story = {
  args: { access: 'invited' },
  play: async () => {
    const ui = within(await screen.findByRole('dialog', { name: 'Ana Jones' }))
    await userEvent.click(ui.getByRole('button', { name: 'Change email' }))
    await expect(ui.getByRole('textbox', { name: 'New email' })).toBeVisible()
  },
}
export const Expired: Story = { args: { access: 'invite_expired' } }
export const Failed: Story = { args: { access: 'failed', code: 'guest_wording_missing' } }
export const SendFailed: Story = {
  args: { access: 'invited', code: 'invitation_delivery_failed' },
}
export const PropertyManager: Story = {
  decorators: [withRole('PropertyManager')],
  args: { access: 'invited' },
}
export const ReadOnly: Story = { args: { canInvite: false } }
/** Opening starts on the person's name, so no icon's label opens by itself. */
const opensOnTheName: Story['play'] = async () => {
  const ui = within(await screen.findByRole('dialog', { name: 'Ana Jones' }))
  await waitFor(() =>
    expect(ui.getByRole('heading', { name: 'Ana Jones' })).toHaveFocus(),
  )
  await expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull()
}
export const Narrow320: Story = {
  globals: { viewport: { value: 'narrow', isRotated: false } },
  play: opensOnTheName,
}
export const Phone375: Story = {
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: opensOnTheName,
}
export const Tablet768: Story = {
  globals: { viewport: { value: 'tablet', isRotated: false } },
}
export const Desktop1440: Story = {
  globals: { viewport: { value: 'desktop', isRotated: false } },
}
/** Compare on: this month so far against the same days of last month, count and percent. */
export const ComparedWithLastMonth: Story = {
  play: async () => {
    const ui = within(await screen.findByRole('dialog', { name: 'Ana Jones' }))
    await userEvent.click(await ui.findByRole('switch', { name: 'Compare' }))
    await expect(
      await ui.findByText(/This month so far, Nov 1 – Nov 9, against Oct 1 – Oct 9/u),
    ).toBeVisible()
    await expect((await ui.findAllByText(/vs last month/u)).length).toBeGreaterThan(0)
  },
}
export const ComparedNarrow320: Story = {
  ...ComparedWithLastMonth,
  globals: { viewport: { value: 'narrow' } },
}
/** Under 5 ratings in a period: short counts in the tile, the reason once below the strip. */
export const ComparedFewRatingsNarrow320: Story = {
  args: { fewRatings: true },
  globals: { viewport: { value: 'narrow' } },
  play: async () => {
    const ui = within(await screen.findByRole('dialog', { name: 'Ana Jones' }))
    await userEvent.click(await ui.findByRole('switch', { name: 'Compare' }))
    await expect(await ui.findByText('3 ratings, 2 last month')).toBeVisible()
    await expect(
      ui.getAllByText(/The average shows from 5 ratings in each/u),
    ).toHaveLength(1)
  },
}

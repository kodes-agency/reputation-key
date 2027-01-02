// A destination that belongs to one property, opened while none is in view: the menu
// asks which property and then goes there. The rail, the collapsed rail, the phone
// menu and the phone bar ask the same question.
import type { Meta, StoryObj } from '@storybook/react'
import { useBlocker } from '@tanstack/react-router'
import { useRef, type ComponentProps } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ManagerPhoneNav, ManagerSidebar } from './manager-sidebar'
import {
  acmeHotelId,
  globexId,
  inSidebar,
  lastVisitCountZero,
  organizationName,
  properties,
  withRoleAt,
} from '../../../.storybook/manager-sidebar-story-kit'
import { expectLastOptionInReach } from '../../../.storybook/play-helpers'

const LONGEST_NAME =
  'The Grand Riverside Boulevard Hotel, Conference Centre and Rooftop Spa Resort'

const NAMES = [
  'Rila Grand Hotel',
  LONGEST_NAME,
  'Black Sea Residence',
  'Hotel Ambiance',
  'The Grand Harborline Inn and Suites Millbrook Near The Old Arboretum',
]

const idOf = (index: number) =>
  `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`

/** So many properties: the kit's three, the long names, then numbered ones. */
function portfolio(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const name = NAMES[index - properties.length] ?? `Seaview Hotel ${index + 1}`
    return properties[index] ?? { id: idOf(index), name, slug: `property-${index + 1}` }
  })
}

/** The rail with the page beside it, and the phone bar under the page, as the shell has them. */
function Shell(props: ComponentProps<typeof ManagerSidebar>) {
  return (
    <>
      <ManagerSidebar {...props} />
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="flex-1" />
        <ManagerPhoneNav properties={props.properties} removed={props.removed} />
      </div>
    </>
  )
}

const meta: Meta<typeof ManagerSidebar> = {
  title: 'Layout/ManagerSidebar choosing a property',
  component: ManagerSidebar,
  parameters: { layout: 'fullscreen' },
  decorators: [inSidebar],
  render: (args) => <Shell {...args} />,
}
export default meta
type Story = StoryObj<typeof ManagerSidebar>

const withProperties = (count: number) => ({
  properties: portfolio(count),
  organizationName,
  getLastVisitCount: lastVisitCountZero,
})

const PHONE = { viewport: { defaultViewport: 'mobileStaff' } }

const pageOf = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)

/** Opens the question from a row or a bar button and returns what it shows. */
async function ask(canvasElement: HTMLElement, name: string) {
  const page = pageOf(canvasElement)
  await userEvent.click(await page.findByRole('button', { name }))
  return expectQuestion(canvasElement)
}

async function expectQuestion(canvasElement: HTMLElement) {
  const question = await pageOf(canvasElement).findByRole('dialog', {
    name: 'Which property?',
  })
  await waitFor(() => expect(question).toContainElement(question.querySelector(':focus')))
  return question
}

async function expectOpened(canvasElement: HTMLElement, path: string) {
  const page = pageOf(canvasElement)
  await waitFor(() => expect(page.getByTestId('story-location').textContent).toBe(path))
  await waitFor(() => expect(page.queryByRole('dialog')).toBeNull())
  // Nothing left behind may swallow the next tap.
  await waitFor(() =>
    expect(getComputedStyle(canvasElement.ownerDocument.body).pointerEvents).toBe('auto'),
  )
}

/** The button that asked is a link now, and has the focus: the keyboard goes on from there. */
async function expectFocusOnLink(canvasElement: HTMLElement, name: string) {
  const link = await within(canvasElement).findByRole('link', { name, current: 'page' })
  await waitFor(() => expect(link).toHaveFocus())
}

/** The question stays inside the window, whatever it was opened from. */
async function expectInsideWindow(question: HTMLElement) {
  await waitFor(() => {
    const { top, right, bottom, left } = question.getBoundingClientRect()
    expect(top).toBeGreaterThanOrEqual(0)
    expect(left).toBeGreaterThanOrEqual(0)
    expect(right).toBeLessThanOrEqual(window.innerWidth)
    expect(bottom).toBeLessThanOrEqual(window.innerHeight)
  })
}

export const TwoProperties: Story = {
  args: withProperties(2),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  play: async ({ canvasElement }) => {
    const question = within(await ask(canvasElement, 'Customer voice'))
    expect(question.queryByRole('combobox')).toBeNull()
    await userEvent.click(question.getByRole('option', { name: 'Globex HQ' }))
    await expectOpened(canvasElement, `/properties/${globexId}/guests`)
    expect(
      within(canvasElement).getByRole('link', {
        name: 'Customer voice',
        current: 'page',
      }),
    ).toBeVisible()
  },
}

/** Seven names are read at a glance: no search field, and the keyboard is in the list. */
export const SevenPropertiesByKeyboard: Story = {
  args: withProperties(7),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  play: async ({ canvasElement }) => {
    const team = await within(canvasElement).findByRole('button', { name: 'Team' })
    team.focus()
    await userEvent.keyboard('{Enter}')
    const question = within(await expectQuestion(canvasElement))
    expect(question.queryByRole('combobox')).toBeNull()
    // In the order of their names.
    expect(question.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Acme Hotel',
      'Black Sea Residence',
      'Globex HQ',
      'Hotel Ambiance',
      'Initech Offices',
      'Rila Grand Hotel',
      LONGEST_NAME,
    ])
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expectOpened(canvasElement, `/properties/${globexId}/people`)
    await expectFocusOnLink(canvasElement, 'Team')
    await userEvent.tab()
    expect(within(canvasElement).getByRole('link', { name: 'Portals' })).toHaveFocus()
  },
}

/** A page with unsaved words: the person stays there the first time they are asked. */
function ShellThatStaysOnce(props: ComponentProps<typeof ManagerSidebar>) {
  const stayed = useRef(false)
  useBlocker({
    shouldBlockFn: () => {
      const stays = !stayed.current
      stayed.current = true
      return stays
    },
  })
  return <Shell {...props} />
}

/** An answer that led nowhere must not pull the focus to its row later. */
export const FocusGoesToThePageThatOpened: Story = {
  args: withProperties(2),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  render: (args) => <ShellThatStaysOnce {...args} />,
  play: async ({ canvasElement }) => {
    const overview = within(await ask(canvasElement, 'Overview'))
    await userEvent.click(overview.getByRole('option', { name: 'Acme Hotel' }))
    await expectOpened(canvasElement, '/properties')

    const voice = within(await ask(canvasElement, 'Customer voice'))
    await userEvent.click(voice.getByRole('option', { name: 'Acme Hotel' }))
    await expectOpened(canvasElement, `/properties/${acmeHotelId}/guests`)
    await expectFocusOnLink(canvasElement, 'Customer voice')
  },
}

export const EightPropertiesHaveASearch: Story = {
  args: withProperties(8),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  play: async ({ canvasElement }) => {
    const question = within(await ask(canvasElement, 'Overview'))
    const search = question.getByPlaceholderText('Search properties')
    expect(search).toHaveFocus()
    await userEvent.type(search, 'acme')
    await waitFor(() => expect(question.getAllByRole('option')).toHaveLength(1))
    await userEvent.click(question.getByRole('option', { name: 'Acme Hotel' }))
    await expectOpened(canvasElement, `/properties/${acmeHotelId}`)
  },
}

export const CollapsedRailSixtyProperties: Story = {
  args: withProperties(60),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  parameters: { sidebarDefaultOpen: false },
  play: async ({ canvasElement }) => {
    await expectInsideWindow(await ask(canvasElement, 'Google profile'))
  },
}

/** With one property there is nothing to ask. */
export const PhoneBarOneProperty: Story = {
  args: withProperties(1),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const bar = within(
      await within(canvasElement).findByRole('navigation', { name: 'Quick navigation' }),
    )
    expect(bar.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      `/properties/${acmeHotelId}`,
    )
    expect(bar.getByRole('link', { name: 'Voice' })).toHaveAttribute(
      'href',
      `/properties/${acmeHotelId}/guests`,
    )
  },
}

export const PhoneBarNoProperties: Story = {
  args: withProperties(0),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByTestId('story-location')).toHaveTextContent('/properties')
    expect(canvas.queryByRole('navigation', { name: 'Quick navigation' })).toBeNull()
  },
}

export const PhoneBarAllProperties: Story = {
  args: withProperties(2),
  decorators: [withRoleAt('PropertyManager', '/inbox')],
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const bar = within(
      await canvas.findByRole('navigation', { name: 'Quick navigation' }),
    )
    expect(bar.getByRole('link', { name: 'Inbox', current: 'page' })).toBeVisible()
    expect(bar.getByRole('button', { name: 'Overview' })).toBeVisible()
    expect(bar.getByRole('button', { name: 'More' })).toBeVisible()

    const question = within(await ask(canvasElement, 'Voice'))
    await userEvent.click(question.getByRole('option', { name: 'Acme Hotel' }))
    await expectOpened(canvasElement, `/properties/${acmeHotelId}/guests`)
    await expectFocusOnLink(canvasElement, 'Voice')
  },
}

/** The narrowest phone, the longest names: the question stays open for the width check. */
export const PhoneBarLongNames: Story = {
  args: withProperties(8),
  decorators: [withRoleAt('PropertyManager', '/properties')],
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    await expectInsideWindow(await ask(canvasElement, 'Voice'))
  },
}

async function openPhoneMenu(canvasElement: HTMLElement) {
  const page = pageOf(canvasElement)
  await userEvent.click(await page.findByRole('button', { name: 'More' }))
  await page.findByRole('dialog', { name: 'Sidebar' })
}

// The menu is a modal sheet that refuses to scroll anything outside itself, and the
// question is drawn outside it, so the question has to be modal as well.
export const PhoneMenuSixtyProperties: Story = {
  args: withProperties(60),
  decorators: [withRoleAt('PropertyManager', '/inbox')],
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    await openPhoneMenu(canvasElement)
    const question = await ask(canvasElement, 'Customer voice')
    await expectInsideWindow(question)

    const last = await expectLastOptionInReach(within(question).getByRole('listbox'))
    expect(last).toHaveTextContent(LONGEST_NAME)
    await userEvent.click(last)
    await expectOpened(canvasElement, `/properties/${idOf(4)}/guests`)
  },
}

/** A short phone has less room above or below a row than the whole list wants. */
export const PhoneMenuShortWindow: Story = {
  args: withProperties(60),
  decorators: [withRoleAt('PropertyManager', '/inbox')],
  parameters: {
    viewport: {
      defaultViewport: 'shortPhone',
      viewports: {
        shortPhone: {
          name: 'Short phone',
          styles: { width: '320px', height: '568px' },
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    await openPhoneMenu(canvasElement)
    const question = await ask(canvasElement, 'Ratings')
    await expectInsideWindow(question)
    const list = within(question).getByRole('listbox')
    expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      question.getBoundingClientRect().bottom,
    )
  },
}

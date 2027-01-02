import type { Meta, StoryObj } from '@storybook/react'
import { expect, within, userEvent } from 'storybook/test'
import { StaffStoryScreen } from './staff-story-screen'
import {
  STAFF_HOME_FIXTURE,
  STAFF_HOME_FNS,
  STAFF_RESULTS_FIXTURE,
} from './staff-home-fixtures'

const meta = {
  title: 'Staff/Home',
  component: StaffStoryScreen,
  parameters: { layout: 'fullscreen', viewport: { defaultViewport: 'mobileStaff' } },
  args: {
    width: 375,
    tab: 'code',
    period: 'month',
    home: STAFF_HOME_FIXTURE,
    fns: STAFF_HOME_FNS,
  },
} satisfies Meta<typeof StaffStoryScreen>
export default meta
type Story = StoryObj<typeof meta>
export const Code: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('img', { name: 'Code for customers to scan' }),
    ).toBeVisible()
    await expect(canvas.queryByText('scans')).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Account menu' })).toBeVisible()
    await expect(canvas.getByRole('region', { name: 'Property' })).toHaveTextContent(
      'Harbor Hotel',
    )
    await expect(document.head.querySelector('meta[name="theme-color"]')).not.toBeNull()
    await expect(canvasElement.querySelector('main.staff-phone')).not.toBeNull()
  },
}
export const Code320: Story = {
  args: { width: 320 },
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
}
export const Code768: Story = {
  args: { width: 768 },
  parameters: { viewport: { defaultViewport: 'tablet' } },
}
export const Code1440: Story = {
  args: { width: 1440 },
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
}
export const InTheManagerShell: Story = {
  args: { width: 960, embedded: true },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('img', { name: 'Code for customers to scan' })
    await expect(document.head.querySelector('meta[name="theme-color"]')).toBeNull()
    await expect(canvasElement.querySelector('main.staff-phone')).toBeNull()
  },
}
export const Paused: Story = {
  args: { fns: { ...STAFF_HOME_FNS, getMyCode: async () => ({ state: 'paused' }) } },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText('Your code is paused. Ask your manager.'),
    ).toBeVisible()
  },
}
export const Today: Story = {
  args: { tab: 'results', period: 'today' },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText('Ratings update each morning.'),
    ).toBeVisible()
    await expect(
      within(canvasElement).queryByLabelText('Your ratings'),
    ).not.toBeInTheDocument()
  },
}
export const WeekBelowFive: Story = {
  args: { tab: 'results', period: 'week' },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(/Average shows after 5 ratings/u),
    ).toBeVisible()
    await expect(within(canvasElement).getByText('3 ratings so far')).toBeVisible()
  },
}
export const Month: Story = { args: { tab: 'results' } }
export const Month320: Story = { args: { tab: 'results', width: 320 } }
export const Month768: Story = { args: { tab: 'results', width: 768 } }
export const Month1440: Story = { args: { tab: 'results', width: 1440 } }
export const CompareMonth: Story = {
  args: { tab: 'results', compare: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(
        /This month so far, Nov 1 – Nov 16, against Oct 1 – Oct 16/u,
      ),
    ).toBeVisible()
    await expect((await canvas.findAllByText(/vs last month/u)).length).toBeGreaterThan(0)
    // The columns set each part of the month against the same days of the month before.
    await expect(canvasElement.querySelectorAll('[data-bar="compared"]')).toHaveLength(4)
    // Two figures in one band are named by what they count.
    await expect(
      (await canvas.findAllByText(/ratings vs last month/u)).length,
    ).toBeGreaterThan(0)
    await expect(canvas.getAllByText(/average vs last month/u).length).toBeGreaterThan(0)
  },
}
export const CompareMonth320: Story = {
  args: { tab: 'results', compare: true, width: 320 },
}
export const CompareWeekBelowFive: Story = {
  args: { tab: 'results', period: 'week', compare: true },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(
        /This week so far, Mon–Tue, against Mon–Tue last week/u,
      ),
    ).toBeVisible()
    await expect(
      within(canvasElement).getByText(/The average shows from 5 ratings in each/u),
    ).toBeVisible()
  },
}
export const CompareToday: Story = {
  args: { tab: 'results', period: 'today', compare: true, width: 320 },
}
export const WithGoals: Story = {
  args: {
    tab: 'results',
    fns: {
      ...STAFF_HOME_FNS,
      getMyGoals: async () => ({
        goals: [
          { id: 'own', name: 'Your goal', scans: 47, target: 60 },
          { id: 'group', name: 'Reception', scans: 240, target: 400 },
        ],
      }),
    },
  },
}
export const WithColleagues: Story = {
  args: {
    tab: 'results',
    home: {
      participations: STAFF_HOME_FIXTURE.participations.map((row) => ({
        ...row,
        colleagueListEnabled: true,
      })),
    },
    fns: {
      ...STAFF_HOME_FNS,
      getMyColleagues: async () => ({
        colleagues: [
          { displayName: 'Alex Rivera', scans: 38, isYou: false },
          { displayName: 'Polly Smith', scans: 47, isYou: true },
        ],
      }),
    },
  },
}
export const Empty: Story = {
  args: {
    tab: 'results',
    fns: {
      ...STAFF_HOME_FNS,
      getMyResults: async () => ({
        ...STAFF_RESULTS_FIXTURE,
        scans: 0,
        ratingCount: 0,
        averageRating: undefined,
      }),
    },
  },
}
export const Notice: Story = {
  args: {
    home: {
      participations: STAFF_HOME_FIXTURE.participations.map((row) => ({
        ...row,
        noticeAcknowledged: false,
      })),
    },
  },
}
export const Notice320: Story = { ...Notice, args: { ...Notice.args, width: 320 } }
export const TwoProperties: Story = {
  args: {
    home: {
      participations: [
        ...STAFF_HOME_FIXTURE.participations,
        {
          ...STAFF_HOME_FIXTURE.participations[0]!,
          participationId: '22222222-2222-4222-8222-222222222222',
          propertyName: 'Harbor Spa',
          look: {
            ...STAFF_HOME_FIXTURE.participations[0]!.look,
            wordmark: 'Spa',
            accentColour: '#CDB4F0',
            fieldColour: '',
          },
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole('combobox', { name: 'Property' }),
    ).toBeVisible()
    await userEvent.click(
      within(canvasElement).getByRole('combobox', { name: 'Property' }),
    )
    await userEvent.click(
      within(canvasElement.ownerDocument.body).getByRole('option', {
        name: 'Harbor Spa',
      }),
    )
    await expect(canvasElement.querySelector('.staff-phone')).toHaveStyle({
      '--staff-accent-dark': '#CDB4F0',
    })
  },
}
export const SwitchToPaused: Story = {
  ...TwoProperties,
  args: {
    ...TwoProperties.args,
    home: {
      participations: TwoProperties.args!.home!.participations.map((row, index) =>
        index === 1 ? { ...row, portalState: 'paused' as const } : row,
      ),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('img', { name: 'Code for customers to scan' }),
    ).toBeVisible()
    await userEvent.click(canvas.getByRole('combobox', { name: 'Property' }))
    await userEvent.click(
      within(document.body).getByRole('option', { name: 'Harbor Spa' }),
    )
    await expect(canvas.getByText('Your code is paused. Ask your manager.')).toBeVisible()
    await expect(
      canvas.queryByRole('img', { name: 'Code for customers to scan' }),
    ).toBeNull()
  },
}

export const AccountBesidePass: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    await expect(
      await canvas.findByRole('img', { name: 'Code for customers to scan' }),
    ).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(page.getByRole('menuitem', { name: 'Change password' }))
    await expect(
      await page.findByRole('dialog', { name: 'Change password' }),
    ).toBeVisible()
    expect(canvas.queryByAltText('Code for customers to scan')).toBeNull()
  },
}

export const TwoProperties320: Story = {
  ...TwoProperties,
  args: { ...TwoProperties.args, width: 320 },
}

export const Paused320: Story = { ...Paused, args: { ...Paused.args, width: 320 } }
export const Today320: Story = { ...Today, args: { ...Today.args, width: 320 } }
export const WeekBelowFive320: Story = {
  ...WeekBelowFive,
  args: { ...WeekBelowFive.args, width: 320 },
}
export const WithGoals320: Story = {
  ...WithGoals,
  args: { ...WithGoals.args, width: 320 },
}
export const WithColleagues320: Story = {
  ...WithColleagues,
  args: { ...WithColleagues.args, width: 320 },
}
export const Empty320: Story = { ...Empty, args: { ...Empty.args, width: 320 } }
export const NoticeAcknowledgement: Story = {
  ...Notice,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await expect(canvas.queryByRole('tab', { name: 'Code' })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Got it' }))
    await expect(await canvas.findByRole('tab', { name: 'Code' })).toBeVisible()
  },
}

export const PeriodChanges: Story = {
  args: { tab: 'results' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const periods = within(canvas.getByRole('radiogroup', { name: 'Period' }))
    expect(periods.getAllByRole('radio')).toHaveLength(4)
    expect(periods.getByRole('radio', { name: 'This month' })).toBeChecked()
    const choose = async (name: string) => {
      await userEvent.click(periods.getByRole('radio', { name }))
    }
    await expect(await canvas.findByText('4.6★ from 12 ratings')).toBeVisible()
    await choose('Today')
    await expect(await canvas.findByText('Ratings update each morning.')).toBeVisible()
    await choose('This week')
    await expect(await canvas.findByText(/Average shows after 5 ratings/u)).toBeVisible()
    await expect(canvas.queryByText('4.6★ from 12 ratings')).not.toBeInTheDocument()
  },
}

export const PasswordDialog: Story = {
  args: { tab: 'results' },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(page.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(page.getByRole('menuitem', { name: 'Change password' }))
    const dialog = await page.findByRole('dialog', { name: 'Change password' })
    await expect(
      within(dialog).getAllByRole('heading', { name: 'Change password' }),
    ).toHaveLength(1)
    await expect(within(dialog).getByLabelText('Current password')).toBeVisible()
  },
}
export const ReportDialog: Story = {
  args: { tab: 'results' },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(page.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(page.getByRole('menuitem', { name: 'Report a problem' }))
    const dialog = await page.findByRole('dialog', { name: 'Report a problem' })
    // The form is a lazy chunk, which a cold test server may take a while to compile.
    await expect(
      await within(dialog).findByText(/We send what you write/u, {}, { timeout: 15_000 }),
    ).toBeVisible()
    await expect(within(dialog).queryByText(/opaque receipt/u)).not.toBeInTheDocument()
  },
}

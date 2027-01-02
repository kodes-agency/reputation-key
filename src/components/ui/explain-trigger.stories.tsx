// The ExplainTrigger: text that explains itself on request (UI consistency scan:
// SURF-12). A Popover, so the explanation is reachable by keyboard and on a
// phone. Dark is the default theme; the light variant renders the same line on
// the light surface (axe runs on both).
import type { Meta, StoryObj } from '@storybook/react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Popover, PopoverContent } from './popover'
import { ExplainInfo, ExplainTrigger } from './explain-trigger'

function Demo() {
  return (
    <p className="max-w-sm text-sm">
      Your{' '}
      <Popover>
        <ExplainTrigger aria-label="What response rate means">
          response rate
        </ExplainTrigger>
        <PopoverContent aria-label="Response rate" className="max-w-xs text-sm">
          <p className="font-medium">Response rate</p>
          <p className="mt-1 text-muted-foreground">
            The share of reviews in the period that have a published reply.
          </p>
        </PopoverContent>
      </Popover>{' '}
      is measured over the last 30 days.
    </p>
  )
}

const meta: Meta<typeof Demo> = {
  title: 'Patterns/Explain trigger',
  component: Demo,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj<typeof Demo>

/** A button with the dotted cue and the help cursor; pressing it opens the explanation. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', {
      name: 'What response rate means',
    })
    expect(trigger.className).toContain('decoration-dotted')
    expect(trigger.className).toContain('cursor-help')
    await userEvent.click(trigger)
    await waitFor(() =>
      expect(screen.getByText(/share of reviews in the period/)).toBeVisible(),
    )
  },
}

/** A keyboard user reaches it with Tab and opens it with Enter. */
export const KeyboardOpens: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    const trigger = within(canvasElement).getByRole('button', {
      name: 'What response rate means',
    })
    expect(trigger).toHaveFocus()
    expect(trigger.className).toContain('focus-ring')
    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(screen.getByText(/share of reviews in the period/)).toBeVisible(),
    )
  },
}

export const DefaultLight: Story = {
  ...Default,
  parameters: { theme: 'light' },
}

/** Beside the edge of the window the explanation keeps a small gap to it, also one as wide as the phone. */
export const KeepsOffTheEdge: Story = {
  render: () => (
    <div className="flex justify-end">
      <Popover>
        <ExplainTrigger touch aria-label="What late means">
          late
        </ExplainTrigger>
        <PopoverContent aria-label="Late" className="w-80">
          After the reply target.
        </PopoverContent>
      </Popover>
    </div>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'What late means' }))
    const explanation = await screen.findByRole('dialog', { name: 'Late' })
    await waitFor(() =>
      expect(
        window.innerWidth - explanation.getBoundingClientRect().right,
      ).toBeGreaterThanOrEqual(7.5),
    )
  },
}

const INFO_LABEL = 'How drafting works'
const INFO_TEXT = 'A draft is written for you to check. Nothing is published on its own.'

function InfoDemo() {
  return (
    <div className="flex max-w-sm flex-col items-start gap-24 pt-32 text-sm">
      <ExplainInfo label={INFO_LABEL} descriptionId="drafting-explained">
        {INFO_TEXT}
      </ExplainInfo>
      <p>Outside the explanation</p>
    </div>
  )
}

const info = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('button', { name: INFO_LABEL })
const opened = () => screen.findByRole('dialog', { name: INFO_LABEL })
const expectClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog', { name: INFO_LABEL })).toBeNull())

/** An (i) beside a control: its words are the button's description while it is closed. */
export const Info: Story = {
  render: () => <InfoDemo />,
  play: async ({ canvasElement }) => {
    const trigger = info(canvasElement)
    expect(trigger).toHaveAccessibleDescription(INFO_TEXT)
    await expectClosed()

    await userEvent.hover(trigger)
    expect(await opened()).toHaveTextContent(INFO_TEXT)
    // A pointer that rests in the text keeps it open; leaving both closes it.
    await userEvent.hover(await opened())
    await userEvent.unhover(await opened())
    await expectClosed()

    await userEvent.click(trigger)
    await userEvent.unhover(trigger)
    // Pinned by the click, so it outlasts the pointer.
    await new Promise<void>((resolve) => setTimeout(resolve, 300))
    expect(await opened()).toBeVisible()
    await userEvent.click(within(canvasElement).getByText('Outside the explanation'))
    await expectClosed()
  },
}

/** Tab focus opens it, Escape closes it and the focus that stays does not reopen it. */
export const InfoByKeyboard: Story = {
  render: () => <InfoDemo />,
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    const trigger = info(canvasElement)
    expect(trigger).toHaveFocus()
    expect(await opened()).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expectClosed()
    expect(trigger).toHaveFocus()
    await new Promise<void>((resolve) => setTimeout(resolve, 300))
    await expectClosed()

    await userEvent.keyboard('{Enter}')
    expect(await opened()).toBeVisible()
    await userEvent.tab()
    await expectClosed()
  },
}

export const InfoLight: Story = { ...Info, parameters: { theme: 'light' } }
export const InfoByKeyboardLight: Story = {
  ...InfoByKeyboard,
  parameters: { theme: 'light' },
}

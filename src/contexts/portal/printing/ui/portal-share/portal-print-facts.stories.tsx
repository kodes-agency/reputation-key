// The facts on a print card and under the quantity, on the narrowest phone: a
// size never breaks, a wrapped line does not start with a dot, and a missing
// quantity is still said where it can be seen. And what stands in while the
// print cards are still being read.
import type { StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import printMeta, { PaperTentsOnLetter } from './portal-print.stories'

const meta: typeof printMeta = {
  ...printMeta,
  title: 'Portal/PortalShare/Print kit/Share/Facts',
}
export default meta
type Story = StoryObj<typeof meta>

/** One line of the card's small type, with room to spare. */
const ONE_LINE_PX = 24
/** How far left of the row `DotSeparated` still paints, for a focus ring. */
const CLIP_PX = 4

// A4 paper: the longest size a card states is in millimetres.
export const OnTheNarrowestPhone: Story = {
  args: { ...PaperTentsOnLetter.args, countryCode: 'BG' },
  parameters: { theme: 'light' },
  globals: { viewport: { value: 'mobileNarrow', isRotated: false } },
  play: async ({ canvasElement }) => {
    await expect(window.innerWidth).toBe(320)
    const canvas = within(canvasElement)
    const size = await canvas.findByText(/^105 × 74\.25 mm faces$/)
    await expect(size.getBoundingClientRect().height).toBeLessThan(ONE_LINE_PX)
    for (const row of canvasElement.querySelectorAll('[data-slot="dot-separated"]')) {
      const { left } = row.getBoundingClientRect()
      for (const dot of row.querySelectorAll('[aria-hidden="true"]')) {
        const box = dot.getBoundingClientRect()
        const middle = box.left + box.width / 2
        // A dot is either between two facts on one line, or clipped away.
        await expect(middle < left - CLIP_PX || middle > left).toBe(true)
      }
    }
    await userEvent.clear(canvas.getByRole('textbox', { name: /tents you need/i }))
    const message = canvasElement.querySelector('#print-final-sheets')
    await expect(message).toHaveTextContent('Enter how many you need, from 1 to 1000.')
    await expect(message).toBeVisible()
    await expect(message).not.toHaveClass('sr-only')
  },
}

/** The read is still out: the cards' place is held and said to be loading. */
export const WhileThePrintCardsLoad: Story = {
  args: {
    ...PaperTentsOnLetter.args,
    printKit: {
      ...PaperTentsOnLetter.args!.printKit!,
      read: () => new Promise<never>(() => {}),
    },
  },
  play: async ({ canvasElement }) => {
    const words = await within(canvasElement).findByText('Loading print cards…')
    await expect(words.parentElement).toHaveAttribute('aria-busy', 'true')
    await expect(words.parentElement).toHaveAttribute('aria-live', 'polite')
  },
}

// What the stories of the phone sheet's writing view share: the way into it, and the height
// an open keyboard leaves of it. `.storybook/writing-view-fit.ts` measures it.
import { expect, userEvent, within } from 'storybook/test'

// The sheet is a portal, so its stories read the whole document.
export const sheetBody = () => within(document.body)
export const textField = { name: 'Public reply' }
export const sheetRoot = () =>
  document.body.querySelector<HTMLElement>('[data-slot="sheet-content"]')

/** The reply's text field whether or not it is on screen. */
export function replyTextarea(): HTMLTextAreaElement {
  const field = sheetBody()
    .getAllByLabelText('Public reply')
    .find((element) => element instanceof HTMLTextAreaElement)
  if (!(field instanceof HTMLTextAreaElement)) throw new Error('no reply text field')
  return field
}

export async function startWriting() {
  await userEvent.click(await sheetBody().findByRole('button', { name: 'Reply…' }))
  await expect(
    await sheetBody().findByRole('button', { name: 'Back to review' }),
  ).toBeVisible()
}

/** No browser opens a keyboard here, so this says what one leaves of the window. */
export function setKeyboard(visibleHeight: number | null) {
  const viewport = window.visualViewport
  if (!viewport) throw new Error('no visual viewport')
  if (visibleHeight === null) Reflect.deleteProperty(viewport, 'height')
  else
    Object.defineProperty(viewport, 'height', {
      configurable: true,
      value: visibleHeight,
    })
  viewport.dispatchEvent(new Event('resize'))
}

export const withKeyboard = { beforeEach: () => () => setKeyboard(null) }
export const sheetHeight = () => sheetRoot()?.getBoundingClientRect().height

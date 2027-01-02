// What the composer's stories share: the two menus of the reply box's tool row
// (each helper opens its menu and returns the queries inside it), a line the
// manager can read, and an answer that waits for the play.
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'

type Queries = ReturnType<typeof within>

async function openBy(canvas: Queries, name: string | RegExp): Promise<Queries> {
  await userEvent.click(canvas.getByRole('button', { name }))
  const menu = await within(document.body).findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  return within(menu)
}

export const openAiMenu = (canvas: Queries) => openBy(canvas, /^AI tone and language:/)

export const openMore = (canvas: Queries) => openBy(canvas, 'More actions for this reply')

export async function chooseFromMore(canvas: Queries, name: string | RegExp) {
  const menu = await openMore(canvas)
  await userEvent.click(menu.getByRole('menuitem', { name }))
}

export async function closeMenu(): Promise<void> {
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull())
}

/** The open More menu offers no `Templates in` switch and no detection. */
export async function expectNoTemplateSwitch(): Promise<void> {
  const page = within(document.body)
  await expect(page.queryByRole('group', { name: 'Templates in' })).toBeNull()
  await expect(page.queryByRole('menuitem', { name: /^Detect automatically/ })).toBeNull()
}

/** The line takes up room on screen: text kept for screen readers is one pixel. */
export function expectReadable(line: HTMLElement): void {
  expect(line.getBoundingClientRect().height).toBeGreaterThan(8)
}

/** One answer the play holds back, and settles when it has seen the wait. */
export function heldAnswer<T>() {
  let settle: PromiseWithResolvers<T> | undefined
  const held = () => {
    if (!settle) throw new Error('Nothing was requested yet')
    return settle
  }
  return {
    request: () => {
      settle = Promise.withResolvers<T>()
      return settle.promise
    },
    resolve: (value: T) => held().resolve(value),
    reject: () => held().reject(new Error('The request failed')),
  }
}

/**
 * Fills the field and leaves the focus in it, for a play that opens a menu
 * straight from there. Not typed with `userEvent`: that sends a `change` event of
 * its own when a field it typed in loses the focus, and a menu takes the focus
 * while React is still mounting it, where the nested event is an `act` warning.
 */
export async function fillAndStay(field: HTMLElement, value: string) {
  await userEvent.click(field)
  await fireEvent.change(field, { target: { value } })
  expect(field).toHaveFocus()
}

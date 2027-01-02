// Assertions that several stories' `play` functions share.

import { expect, userEvent, waitFor, within } from 'storybook/test'

/**
 * The unhandled rejections raised while `act` runs. `unhandledrejection` is
 * dispatched from a task queued after the microtask checkpoint, so two task
 * turns are waited out before reading.
 */
export async function unhandledRejectionsDuring(
  act: () => Promise<void>,
): Promise<unknown[]> {
  const unhandled: unknown[] = []
  const record = (event: PromiseRejectionEvent) => {
    event.preventDefault()
    unhandled.push(event.reason)
  }
  window.addEventListener('unhandledrejection', record)
  try {
    await act()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  } finally {
    window.removeEventListener('unhandledrejection', record)
  }
  return unhandled
}

/** The question about unsaved changes is asked; the person stays on the page. */
export async function keepEditing(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(await body.findByRole('button', { name: 'Keep editing' }))
  await waitFor(() => expect(body.queryByRole('alertdialog')).toBeNull())
}

/**
 * One person's stacked row on a phone: the address shows, and the role badge stands
 * below it, at the left edge of the disc. Returns the badge, for what comes under it.
 */
export function expectRoleUnderEmail(row: HTMLElement, email: string, role: string) {
  const address = within(row).getByText(email)
  const badge = within(row).getByText(role)
  const disc = row.querySelector('[data-slot=owner-disc]')
  expect(address).toBeVisible()
  expect(disc).toBeVisible()
  expect(badge.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    address.getBoundingClientRect().bottom,
  )
  const indent = badge.getBoundingClientRect().left - disc!.getBoundingClientRect().left
  expect(Math.abs(indent)).toBeLessThanOrEqual(2)
  return badge
}

/** Draws a finger up over `target`; false when the page refuses to scroll for it. */
function scrollsForFinger(target: Element) {
  const { left, top } = target.getBoundingClientRect()
  const drag = (type: string, moved: number) => {
    const touches = [
      new Touch({ identifier: 1, target, clientX: left + 8, clientY: top + 8 - moved }),
    ]
    return target.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches,
        changedTouches: touches,
      }),
    )
  }
  drag('touchstart', 0)
  return drag('touchmove', 40)
}

/** Turns the wheel over `target`; false when the page refuses to scroll for it. */
const scrollsForWheel = (target: Element) =>
  target.dispatchEvent(
    new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }),
  )

/**
 * A list with more options than it can show scrolls for a wheel and for a finger, also
 * over a dialog, and its last option can be brought into view. Returns that option.
 */
export async function expectLastOptionInReach(list: HTMLElement) {
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
  const options = within(list).getAllByRole('option')
  expect(scrollsForWheel(options[0]!)).toBe(true)
  expect(scrollsForFinger(options[0]!)).toBe(true)
  const last = options.at(-1)!
  list.scrollTop = list.scrollHeight
  await waitFor(() => {
    const row = last.getBoundingClientRect()
    const box = list.getBoundingClientRect()
    expect(row.top).toBeGreaterThanOrEqual(box.top)
    expect(row.bottom).toBeLessThanOrEqual(box.bottom)
  })
  return last
}

/**
 * A modal that cannot be left while its request is in flight: Cancel is
 * disabled, Escape does not close it, and it is still on screen afterwards.
 */
export async function expectHeldOpen(
  findModal: () => Promise<HTMLElement>,
  onClose: unknown,
) {
  expect(within(await findModal()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  expect(onClose).not.toHaveBeenCalled()
  expect(await findModal()).toBeInTheDocument()
}

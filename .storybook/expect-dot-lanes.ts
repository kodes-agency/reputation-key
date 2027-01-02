import { expect } from 'storybook/test'

/**
 * In every `DotSeparated` list under `root`, a dot that would start a line sits
 * left of the box, where the clip hides it, and every other dot sits inside it.
 * Returns how many items started a line and how many shared one, so a story can
 * prove it measured both.
 */
export function expectNoLineStartsWithADot(
  root: ParentNode,
): Readonly<{ started: number; shared: number }> {
  let started = 0
  let shared = 0
  for (const outer of root.querySelectorAll('[data-slot="dot-separated"]')) {
    const box = outer.getBoundingClientRect()
    if (box.width === 0) continue
    const items = [...outer.firstElementChild!.children]
    for (let index = 1; index < items.length; index += 1) {
      const above = items[index - 1]!.getBoundingClientRect()
      const item = items[index]!
      const dot = item.firstElementChild!.getBoundingClientRect()
      if (item.getBoundingClientRect().top >= above.bottom - 1) {
        started += 1
        expect(dot.right).toBeLessThanOrEqual(box.left + 0.5)
      } else {
        shared += 1
        expect(dot.left).toBeGreaterThanOrEqual(box.left - 0.5)
      }
    }
  }
  return { started, shared }
}

/** The same, for a list long enough that some items start a line and some share one. */
export function expectWrappedLinesWithoutADot(root: ParentNode): void {
  const { started, shared } = expectNoLineStartsWithADot(root)
  expect(started).toBeGreaterThan(0)
  expect(shared).toBeGreaterThan(0)
}

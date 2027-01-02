import type { ReactNode } from 'react'

/**
 * What the closed select prints, for `SelectValue` as its children. Radix copies the
 * words of the chosen item only once the list has mounted in the browser, so a select
 * on a page the server renders would stay empty until its code has loaded.
 *
 * Nothing for a value that is not on the list: `SelectValue` then behaves as it does
 * without children, and shows its placeholder while nothing is chosen.
 */
export function chosenLabel<Label extends ReactNode>(
  options: ReadonlyArray<Readonly<{ value: string; label: Label }>>,
  value: string | undefined,
): Label | undefined {
  return options.find((option) => option.value === value)?.label
}

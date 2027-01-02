// The inline size: a link set in a line of text. Below `md` it keeps the 44 px tap
// pad (touch-pad.ts), unless `touch` makes it a flex box with the touch size
// instead. That one gets no pad, so a long list of them is not a positioned layer
// per row.
//
// And the label a bar without room for it gives up, by the bar's own width.
import { describe, expect, it } from 'vitest'
import { cn } from '#/shared/class-names/utils'
import { buttonVariants } from './button'
import { PHONE_TOUCH_PAD } from './touch-pad'

const PAD = PHONE_TOUCH_PAD.split(' ')

function inlineClasses(touch: boolean | null | undefined): string[] {
  return buttonVariants({ variant: 'link', size: 'inline', touch }).split(' ')
}

describe('an inline Button below md', () => {
  it.each([undefined, false, null])('keeps the tap pad when touch is %s', (touch) => {
    expect(inlineClasses(touch)).toEqual(expect.arrayContaining(PAD))
  })

  it('takes the touch size instead of the pad with touch', () => {
    const classes = inlineClasses(true)
    expect(classes).toContain('max-md:min-w-(--control-touch)')
    expect(classes).toContain('max-md:min-h-(--control-touch)')
    expect(classes.filter((name) => PAD.includes(name))).toEqual([])
  })

  // A later breakpoint class would beat the caller's justify at every phone width.
  it('leaves the justification to the caller with touch', () => {
    expect(inlineClasses(true)).not.toContain('max-md:justify-center')
    const row = cn(
      buttonVariants({ size: 'inline', touch: true, className: 'justify-between' }),
    ).split(' ')
    expect(row).toContain('justify-between')
    expect(row).not.toContain('max-md:justify-center')
  })
})

describe('a Button that keeps only its icon', () => {
  const classes = (iconBelow: '@lg' | '@narrow' | '@tight') =>
    cn(buttonVariants({ size: 'sm', iconBelow })).split(' ')

  it.each([
    ['@lg', '@max-lg'],
    ['@narrow', '@max-[23.75rem]'],
    ['@tight', '@max-[22.5rem]'],
  ] as const)('is a touch square under %s, by the width of its container', (name, at) => {
    expect(classes(name)).toEqual(
      expect.arrayContaining([
        `${at}:w-(--control-touch)`,
        `${at}:px-0`,
        `${at}:has-[>svg]:px-0`,
      ]),
    )
  })
})

describe('the text size of a link in small print', () => {
  it('can follow the line it stands in', () => {
    const classes = cn(
      buttonVariants({ variant: 'link', size: 'inline', textSize: 'inherit' }),
    ).split(' ')
    expect(classes).toContain('text-[1em]')
    expect(classes).not.toContain('text-sm')
  })
})

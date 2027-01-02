// Joined buttons share one edge. Outlined ones draw it with their own borders; filled
// ones have none, so the group draws the line that shows where one button ends.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ButtonGroup } from './button-group'

const classes = (filled?: boolean): readonly string[] =>
  (
    /class="([^"]*)"/u
      .exec(renderToStaticMarkup(createElement(ButtonGroup, { filled })))?.[1]
      ?.replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&') ?? ''
  ).split(' ')

describe('ButtonGroup', () => {
  it('leaves one border between outlined buttons', () => {
    expect(classes()).toContain('[&>*:not(:first-child)]:border-l-0')
  })

  it('draws a line between filled buttons', () => {
    expect(classes(true)).toContain('[&>*:not(:first-child)]:border-l')
    expect(classes(true)).not.toContain('[&>*:not(:first-child)]:border-l-0')
  })
})

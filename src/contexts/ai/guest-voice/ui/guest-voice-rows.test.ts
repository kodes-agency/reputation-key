import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GuestVoiceProvider } from './guest-voice-context'
import { GuestVoiceRows, waitsForEarlierList } from './guest-voice-rows'

/** What a screen reader counts for each drawn row, as "position of set size". */
function numbering(
  props: Readonly<{ items: readonly string[]; start?: number; total?: number }>,
): string[] {
  const markup = renderToStaticMarkup(
    createElement(GuestVoiceProvider, {
      value: {
        propertyId: '11111111-1111-4111-8111-111111111111',
        inboxSearchPermitted: true,
        window: '365d',
        startLocalDate: '2025-10-02',
        endLocalDate: '2026-10-01',
      },
      children: createElement(GuestVoiceRows<string>, {
        ...props,
        rowKey: (item) => item,
        children: (item) => item,
      }),
    }),
  )
  return [...markup.matchAll(/<li\b[^>]*>/gu)].map(
    ([tag]) =>
      `${/aria-posinset="(\d+)"/u.exec(tag)?.[1]} of ${/aria-setsize="(\d+)"/u.exec(tag)?.[1]}`,
  )
}

describe('GuestVoiceRows numbering', () => {
  it('counts a list of its own from one', () => {
    expect(numbering({ items: ['a', 'b'] })).toEqual(['1 of 2', '2 of 2'])
  })

  it('counts on from the list it reveals the rest of, within the whole set', () => {
    expect(numbering({ items: ['k', 'l'], start: 10, total: 12 })).toEqual([
      '11 of 12',
      '12 of 12',
    ])
  })
})

type Fake = {
  readonly name: string
  readonly dialog: Fake | null
  readonly closest: (selector: string) => Fake | null
  readonly querySelectorAll: (selector: string) => readonly Fake[]
  readonly getClientRects: () => readonly object[]
  readonly ownerDocument: { readonly body: Fake }
}

/** Lists still filling, in document order, each inside `dialog` or on the page. */
function page(
  filling: ReadonlyArray<{ name: string; dialog?: string; hidden?: boolean }>,
) {
  const dialogs = new Map<string, Fake>()
  const lists: Fake[] = []
  const body: Fake = {
    name: 'body',
    dialog: null,
    closest: () => null,
    querySelectorAll: () => lists,
    getClientRects: () => [{}],
    ownerDocument: {
      get body() {
        return body
      },
    },
  }
  const dialogNamed = (name: string): Fake => {
    const known = dialogs.get(name)
    if (known) return known
    const dialog: Fake = {
      name,
      dialog: null,
      closest: (selector) => (selector === '[role="dialog"]' ? dialog : null),
      querySelectorAll: () => lists.filter((list) => list.dialog === dialog),
      getClientRects: () => [{}],
      ownerDocument: { body },
    }
    dialogs.set(name, dialog)
    return dialog
  }
  for (const { name, dialog: dialogName, hidden = false } of filling) {
    const dialog = dialogName ? dialogNamed(dialogName) : null
    lists.push({
      name,
      dialog,
      closest: (selector) => (selector === '[role="dialog"]' ? dialog : null),
      querySelectorAll: () => [],
      getClientRects: () => (hidden ? [] : [{}]),
      ownerDocument: { body },
    })
  }
  const list = (name: string) => lists.find((item) => item.name === name)!
  return { list }
}

describe('waitsForEarlierList', () => {
  it('fills the first list of a dialog and holds the ones below it', () => {
    const { list } = page([
      { name: 'disliked', dialog: 'topic' },
      { name: 'linked', dialog: 'topic' },
    ])
    expect(waitsForEarlierList(list('disliked') as never)).toBe(false)
    expect(waitsForEarlierList(list('linked') as never)).toBe(true)
  })

  it('lets a dialog fill while a list on the page behind it is still filling', () => {
    const { list } = page([
      { name: 'serious', dialog: undefined },
      { name: 'linked', dialog: 'topic' },
    ])
    expect(waitsForEarlierList(list('linked') as never)).toBe(false)
    expect(waitsForEarlierList(list('serious') as never)).toBe(false)
  })

  it('never holds a page list for a dialog that comes before it in the document', () => {
    const { list } = page([
      { name: 'linked', dialog: 'topic' },
      { name: 'serious', dialog: undefined },
    ])
    expect(waitsForEarlierList(list('serious') as never)).toBe(false)
  })

  it('never waits for a hidden list, which moves nothing', () => {
    const { list } = page([
      { name: 'collapsed', dialog: 'topic', hidden: true },
      { name: 'linked', dialog: 'topic' },
    ])
    expect(waitsForEarlierList(list('linked') as never)).toBe(false)
  })

  it('grows a page list when the only list still filling is in a dialog', () => {
    const { list } = page([{ name: 'linked', dialog: 'topic' }])
    const serious = { ...list('linked'), name: 'serious', closest: () => null }
    expect(waitsForEarlierList(serious as never)).toBe(false)
  })
})

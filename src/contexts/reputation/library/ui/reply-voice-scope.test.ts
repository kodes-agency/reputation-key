import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ReplyVoiceLeavePrompt } from './reply-voice-scope'

type Blocker = Readonly<{ enableBeforeUnload: boolean | (() => boolean) }>

const seen = vi.hoisted(() => ({
  blocker: null as unknown,
  confirm: () => {},
  proceed: () => {},
}))

vi.mock('@tanstack/react-router', () => ({
  useBlocker: (options: unknown) => {
    seen.blocker = options
    return { status: 'blocked', proceed: () => seen.proceed(), reset: () => {} }
  },
}))
vi.mock('#/components/ui/confirmation-dialog', () => ({
  ConfirmationDialog: ({ onConfirm }: Readonly<{ onConfirm: () => void }>) => {
    seen.confirm = onConfirm
    return null
  },
}))
vi.mock('#/components/ui/link-tabs', () => ({
  LinkTab: () => null,
  LinkTabs: () => null,
}))

/** What the router asks when the browser is about to leave the page. */
function browserWouldAsk(): boolean {
  const { enableBeforeUnload } = seen.blocker as Blocker
  return typeof enableBeforeUnload === 'function'
    ? enableBeforeUnload()
    : enableBeforeUnload
}

describe('ReplyVoiceLeavePrompt', () => {
  it('lets a full page load through once the changes are given up', () => {
    renderToStaticMarkup(createElement(ReplyVoiceLeavePrompt, { dirty: true }))
    expect(browserWouldAsk()).toBe(true)

    const askedWhileLeaving: boolean[] = []
    seen.proceed = () => askedWhileLeaving.push(browserWouldAsk())
    seen.confirm()

    expect(askedWhileLeaving).toEqual([false])
  })
})

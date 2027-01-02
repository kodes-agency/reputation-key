// Saving a Property's responsible managers calls the page's Action, which
// rejects on a refusal (a stale revision). The dialog's banner shows the refusal
// from the Action's own error; the Save click only has to settle the promise,
// or it escapes as an unhandled rejection.
//
// There is no DOM here: the dialog is server-rendered with its buttons replaced by
// recorders, and the recorded Save handler is called.

import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Action } from '#/components/hooks/use-action'
import { unhandledRejectionsDuring } from '#/shared/testing/unhandled-rejections'
import { TeamReviewAlerts } from './team-review-alerts'

type Recorded = Readonly<{
  children?: ReactNode
  onClick?: () => unknown
  'aria-label'?: string
}>
type UpdateInput = {
  data: { propertyId: string; managerUserIds: string[]; expectedRevision: number }
}

const { recorded } = vi.hoisted(() => ({ recorded: [] as Recorded[] }))

vi.mock('#/components/ui/button', () => ({
  Button: (props: Recorded) => {
    recorded.push(props)
    return null
  },
}))

// SSR normally omits closed dialog content. Render it inline to exercise
// the real save handler and the shared panel's rejection handling.
vi.mock('#/components/ui/dialog', () => {
  const passthrough = ({ children }: Recorded) => children
  return {
    Dialog: passthrough,
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
    DialogTrigger: passthrough,
  }
})

beforeEach(() => {
  recorded.length = 0
})

describe('TeamReviewAlerts with every recipient named on the manager cards', () => {
  const alerts = (disabled: boolean) =>
    renderToStaticMarkup(
      createElement(TeamReviewAlerts, {
        propertyId: 'property-1',
        state: {
          assignments: [{ userId: 'user-1' }],
          eligibleManagers: [{ userId: 'user-1' }, { userId: 'user-2' }],
          revision: 3,
          responsibilityNeeded: false,
        },
        members: [{ userId: 'user-1', name: 'Ada', email: 'ada@example.com' }],
        disabled,
        update: Object.assign(async () => {}, {
          isPending: false,
          error: null,
          isSuccess: false,
          data: null,
        }),
      }),
    )

  it('offers the change without repeating who gets the alerts', () => {
    expect(alerts(false)).not.toContain('Review alerts go to')
    const change = recorded.find(
      (props) => props['aria-label'] === 'Change review alerts',
    )
    expect(change?.children).toBe('Change review alerts')
  })

  it('draws nothing for a viewer who cannot change them', () => {
    expect(alerts(true)).toBe('')
  })
})

describe('TeamReviewAlerts save', () => {
  it('shows an eligible recipient missing from the directory instead of admin fallback', () => {
    const markup = renderToStaticMarkup(
      createElement(TeamReviewAlerts, {
        propertyId: 'property-1',
        state: {
          assignments: [{ userId: 'new-manager' }],
          eligibleManagers: [{ userId: 'new-manager' }],
          revision: 3,
          responsibilityNeeded: false,
        },
        members: [],
        disabled: false,
        update: Object.assign(async () => {}, {
          isPending: false,
          error: null,
          isSuccess: false,
          data: null,
        }),
      }),
    )
    expect(markup).toContain('Review alerts go to Another manager')
    expect(markup).toContain('aria-checked="true"')
    expect(markup).not.toContain('No manager selected')
  })

  it('shows admin fallback without offering a former manager to edit', () => {
    const markup = renderToStaticMarkup(
      createElement(TeamReviewAlerts, {
        propertyId: 'property-1',
        state: {
          assignments: [{ userId: 'former' }],
          eligibleManagers: [{ userId: 'admin' }],
          revision: 3,
          responsibilityNeeded: false,
        },
        members: [
          { userId: 'former', name: 'Former manager', email: 'former@example.com' },
          { userId: 'admin', name: 'Ada', email: 'ada@example.com' },
        ],
        disabled: false,
        update: Object.assign(async () => {}, {
          isPending: false,
          error: null,
          isSuccess: false,
          data: null,
        }),
      }),
    )
    expect(markup).toContain('Review alerts go to account admins')
    expect(markup).toContain('Ada')
    expect(markup).not.toContain('Former manager')
  })

  it('settles a refused save instead of leaking the rejection', async () => {
    const saves: UpdateInput[] = []
    // A plain function, so the rejection is not pre-handled by a spy.
    const refusing: Action<UpdateInput> = Object.assign(
      async (input: UpdateInput) => {
        saves.push(input)
        throw new Error('Review alert recipients changed. Reload and try again.')
      },
      { isPending: false, error: null, isSuccess: false, data: null },
    )
    const markup = renderToStaticMarkup(
      createElement(TeamReviewAlerts, {
        propertyId: 'property-1',
        state: {
          assignments: [
            { userId: 'user-1' },
            { userId: 'user-2' },
            { userId: 'retired' },
            { userId: 'lost-access' },
          ],
          eligibleManagers: [{ userId: 'user-1' }, { userId: 'user-2' }],
          revision: 4,
          responsibilityNeeded: false,
        },
        members: [
          { userId: 'user-1', name: 'Ada', email: 'ada@example.com' },
          { userId: 'lost-access', name: 'Former manager', email: 'former@example.com' },
        ],
        update: refusing,
        disabled: false,
      }),
    )
    expect(markup).toContain('Review alerts go to Ada, Another manager')
    expect(markup).not.toContain('Former manager')
    const save = recorded.find((props) => props.children === 'Save review alerts')
    if (!save?.onClick) throw new Error('no Save control was rendered')

    const unhandled = await unhandledRejectionsDuring(() => save.onClick?.())

    expect(unhandled).toEqual([])
    expect(saves).toEqual([
      {
        data: {
          propertyId: 'property-1',
          managerUserIds: ['user-1', 'user-2'],
          expectedRevision: 4,
        },
      },
    ])
  })
})

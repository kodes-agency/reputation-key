import type { DraftStart } from '#/shared/reply/draft-session'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'

type Route = ReplyEditorDetails['route'] | 'explicit_template' | 'library_load'
type Result = 'delivered_writer' | 'delivered_local' | 'unavailable' | 'cancelled'
export type DraftActivityEntry = {
  requestKey: string
  route: Route
  trigger: DraftStart['trigger'] | null
  automatic: boolean
  joined: boolean
  outcome: Result | 'pending'
  start: number
  durationMs: number | null
  shown: boolean
  dismissed: boolean
  superseded: boolean
  adopted: boolean
  edited: boolean
  submitted: boolean
  undo: boolean
  restored: boolean
}

/** One mounted editor only. Keep the original request key, route, timing and
 * action flags. No content, entity identifiers, approvals or transport data.
 * Durable provider measurements have a separate, authenticated boundary. */
export function createDraftActivity() {
  const rows: DraftActivityEntry[] = []
  let assigned: DraftActivityEntry | undefined
  let predecessor: DraftActivityEntry | undefined
  let library: DraftActivityEntry | undefined
  function start(
    command: Pick<DraftStart, 'requestKey' | 'trigger' | 'preparation'> | null,
    route: Route,
  ) {
    const row: DraftActivityEntry = {
      requestKey: command?.requestKey ?? crypto.randomUUID(),
      route,
      trigger: command?.trigger ?? null,
      automatic: command?.preparation === 'automatic',
      start: Date.now(),
      outcome: 'pending',
      durationMs: null,
      joined: false,
      shown: false,
      dismissed: false,
      superseded: false,
      adopted: false,
      edited: false,
      submitted: false,
      undo: false,
      restored: false,
    }
    rows.push(row)
    return row
  }
  function finish(row: DraftActivityEntry, result: Result) {
    if (row.outcome !== 'pending') return
    row.durationMs = Math.max(0, Date.now() - row.start)
    row.outcome = result
  }
  function adopt(row: DraftActivityEntry | undefined) {
    predecessor = assigned
    assigned =
      row?.shown &&
      (row.outcome === 'delivered_writer' || row.outcome === 'delivered_local')
        ? row
        : undefined
    if (assigned) assigned.adopted = true
  }
  function forget() {
    predecessor = undefined
    assigned = undefined
  }
  return {
    start,
    finish,
    forget,
    history: () => rows.map((row) => ({ ...row })),
    adopted(key: string) {
      adopt(rows.find((row) => row.requestKey === key))
    },
    edited() {
      predecessor = assigned
      if (assigned) assigned.edited = true
    },
    // The press and the confirmed restoration are independent observations.
    undo() {
      const outgoing = assigned === predecessor ? undefined : assigned
      const prior = predecessor
      if (outgoing) outgoing.undo = true
      forget()
      return () => {
        if (outgoing) outgoing.restored = true
        assigned = prior
      }
    },
    submitting() {
      const original = assigned
      return () => {
        if (original) original.submitted = true
      }
    },
    // A library preview is its own local action. A menu read or a failed
    // request for another wording cannot consume the existing preview.
    beginLibrary() {
      return start(null, 'library_load')
    },
    showLibrary(row: DraftActivityEntry) {
      if (row.outcome !== 'pending') return
      if (library) library.superseded = true
      library = row
      row.shown = true
      finish(row, 'delivered_local')
    },
    closeLibrary(why: 'superseded' | 'dismissed' | 'loaded') {
      if (library && why !== 'loaded') library[why] = true
      library = undefined
    },
    loaded() {
      adopt(library)
      library = undefined
    },
    clear() {
      rows.length = 0
      forget()
      library = undefined
    },
  }
}

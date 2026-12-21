import { ControlSize } from '#/components/ui/control-size'
// Confirmed contacts and signatures at one property. It edits only the details in the
// parent's change set, plus the settings an admin explicitly repoints while removing
// a detail. Previews, confirmation and saving belong to the parent editor.
import { useEffect, useId } from 'react'
import { AddAction } from '#/components/ui/add-action'
import { Button } from '#/components/ui/button'
import { SectionTitle } from '#/components/ui/section-title'
import type { ScenarioState, VoiceDetail } from '#/shared/reply-library/scenario-settings'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import {
  useReplyDetailsDirectory,
  type DraftEntry,
  type RemovePanel,
} from './reply-details-directory-state'
import { ReplyDetailsEntry } from './reply-details-entry'
import { ReplyDetailsForm } from './reply-details-form'
import { replacementChoices, retirementTargets } from './reply-details-retire'
import { ReplyDetailsRetirePanel } from './reply-details-retire-panel'
import { stagedChange } from './reply-details-staging'
import { detailUses, type DetailUses } from './reply-details-uses'
import { usesSummary } from './reply-details-uses-list'
import { KIND_NOUN, count, type DetailKind } from './reply-details-words'

export type ReplyDetailsDirectoryProps = Readonly<{
  /** The saved settings. The directory shows them with `changes` applied. */
  state: ScenarioState
  changes: ScenarioChanges
  onChange: (changes: ScenarioChanges) => void
  disabled?: boolean
  onUnfinished?: (pending: boolean) => void
}>

const GROUPS: readonly { kind: DetailKind; title: string; empty: string }[] = [
  { kind: 'signer', title: 'Signatures', empty: 'No signatures yet.' },
  { kind: 'contact', title: 'Contacts', empty: 'No contacts yet.' },
]

function reach(uses: DetailUses): string | null {
  if (uses.situations === 0) return null
  return `${usesSummary(uses)} This change reaches all of them. For one exception, add a separate detail and choose it only there.`
}

export function ReplyDetailsDirectory({
  state,
  changes,
  onChange,
  disabled = false,
  onUnfinished,
}: ReplyDetailsDirectoryProps) {
  const base = useId()
  const directory = useReplyDetailsDirectory({ state, changes, onChange })
  const { view, drafts, panels, removed } = directory
  const idOf = (key: string) => `${base}-${key}`

  const form = (
    key: string,
    entry: DraftEntry,
    title: string,
    uses: DetailUses | null,
  ) => (
    <ReplyDetailsForm
      id={idOf(key)}
      title={title}
      isNew={entry.isNew}
      open={entry}
      reach={uses ? reach(uses) : null}
      disabled={disabled}
      onChange={(open) => directory.updateDraft(key, open)}
      onStage={() => directory.stage(key)}
      onDiscard={() => directory.discardDraft(key)}
    />
  )

  const entry = (detail: VoiceDetail) => {
    const uses = detailUses(view.state, detail.id)
    const staged = stagedChange(changes, detail.id)?.action ?? null
    const isNew = !state.details.some((saved) => saved.id === detail.id)
    const targets =
      staged === 'retire' || panels[detail.id]
        ? retirementTargets(state, view.state, detail.id)
        : []
    const unresolved = staged === 'retire' && targets.length > 0
    const panel: RemovePanel | null =
      panels[detail.id] ?? (unresolved ? { choice: '', message: null } : null)
    const draft = drafts[detail.id]
    return (
      <li key={detail.id}>
        <ReplyDetailsEntry
          id={idOf(detail.id)}
          detail={detail}
          staged={staged}
          uses={uses}
          busy={draft !== undefined || panel !== null}
          disabled={disabled}
          onEdit={() => directory.edit(detail)}
          onUndo={() => directory.undo(detail.id)}
          onRemove={() => directory.openRemove(detail.id)}
        />
        {draft ? (
          <div className="pb-4">
            {form(detail.id, draft, `Edit ${detail.label}`, uses)}
          </div>
        ) : null}
        {panel ? (
          <div className="pb-4">
            <ReplyDetailsRetirePanel
              id={idOf(detail.id)}
              detail={detail}
              isNew={isNew}
              places={targets.length}
              choices={replacementChoices(state, view.state, detail.id, view.retiring)}
              choice={panel.choice}
              message={panel.message}
              disabled={disabled}
              onChoice={(choice) => directory.choose(detail.id, choice)}
              onConfirm={() => directory.confirmRemove(detail, panel)}
              onKeep={() =>
                unresolved ? directory.undo(detail.id) : directory.keep(detail.id)
              }
            />
          </div>
        ) : null}
      </li>
    )
  }

  const listed = new Set(view.state.details.map((detail) => detail.id))
  const newDrafts = Object.entries(drafts).filter(
    ([key, open]) => open.isNew && !listed.has(key),
  )
  const discarded = Object.entries(removed).filter(
    ([key, item]) => item.isNew && !listed.has(key),
  )
  const unfinished = Object.keys(drafts).length
  const pending = unfinished > 0 || Object.keys(panels).length > 0
  useEffect(() => {
    onUnfinished?.(pending)
    return () => onUnfinished?.(false)
  }, [onUnfinished, pending])

  return (
    <ControlSize value="touch">
      <section aria-labelledby={`${base}-title`} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <SectionTitle level={3} id={`${base}-title`}>
              Contacts and signatures
            </SectionTitle>
            <p className="text-sm text-muted-foreground">
              Confirmed details that reply settings can choose. A change here reaches
              every reply situation that chooses the detail.
            </p>
          </div>
          <AddAction
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={directory.addNew}
          >
            Add detail
          </AddAction>
        </div>
        {newDrafts.map(([key, open]) => (
          <div key={key}>
            {form(key, open, `New ${KIND_NOUN[open.draft.kind]}`, null)}
          </div>
        ))}
        {GROUPS.map(({ kind, title, empty }) => {
          const details = view.state.details.filter((detail) => detail.kind === kind)
          return (
            <div key={kind} className="flex flex-col">
              <p
                id={`${base}-${kind}`}
                className="text-sm font-medium text-muted-foreground"
              >
                {title}
              </p>
              {details.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">{empty}</p>
              ) : (
                <ul
                  aria-labelledby={`${base}-${kind}`}
                  className="flex flex-col divide-y"
                >
                  {details.map(entry)}
                </ul>
              )}
            </div>
          )
        })}
        {discarded.map(([key, item]) => (
          <p
            key={key}
            role="status"
            className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
          >
            Discarded {item.label}.
            <Button
              type="button"
              variant="link"
              size="inline"
              touch
              disabled={disabled}
              onClick={() => directory.undo(key)}
            >
              Undo<span className="sr-only"> discarding {item.label}</span>
            </Button>
          </p>
        ))}
        {unfinished > 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            {count(unfinished, 'detail is', 'details are')} not in your changes yet. Add
            each one to your changes or discard it.
          </p>
        ) : null}
      </section>
    </ControlSize>
  )
}

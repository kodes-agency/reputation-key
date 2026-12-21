import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReplyLibraryDto } from '#/contexts/reputation/library/contracts'
import type {
  ScenarioChanges,
  ScenarioCommand,
  ScenarioFacts,
  ScenarioPreview,
} from '#/contexts/reputation/library/scenario-voice.contracts'
import { canonicalizeRfc8785 } from '#/shared/json/canonical-json'
import {
  EMPTY_SCENARIO_STATE,
  type ScenarioScope,
  type ScenarioState,
} from '#/shared/reply-library/scenario-settings'
import {
  absorbChanges,
  applyCommand,
  dropEdits,
  EMPTY_SCENARIO_DRAFT,
  overlappingEdits,
  previewCommand,
  prospectiveState,
  toChanges,
  type ScenarioDraft,
} from './reply-scenario-model'
import {
  afterApply,
  afterPreview,
  EDITING,
  failed,
  unconfirmedSave,
  heldReview,
  reviewCurrent,
  type ScenarioSession,
} from './reply-scenario-session'

export type EditorProps = Readonly<{
  propertyId: string
  library: ReplyLibraryDto
  onCommand: (command: ScenarioCommand) => Promise<ReplyLibraryDto>
}>

const FIRST_SCOPE: ScenarioScope = { scenario: 'praise', language: 'all', topic: 'base' }
const STALE = 'Your choices or the saved settings changed.'

function sameState(a: ScenarioState, b: ScenarioState): boolean {
  return canonicalizeRfc8785(a) === canonicalizeRfc8785(b)
}

function staleMessage(
  held: ReturnType<typeof heldReview>,
  facts: ScenarioFacts | undefined,
) {
  if (!held || !facts) return STALE
  const previous = held.comparison.facts
  if (previous.languageTag !== facts.languageTag)
    return 'The default reply language changed.'
  if (previous.propertyName !== facts.propertyName)
    return 'The public property name changed.'
  return STALE
}

async function applyReviewedChange({
  review,
  requestRef,
  onCommand,
  onSession,
  onSaved,
}: {
  review: NonNullable<ReturnType<typeof heldReview>>
  requestRef: { current: number }
  onCommand: EditorProps['onCommand']
  onSession: (session: ScenarioSession) => void
  onSaved: () => void
}) {
  const id = (requestRef.current += 1)
  onSession({ step: 'applying', review })
  try {
    const answer = await onCommand(applyCommand(review.preview, review.confirmation))
    if (id !== requestRef.current) return
    const next = afterApply(answer)
    onSession(next)
    if (next.step === 'saved') onSaved()
  } catch {
    if (id === requestRef.current) onSession(unconfirmedSave())
  }
}

function useScenarioCommands({
  preview,
  facts,
  session,
  onCommand,
  setSession,
  requestRef,
  onSaved,
}: {
  preview: ScenarioPreview
  facts: ScenarioFacts | undefined
  session: ScenarioSession
  onCommand: EditorProps['onCommand']
  setSession: (session: ScenarioSession) => void
  requestRef: { current: number }
  onSaved: () => void
}) {
  const runPreview = useCallback(async () => {
    const id = (requestRef.current += 1)
    setSession({ step: 'previewing' })
    try {
      const answer = await onCommand(preview)
      if (id === requestRef.current) setSession(afterPreview(preview, answer))
    } catch {
      if (id === requestRef.current) setSession(failed())
    }
  }, [onCommand, preview, requestRef, setSession])

  const confirm = useCallback(async () => {
    const review = heldReview(session)
    if (review === null || !reviewCurrent(review, preview, facts)) return
    await applyReviewedChange({
      review,
      requestRef,
      onCommand,
      onSession: setSession,
      onSaved,
    })
  }, [facts, onCommand, onSaved, preview, requestRef, session, setSession])

  const cancel = useCallback(() => {
    requestRef.current += 1
    setSession(EDITING)
  }, [requestRef, setSession])

  return { runPreview, confirm, cancel }
}

function useHeldReview(preview: ScenarioPreview, facts: ScenarioFacts | undefined) {
  const [session, setSession] = useState<ScenarioSession>(EDITING)
  const requestRef = useRef(0)
  const current = useRef(session)
  useEffect(() => {
    current.current = session
  })

  // A review stands only for the exact patch, facts and versions it was made for.
  const held = heldReview(session)
  const stale =
    held !== null && session.step !== 'applying' && !reviewCurrent(held, preview, facts)
  if (stale) {
    // Discard the signed review permanently, even if a later refresh restores
    // the same name or language. Keep the admin's edits for a new preview.
    setSession({
      step: 'editing',
      notice: { tone: 'info', message: staleMessage(held, facts) },
    })
  }

  const clearReview = useCallback(() => {
    const now = current.current
    if (now.step === 'editing' && now.notice === null) return
    requestRef.current += 1
    current.current = EDITING
    setSession(EDITING)
  }, [])
  return { session, setSession, requestRef, clearReview }
}

/**
 * The editing session: the snapshot editing began from, unsaved choices kept in memory,
 * and one preview or apply at a time. A refresh never submits anything.
 */
export function useScenarioEditor({ propertyId, library, onCommand }: EditorProps) {
  const latest = library.scenarioState ?? EMPTY_SCENARIO_STATE
  const [baseline, setBaseline] = useState(latest)
  const [draft, setDraft] = useState<ScenarioDraft>(EMPTY_SCENARIO_DRAFT)
  const [scope, setScope] = useState<ScenarioScope>(FIRST_SCOPE)
  const conflicts = useMemo(
    () => overlappingEdits(baseline, latest, draft),
    [baseline, latest, draft],
  )

  const changes: ScenarioChanges = useMemo(
    () => toChanges(latest, draft),
    [latest, draft],
  )
  const prospect = useMemo(() => prospectiveState(latest, changes), [latest, changes])
  const preview = useMemo(
    () =>
      previewCommand({
        propertyId,
        versions: library.voiceVersion,
        changes,
      }),
    [propertyId, library.voiceVersion, changes],
  )

  const facts = library.scenarioFacts
  const { session, setSession, requestRef, clearReview } = useHeldReview(preview, facts)

  const edit = useCallback(
    (update: (current: ScenarioDraft) => ScenarioDraft) => {
      setDraft(update)
      // Independent edits follow a refresh. Overlapping ones wait for the admin.
      if (conflicts.length === 0 && !sameState(baseline, latest)) setBaseline(latest)
      clearReview()
    },
    [baseline, clearReview, conflicts.length, latest],
  )

  const clearDraft = useCallback(() => setDraft(EMPTY_SCENARIO_DRAFT), [])
  const { runPreview, confirm, cancel } = useScenarioCommands({
    preview,
    facts,
    session,
    onCommand,
    setSession,
    requestRef,
    onSaved: clearDraft,
  })

  const keepMine = useCallback(() => setBaseline(latest), [latest])
  const takeSaved = useCallback(() => {
    edit((current) => dropEdits(current, conflicts))
    setBaseline(latest)
  }, [conflicts, edit, latest])

  const setChanges = useCallback(
    (next: ScenarioChanges) => edit((current) => absorbChanges(current, latest, next)),
    [edit, latest],
  )

  return {
    latest,
    draft,
    scope,
    setScope,
    session,
    changes,
    prospect,
    conflicts,
    edit,
    setChanges,
    runPreview,
    confirm,
    cancel,
    keepMine,
    takeSaved,
  }
}

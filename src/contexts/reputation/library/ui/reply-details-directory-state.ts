// The directory's local, unsaved work. It holds open forms, removal panels and what Undo
// restores. Only a confirmed, staged change ever reaches the parent's change set.
import { useMemo, useState } from 'react'
import type { ScenarioState, VoiceDetail } from '#/shared/reply-library/scenario-settings'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import { draftFromDetail, emptyDraft } from './reply-details-draft'
import type { OpenDraft } from './reply-details-form'
import { LEAVE_OUT } from './reply-details-retire-panel'
import {
  retireDetail,
  undoRetirement,
  type RetireChoice,
  type RetireRestore,
} from './reply-details-retire'
import {
  prospectiveDirectory,
  stageDetail,
  stagedChange,
  unstageDetail,
  type DirectoryView,
  type StageTarget,
} from './reply-details-staging'

export type DraftEntry = OpenDraft & Readonly<{ target: StageTarget; isNew: boolean }>
export type RemovePanel = Readonly<{ choice: string; message: string | null }>
export type Removed = Readonly<{ restore: RetireRestore; label: string; isNew: boolean }>

type Input = Readonly<{
  state: ScenarioState
  changes: ScenarioChanges
  onChange: (changes: ScenarioChanges) => void
}>

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record
  return rest
}

function choiceOf(choice: string): RetireChoice | null {
  if (choice === '') return null
  return choice === LEAVE_OUT ? { action: 'omit' } : { action: 'use', value: choice }
}

const fresh = { confirmed: false, errors: {}, message: null } as const

export function useReplyDetailsDirectory({ state, changes, onChange }: Input) {
  const [drafts, setDrafts] = useState<Readonly<Record<string, DraftEntry>>>({})
  const [panels, setPanels] = useState<Readonly<Record<string, RemovePanel>>>({})
  const [removed, setRemoved] = useState<Readonly<Record<string, Removed>>>({})
  const view: DirectoryView = useMemo(
    () => prospectiveDirectory(state, changes),
    [state, changes],
  )

  const addNew = () => {
    const localId = `new-${crypto.randomUUID()}`
    const entry: DraftEntry = {
      ...fresh,
      draft: emptyDraft('signer'),
      target: { action: 'create', localId },
      isNew: true,
    }
    setDrafts((current) => ({ ...current, [localId]: entry }))
  }

  const edit = (detail: VoiceDetail) => {
    const saved = state.details.find((entry) => entry.id === detail.id)
    const target: StageTarget = saved
      ? { action: 'replace', id: saved.id, expectedRevision: saved.revision }
      : { action: 'create', localId: detail.id }
    const entry: DraftEntry = {
      ...fresh,
      draft: draftFromDetail(detail),
      target,
      isNew: !saved,
    }
    setDrafts((current) => ({ ...current, [detail.id]: entry }))
  }

  const updateDraft = (key: string, open: OpenDraft) =>
    setDrafts((current) => {
      const entry = current[key]
      return entry ? { ...current, [key]: { ...entry, ...open } } : current
    })

  const stage = (key: string) => {
    const entry = drafts[key]
    if (!entry) return
    const result = stageDetail({ state, changes, ...entry })
    if (result.status === 'invalid') {
      updateDraft(key, { ...entry, errors: result.errors, message: result.message })
      return
    }
    onChange(result.changes)
    setDrafts((current) => without(current, key))
  }

  const discardDraft = (key: string) => setDrafts((current) => without(current, key))

  const undo = (id: string) => {
    const kept = removed[id]
    const staged = stagedChange(changes, id)
    if (staged?.action === 'retire' || kept) {
      onChange(
        kept ? undoRetirement(changes, id, kept.restore) : unstageDetail(changes, id),
      )
      setRemoved((current) => without(current, id))
      return
    }
    onChange(unstageDetail(changes, id))
  }

  const openRemove = (id: string) =>
    setPanels((current) => ({ ...current, [id]: { choice: '', message: null } }))
  const keep = (id: string) => setPanels((current) => without(current, id))
  const choose = (id: string, choice: string) =>
    setPanels((current) => ({ ...current, [id]: { choice, message: null } }))

  const confirmRemove = (detail: VoiceDetail, panel: RemovePanel) => {
    const result = retireDetail({
      state,
      changes,
      id: detail.id,
      choice: choiceOf(panel.choice),
    })
    if (result.status === 'invalid') {
      setPanels((current) => ({
        ...current,
        [detail.id]: { ...panel, message: result.message },
      }))
      return
    }
    onChange(result.changes)
    const isNew = !state.details.some((entry) => entry.id === detail.id)
    setRemoved((current) => ({
      ...current,
      [detail.id]: { restore: result.restore, label: detail.label, isNew },
    }))
    setPanels((current) => without(current, detail.id))
    setDrafts((current) => without(current, detail.id))
  }

  return {
    view,
    drafts,
    panels,
    removed,
    addNew,
    edit,
    updateDraft,
    stage,
    discardDraft,
    undo,
    openRemove,
    keep,
    choose,
    confirmRemove,
  }
}

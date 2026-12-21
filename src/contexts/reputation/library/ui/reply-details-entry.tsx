// One contact or signature in the directory. It shows its wording in each language, where it is
// chosen, what is staged for it and the actions that change it.
import { Badge, type BadgeVariant } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import {
  SCENARIO_LANGUAGES,
  type VoiceDetail,
} from '#/shared/reply-library/scenario-settings'
import type { DetailChange } from '../scenario-voice.contracts'
import { formText } from './reply-details-impact-model'
import type { DetailUses } from './reply-details-uses'
import { ReplyDetailsUsesList } from './reply-details-uses-list'
import { KIND_NOUN, LANGUAGE_LABEL, type ScenarioLanguage } from './reply-details-words'

const STATUS: Readonly<
  Record<DetailChange['action'], { label: string; tone: BadgeVariant }>
> = {
  create: { label: 'New', tone: 'positive' },
  replace: { label: 'Changed', tone: 'neutral' },
  retire: { label: 'Being removed', tone: 'warn' },
}

function detailForms(
  detail: VoiceDetail,
): { language: ScenarioLanguage; text: string }[] {
  const forms: Partial<Record<ScenarioLanguage, Parameters<typeof formText>[0]>> =
    detail.forms
  return SCENARIO_LANGUAGES.flatMap((language) => {
    const text = formText(forms[language])
    return text === null ? [] : [{ language, text }]
  })
}

type Props = Readonly<{
  id: string
  detail: VoiceDetail
  staged: DetailChange['action'] | null
  uses: DetailUses
  /** An open form or removal panel for this entry. Its own actions hide meanwhile. */
  busy: boolean
  disabled: boolean
  onEdit: () => void
  onUndo: () => void
  onRemove: () => void
}>

function DetailActions({
  label,
  staged,
  disabled,
  onEdit,
  onUndo,
  onRemove,
}: Pick<Props, 'staged' | 'disabled' | 'onEdit' | 'onUndo' | 'onRemove'> & {
  label: string
}) {
  const retiring = staged === 'retire'
  return (
    <div className="flex flex-wrap gap-2">
      {retiring || staged === 'replace' ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onUndo}
        >
          {retiring ? 'Keep' : 'Undo change'}
          <span className="sr-only"> {label}</span>
        </Button>
      ) : null}
      {retiring ? null : (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onEdit}
          >
            Edit<span className="sr-only"> {label}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onRemove}
          >
            {staged === 'create' ? 'Discard' : 'Remove'}
            <span className="sr-only"> {label}</span>
          </Button>
        </>
      )}
    </div>
  )
}

export function ReplyDetailsEntry({
  id,
  detail,
  staged,
  uses,
  busy,
  disabled,
  onEdit,
  onUndo,
  onRemove,
}: Props) {
  const noun = KIND_NOUN[detail.kind]
  const status = staged ? STATUS[staged] : null
  const retiring = staged === 'retire'
  return (
    <div className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p id={`${id}-name`} className="text-sm font-medium wrap-anywhere">
            {detail.label}
          </p>
          {status ? <Badge variant={status.tone}>{status.label}</Badge> : null}
        </div>
        {busy ? null : (
          <DetailActions
            label={detail.label}
            staged={staged}
            disabled={disabled}
            onEdit={onEdit}
            onUndo={onUndo}
            onRemove={onRemove}
          />
        )}
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
        {detailForms(detail).map(({ language, text }) => (
          <div key={language} className="contents">
            <dt className="text-muted-foreground">{LANGUAGE_LABEL[language]}</dt>
            <dd className="wrap-anywhere">{text}</dd>
          </div>
        ))}
      </dl>
      {retiring && uses.direct.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          This {noun} is removed once you confirm your changes.
        </p>
      ) : (
        <ReplyDetailsUsesList id={id} uses={uses} />
      )}
    </div>
  )
}

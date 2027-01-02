import { ControlSize } from '#/components/ui/control-size'
import { useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '#/components/ui/card'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { parseCanonicalReplyLanguageTag } from '#/shared/reply-language-catalogue'
import {
  BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS,
  isBuiltinReplyVoiceLanguageGroup,
  type BuiltinReplyVoiceLanguageGroup,
} from '#/shared/reply-library/reply-voice-language-groups'
import { ReplyDetailsDirectory } from './reply-details-directory'
import { chooseLength, chooseValue } from './reply-scenario-choices'
import { type FieldActions } from './reply-scenario-controls'
import { useScenarioEditor, type EditorProps } from './reply-scenario-editor-state'
import { fieldViews, FIELD_LABEL } from './reply-scenario-fields'
import { ScenarioFieldsPanel } from './reply-scenario-fields-panel'
import {
  discardField,
  EMPTY_SCENARIO_DRAFT,
  hasChanges,
  resetField,
  setSplit,
  splitWith,
} from './reply-scenario-model'
import { resolveInherited, resolveScope } from './reply-scenario-resolve'
import { ScenarioNoticeBanner, ScenarioReviewStep } from './reply-scenario-review'
import { heldReview } from './reply-scenario-session'
import { ScenarioSelector, ScenarioSplit } from './reply-scenario-selector'
import {
  isSplitChild,
  LANGUAGE_LABEL,
  LANGUAGE_SHORT,
  scopeLabel,
  type SplitSide,
} from './reply-scenario-situations'
import { situationMarks } from './reply-scenario-marks'
import { ReplyScenarioSummary } from './reply-scenario-summary'
import { ScenarioModes } from './reply-scenario-modes'

const GROUP_OF: Readonly<Record<SplitSide, 'stars_1_2' | 'stars_4_5'>> = {
  low: 'stars_1_2',
  high: 'stars_4_5',
}

function factsGroup(tag: string | null | undefined): BuiltinReplyVoiceLanguageGroup {
  const group = tag ? parseCanonicalReplyLanguageTag(tag)?.templateGroup : undefined
  return group !== undefined && isBuiltinReplyVoiceLanguageGroup(group)
    ? group
    : 'en-Latn'
}

type Editor = ReturnType<typeof useScenarioEditor>

function SavedNotice({
  session,
  propertyName,
}: {
  session: Editor['session']
  propertyName: string
}) {
  if (session.step !== 'saved') return null
  return (
    <p role="status" className="text-sm">
      {session.unchanged
        ? 'Nothing needed saving. Your settings are as they were.'
        : `Saved for ${propertyName}. New replies use these settings once situation replies are turned on.`}
    </p>
  )
}

function ConflictingEdits({ editor }: { editor: Editor }) {
  if (editor.conflicts.length === 0) return null
  return (
    <Alert variant="warning">
      <AlertTitle wrap>Someone else changed these settings</AlertTitle>
      <AlertDescription spaced>
        <ul className="list-disc pl-5">
          {editor.conflicts.map(({ scope: at, field }) => (
            <li key={`${scopeLabel(at)}-${field}`}>
              {scopeLabel(at)}: {FIELD_LABEL[field]}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={editor.keepMine}>
            Keep my changes
          </Button>
          <Button type="button" variant="outline" onClick={editor.takeSaved}>
            Use the saved values
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}

function ExampleLanguage({
  language,
  disabled,
  onChange,
}: {
  language: BuiltinReplyVoiceLanguageGroup
  disabled: boolean
  onChange: (group: BuiltinReplyVoiceLanguageGroup) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <span className="text-sm font-medium">Example language</span>
      <SegmentedControl
        aria-label="Show examples in"
        disabled={disabled}
        value={language}
        options={BUILTIN_REPLY_VOICE_LANGUAGE_GROUPS.map((group) => ({
          value: group,
          label: LANGUAGE_SHORT[group],
          accessibleLabel: LANGUAGE_LABEL[group],
        }))}
        onValueChange={(value) => {
          if (isBuiltinReplyVoiceLanguageGroup(value)) onChange(value)
        }}
      />
    </div>
  )
}

function NamePlacementNote({
  privacy,
  namedInSentence,
}: {
  privacy: boolean
  namedInSentence: boolean
}) {
  if (!privacy && !namedInSentence) return null
  return (
    <p className="text-sm text-muted-foreground">
      {privacy
        ? 'Privacy mode keeps customer names out of greetings and replies, even when a name is selected.'
        : 'A first name goes in the sentence only when approved wording fits. Otherwise the reply stays unnamed.'}
    </p>
  )
}

function ScenarioFieldsAtScope({
  editor,
  library,
  propertyName,
  picked,
  shown,
  effective,
  inherited,
  actions,
  checking,
}: {
  editor: Editor
  library: EditorProps['library']
  propertyName: string
  picked: BuiltinReplyVoiceLanguageGroup
  shown: Editor['latest']
  effective: ReturnType<typeof resolveScope>
  inherited: ReturnType<typeof resolveInherited>
  actions: FieldActions
  checking: boolean
}) {
  if (effective.status !== 'ready' || inherited.status !== 'ready')
    return (
      <Alert variant="destructive">
        <AlertTitle wrap>This situation cannot be shown</AlertTitle>
        <AlertDescription>
          {effective.status === 'invalid' ? effective.reason : null}
          {inherited.status === 'invalid' ? inherited.reason : null}
        </AlertDescription>
      </Alert>
    )
  const { scope, latest, draft } = editor
  return (
    <>
      <NamePlacementNote
        privacy={library.voice.privacyMode.value}
        namedInSentence={
          effective.useFirstName && effective.namePlacement === 'in_sentence'
        }
      />
      <ScenarioModes
        key={JSON.stringify([scope, picked, propertyName, library.voiceVersion])}
        editor={editor}
        library={library}
        propertyName={propertyName}
        group={picked}
        current={effective}
      />
      <ScenarioFieldsPanel
        key={scope.scenario + scope.language + scope.topic}
        views={fieldViews({ state: latest, draft, scope, effective, inherited })}
        scope={scope}
        voice={effective}
        prospective={shown}
        disabled={checking}
        actions={actions}
      />
    </>
  )
}

function ScenarioPreviewFooter({
  editor,
  checking,
  blocked,
}: {
  editor: Editor
  checking: boolean
  blocked: boolean
}) {
  const changed = hasChanges(editor.changes)
  return (
    <CardFooter className="flex flex-wrap justify-end gap-2">
      {changed ? (
        <Button
          type="button"
          variant="ghost"
          disabled={checking}
          onClick={() => editor.edit(() => EMPTY_SCENARIO_DRAFT)}
        >
          Discard changes
        </Button>
      ) : null}
      <Button
        type="button"
        pending={checking}
        pendingLabel="Checking…"
        disabled={
          blocked ||
          !changed ||
          editor.prospect.status !== 'ready' ||
          editor.conflicts.length > 0
        }
        onClick={() => void editor.runPreview()}
      >
        Review changes
      </Button>
    </CardFooter>
  )
}

/** Reply settings for each situation at one property, with manual examples. */
export function ReplyScenarioEditor(props: EditorProps) {
  return (
    <ControlSize value="touch">
      {props.library.canManage !== true ? (
        <ReplyScenarioSummary choices={props.library.effectiveScenarios ?? []} />
      ) : props.library.scenarioState ? (
        <ScenarioEditorCard {...props} />
      ) : null}
    </ControlSize>
  )
}

function ScenarioEditorCard(props: EditorProps) {
  const editor = useScenarioEditor(props)
  const { library } = props
  const facts = library.scenarioFacts
  const propertyName = facts?.propertyName ?? ''
  const [picked, setPicked] = useState(() => factsGroup(facts?.languageTag))
  const { scope, latest, draft, prospect, session } = editor
  const shown = prospect.status === 'ready' ? prospect.state : latest
  const checking = session.step === 'previewing'
  const input = { state: shown, voice: library.voice, scope, group: picked }
  const effective = resolveScope(input)
  const inherited = resolveInherited(input)
  const marks = situationMarks(latest, draft)

  const [lengthBlocked, setLengthBlocked] = useState(false)
  const [pendingDetails, setPendingDetails] = useState(false)
  const actions: FieldActions = {
    blockLength: setLengthBlocked,
    choose: (field, value) => {
      if (field === 'mode' || field === 'length') return
      editor.edit((current) =>
        chooseValue({
          draft: current,
          state: latest,
          scope,
          field,
          value,
          details: shown.details,
        }),
      )
    },
    chooseLength: (min, max) =>
      editor.edit((current) =>
        chooseLength({ draft: current, state: latest, scope, min, max }),
      ),
    inherit: (field) =>
      editor.edit((current) => resetField(current, latest, scope, field)),
    undo: (field) => editor.edit((current) => discardField(current, scope, field)),
  }

  const review = heldReview(session)

  return (
    <Card className="min-w-0 wrap-anywhere">
      <CardHeader>
        <CardTitle as="h2">Replies by situation</CardTitle>
        <CardDescription>
          Choose how {propertyName} responds to each kind of review. You can try changes
          before saving.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-6">
        <ConflictingEdits editor={editor} />
        {session.step === 'editing' && session.notice ? (
          <ScenarioNoticeBanner
            notice={session.notice}
            changes={editor.changes}
            state={latest}
          />
        ) : null}
        <SavedNotice session={session} propertyName={propertyName} />
        {review ? (
          <ScenarioReviewStep
            review={review}
            changes={editor.changes}
            state={latest}
            applying={session.step === 'applying'}
            onConfirm={() => void editor.confirm()}
            onCancel={editor.cancel}
          />
        ) : (
          <>
            <ScenarioSelector
              scope={scope}
              prospective={shown}
              marks={marks}
              disabled={checking}
              onSelect={editor.setScope}
              exampleLanguage={
                scope.language === 'all' ? (
                  <ExampleLanguage
                    language={picked}
                    disabled={checking}
                    onChange={setPicked}
                  />
                ) : null
              }
            />
            <ScenarioSplit
              scope={scope}
              state={latest}
              split={(side) => splitWith(latest, draft, side)}
              disabled={checking}
              onSplit={(side, on) => {
                editor.edit((current) => setSplit(current, latest, side, on))
                // Joining a group moves a single-star selection back to the group.
                if (!on && isSplitChild(scope.scenario))
                  editor.setScope({ ...scope, scenario: GROUP_OF[side] })
              }}
            />
            {prospect.status === 'ready' ? null : (
              <Alert variant="destructive">
                <AlertTitle wrap>These choices do not fit together</AlertTitle>
                <AlertDescription>{prospect.message}</AlertDescription>
              </Alert>
            )}
            <ScenarioFieldsAtScope
              editor={editor}
              library={library}
              propertyName={propertyName}
              picked={picked}
              shown={shown}
              effective={effective}
              inherited={inherited}
              actions={actions}
              checking={checking}
            />
            <ReplyDetailsDirectory
              state={latest}
              changes={editor.changes}
              onChange={editor.setChanges}
              onUnfinished={setPendingDetails}
              disabled={checking}
            />
          </>
        )}
      </CardContent>
      {review ? null : (
        <ScenarioPreviewFooter
          editor={editor}
          checking={checking}
          blocked={
            lengthBlocked ||
            pendingDetails ||
            effective.status !== 'ready' ||
            inherited.status !== 'ready'
          }
        />
      )}
    </Card>
  )
}

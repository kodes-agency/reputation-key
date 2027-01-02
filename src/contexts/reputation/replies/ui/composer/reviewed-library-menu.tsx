import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { Button } from '#/components/ui/button'
import { ConfirmationDialog } from '#/components/ui/confirmation-dialog'
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSegment,
  DropdownMenuSegmentedGroup,
} from '#/components/ui/dropdown-menu'
import { cn } from '#/shared/class-names/utils'
import type { ReplyLanguageChoices } from '#/contexts/reputation/replies/ui/use-reply-composer'
import type { ReplyTemplateLanguageTarget } from '../../../library/contracts'
import {
  hasPropertyDefaultOption,
  replyLanguageEntryText,
  replyLanguageMenuEntries,
  templateLanguageOptions,
} from './reply-assist-language'
import {
  AssistSectionLabel,
  PropertyLanguageMissingItem,
} from './reply-assist-menu-parts'
import {
  languageDisplayName,
  type ReviewLanguageReadiness,
} from './reply-language-options'
import type { EditorState, ReviewedDraftEditor } from './reviewed-draft-editor'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import {
  LIBRARY_WORDS,
  createReviewedLibrary,
  libraryListFor,
  type LibraryDeps,
  type LibraryPhase,
  type ReviewedLibrary,
} from './reviewed-library-session'

export type ReviewedLibraryMenuProps = Readonly<{
  editor: ReviewedDraftEditor
  state: EditorState
  actions: ReviewedEditorActions
  disabled: boolean
  languageChoices: ReplyLanguageChoices
  reviewLanguageReadiness: ReviewLanguageReadiness
  target: ReplyTemplateLanguageTarget | null
  /** Supersede any active AI preview: a template preview is starting. */
  onStart: () => void
  /** The acknowledged load is installed: focus the reply field. */
  onLoaded: () => void
}>

/** One session per editor; a new editor never inherits an old preview. */
function useLibrary(props: ReviewedLibraryMenuProps, loaded: () => void) {
  const current: LibraryDeps = {
    editor: props.editor,
    actions: props.actions,
    onStart: props.onStart,
    onLoaded: loaded,
  }
  const create = () => ({
    editor: props.editor,
    library: createReviewedLibrary(current),
  })
  const [session, setSession] = useState(create)
  if (session.editor !== props.editor) setSession(create())
  const { library } = session
  useEffect(() => {
    library.resume()
    return () => library.dispose()
  }, [library])
  // Async steps read the latest callbacks, never the ones of the render that
  // started them.
  useLayoutEffect(() => {
    library.update(current)
  })
  const view = useSyncExternalStore(library.subscribe, library.read, library.read)
  useEffect(() => {
    library.observe(props.state, props.target)
  }, [library, props.state, props.target])
  return { library, view }
}

function TemplateLanguages({
  choices,
  disabled,
  onSwitch,
}: Readonly<{
  choices: ReplyLanguageChoices
  /** A switch supersedes a running draft, so it waits like the templates below. */
  disabled: boolean
  onSwitch: (tag: string) => void
}>) {
  const labelId = useId()
  const entries = replyLanguageMenuEntries(
    templateLanguageOptions(choices.options, choices.isReviewLanguageRecorded),
    choices.selectedTag,
  )
  if (entries.length < 2) return null
  return (
    <DropdownMenuGroup>
      <AssistSectionLabel id={labelId}>Templates in</AssistSectionLabel>
      <DropdownMenuSegmentedGroup
        aria-labelledby={labelId}
        value={choices.selectedTag ?? ''}
        onValueChange={onSwitch}
      >
        {entries.map((entry) => (
          <DropdownMenuSegment
            key={entry.tag}
            value={entry.tag}
            disabled={disabled || entry.disabledReason !== null}
            aria-label={replyLanguageEntryText(entry)}
            // The point of switching is to watch the list re-scope.
            onSelect={(event) => event.preventDefault()}
          >
            {entry.name}
          </DropdownMenuSegment>
        ))}
      </DropdownMenuSegmentedGroup>
    </DropdownMenuGroup>
  )
}

type Shown = Extract<LibraryPhase, { kind: 'confirm' | 'loading' }>

function PreviewBody({
  phase,
  library,
}: Readonly<{ phase: Shown; library: ReviewedLibrary }>) {
  const wordingId = useId()
  const { value } = phase.preview
  const confirming = phase.kind === 'confirm'
  const language = languageDisplayName(value.languageTag)
  return (
    <>
      <section aria-labelledby={wordingId} className="grid gap-2">
        <h3 id={wordingId} className="text-sm font-medium">
          {language ? `Wording in ${language}` : 'Wording'}
        </h3>
        {/* Scrollable, so it takes a tab stop and a name of its own. */}
        <div
          role="region"
          aria-labelledby={wordingId}
          tabIndex={0}
          className="focus-ring max-h-60 overflow-y-auto rounded-md border bg-muted p-3 text-sm whitespace-pre-wrap"
        >
          {value.text}
        </div>
      </section>
      {value.unfinished.length > 0 && (
        <Alert variant="warning">
          <AlertTitle wrap>Fill these in before you send</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {value.unfinished.map((field) => (
                <li key={field}>{field}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {value.hasAlternativeWording && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            pending={confirming && phase.refreshing}
            pendingLabel="Finding another wording…"
            disabled={!confirming || phase.noMore}
            onClick={() => void library.another()}
          >
            Show another wording
          </Button>
        </div>
      )}
    </>
  )
}

/**
 * What the menu did last. It has closed on the chosen template, so its loading and its
 * failure are in view; the other messages repeat what the page already shows.
 */
function libraryStatus(view: ReturnType<typeof useLibrary>['view']) {
  // The editor's own notice says what became of a load, and what to do about it.
  const failed = view.problem !== null && view.problem !== LIBRARY_WORDS.notLoaded
  return {
    text: view.status,
    failed,
    isInView: failed || view.phase.kind === 'previewing',
  }
}

/** One region, always mounted, so each message is also announced. */
export function LibraryStatusLine({
  status: { text, failed, isInView },
}: Readonly<{ status: ReturnType<typeof libraryStatus> }>) {
  return (
    <p
      role="status"
      className={cn(
        isInView ? 'basis-full px-1.5 text-xs' : 'sr-only',
        failed ? 'text-negative' : 'text-muted-foreground',
      )}
    >
      {text ?? ''}
    </p>
  )
}

/**
 * The reviewed editor's templates in the reply's More menu (property-reply-voice,
 * D: "Review the wording before saving"). Opening the menu lists the library for
 * the current target; choosing a template saves earlier typing, freezes the
 * displayed base and reads the strict `preview_library` wording. Nothing is
 * written until the manager confirms the exact words shown, and then
 * `editor.load` runs once. Cancelling, typing, a target change or a new base
 * drops the preview.
 *
 * `items` go inside the menu; the confirmation and the status must stay when the menu
 * closes.
 */
export function useReviewedLibraryMenu(props: ReviewedLibraryMenuProps) {
  const listLabelId = useId()
  const pendingFocus = useRef(false)
  const { library, view } = useLibrary(props, () => {
    pendingFocus.current = true
  })
  const { languageChoices, target, state } = props
  const list = libraryListFor(view, state.base.screen, target)
  const templates = list?.groups.flatMap((group) => group.templates) ?? []
  const listLanguage = languageDisplayName(list?.groups[0]?.languageGroup)
  const listName = listLanguage ? `Templates in ${listLanguage}` : 'Templates'
  const { phase } = view
  const working = phase.kind === 'previewing' || phase.kind === 'loading'
  const shown = phase.kind === 'confirm' || phase.kind === 'loading' ? phase : null
  const disabled = props.disabled || working
  const emptyRow = view.listing
    ? LIBRARY_WORDS.listing
    : (view.problem ?? list?.unavailableReason ?? 'No library templates for this review')

  const items = (
    <>
      <TemplateLanguages
        choices={languageChoices}
        disabled={disabled}
        onSwitch={(tag) =>
          void library.openMenu(languageChoices.updateLanguage(tag).target)
        }
      />
      {!hasPropertyDefaultOption(languageChoices.options) && (
        <PropertyLanguageMissingItem
          propertyId={state.base.screen.propertyId}
          reviewLanguageReadiness={props.reviewLanguageReadiness}
          isAutoDetecting={languageChoices.isAutoDetecting}
        />
      )}
      <DropdownMenuGroup aria-labelledby={listLabelId}>
        <AssistSectionLabel id={listLabelId}>{listName}</AssistSectionLabel>
        {templates.map((template) => (
          <DropdownMenuItem
            key={template.id}
            disabled={disabled}
            onSelect={() => void library.choose(template.id, template.title, target)}
          >
            {template.title}
          </DropdownMenuItem>
        ))}
        {templates.length === 0 && (
          <DropdownMenuItem disabled>{emptyRow}</DropdownMenuItem>
        )}
      </DropdownMenuGroup>
    </>
  )

  const confirmation = (
    <ConfirmationDialog
      open={shown !== null}
      onOpenChange={(next) => {
        if (!next) library.cancel()
      }}
      title={shown ? `Load “${shown.preview.title}”?` : 'Load template?'}
      description={
        state.base.reply
          ? 'Check the exact wording. Loading it replaces the words in your draft.'
          : 'Check the exact wording. Loading it starts your draft with these words.'
      }
      cancelLabel="Cancel"
      confirmLabel="Load template"
      pendingLabel="Loading…"
      confirmDisabled={phase.kind === 'confirm' && phase.refreshing}
      onConfirm={() => library.confirm()}
      onCloseAutoFocus={(event) => {
        if (!pendingFocus.current) return
        pendingFocus.current = false
        event.preventDefault()
        props.onLoaded()
      }}
    >
      {shown && <PreviewBody phase={shown} library={library} />}
    </ConfirmationDialog>
  )

  return {
    items,
    confirmation,
    status: libraryStatus(view),
    openList: () => void library.openMenu(target),
  }
}

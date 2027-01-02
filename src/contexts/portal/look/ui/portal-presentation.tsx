import { InheritedSetting } from '#/components/forms/inherited-setting'
import { PropertyLookLink } from './portal-look-property-link'
import type { PortalPreviewReader } from '#/components/features/portal/portal-preview/portal-preview-pane'
import type { PresentationDraft } from '#/contexts/portal/application/portal-management-contracts'
import { usePortalLookDraft } from '../../editor/ui/use-portal-look-draft'
import type { PortalPresentationInput } from '../property-look.contracts'
import { usePropertyLookPreview } from './use-property-look-preview'
import { usePresentationPreview } from './portal-look-preview-context'
import type { PortalLookActions, PortalLookTarget } from './portal-look-types'
import { LAYOUT_NAMES } from './presentation-summary'
import { GuestLayoutPicker } from './guest-layout-picker'
import { RatingQuestionField } from './rating-question-field'

type Props = Readonly<{
  target: PortalLookTarget
  property: PresentationDraft
  own: PresentationDraft
  save: PortalLookActions['savePresentation']
}>

type Change = PortalPresentationInput['change']

// One draft key per group. A null value means Follow. It is an edit in its
// own right, even if the current property value equals the pinned one.
function presentationOf({ property, own }: Props, change: Change): PresentationDraft {
  return {
    guestLayout:
      (change.group === 'layout' ? change.value : own.guestLayout) ??
      property.guestLayout,
    ratingQuestion:
      (change.group === 'question' ? change.value : own.ratingQuestion) ??
      property.ratingQuestion,
  }
}

function usePresentationChoice<G extends Change['group']>(
  props: Props,
  initial: Extract<Change, { group: G }>,
) {
  const show = usePresentationPreview()
  const { draft, edit } = usePortalLookDraft(
    'portal-look-' + initial.group,
    initial,
    async (value, saved) => {
      if (saved?.value === value.value) return { outcome: 'unchanged', saved }
      await props.save({ data: { ...props.target, change: value } })
      return { outcome: 'saved', saved: value }
    },
  )
  const choose = (change: typeof initial) => {
    show(presentationOf(props, change))
    edit(change)
  }
  return { draft, choose }
}

export function PortalLayoutChoice(
  props: Props &
    Readonly<{
      name: string
      propertyName: string
      getPortalPreview: PortalPreviewReader
    }>,
) {
  const { draft, choose } = usePresentationChoice<'layout'>(props, {
    group: 'layout',
    value: props.own.guestLayout ?? null,
  })
  const data = usePropertyLookPreview(
    { id: props.target.portalId, name: props.name },
    props.getPortalPreview,
  )
  const follows = draft.value === null
  const inherited = props.property.guestLayout
  return (
    <section aria-label="Layout" className="space-y-4 pb-5">
      <InheritedSetting
        variant="segmented"
        groupLabel="Layout source"
        source={<PropertyLookLink propertyId={props.target.propertyId} />}
        value={
          inherited
            ? LAYOUT_NAMES[inherited]
            : props.property.ratingQuestion || props.own.ratingQuestion
              ? 'Heritage'
              : 'original design'
        }
        commit="deferred"
        overridden={!follows}
        inheritLabel="Follow property"
        overrideLabel="Own layout"
        onOverride={() => choose({ group: 'layout', value: inherited ?? 'heritage' })}
        onInherit={() => choose({ group: 'layout', value: null })}
      />
      {follows ? null : (
        <GuestLayoutPicker
          data={data}
          question={
            props.own.ratingQuestion ?? props.property.ratingQuestion ?? 'experience'
          }
          selected={draft.value}
          onChange={(value) => choose({ group: 'layout', value })}
        />
      )}
      <p className="text-sm text-muted-foreground">
        {follows
          ? 'Layout changes at ' + props.propertyName + ' apply to this portal.'
          : 'Later layout changes at ' +
            props.propertyName +
            ' won’t replace this choice.'}
      </p>
    </section>
  )
}

export function PortalQuestionChoice(props: Props) {
  const { draft, choose } = usePresentationChoice<'question'>(props, {
    group: 'question',
    value: props.own.ratingQuestion ?? null,
  })
  return (
    <RatingQuestionField
      scope="portal"
      hasLayout={!!(props.own.guestLayout ?? props.property.guestLayout)}
      question={draft.value}
      propertyQuestion={props.property.ratingQuestion ?? 'experience'}
      onChange={(value) => choose({ group: 'question', value })}
    />
  )
}

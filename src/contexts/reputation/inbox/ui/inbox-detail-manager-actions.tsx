import { Flag, FlagOff } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Fact } from '#/components/ui/fact'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { SourceType } from '#/contexts/reputation/public-api'
import type { CasePart } from './inbox-case-member'
import { CaseActionLabel, CaseSpareGlyph } from './inbox-case-phone-layout'
import { INBOX_SOURCE_HANDLE_PERMISSION } from '#/contexts/reputation/inbox/ui/page/inbox-owner-control'

type Props = Readonly<{
  /** Decides the second half of the server's handle gate, with `inbox.write`. */
  sourceType: SourceType
  /**
   * A raised escalation not yet resolved (`isEscalated && escalationResolvedAt
   * === null`), derived once in `inbox-case-toolbar-props.ts` so this control,
   * the list and the `e` shortcut cannot disagree about which command a press
   * issues.
   */
  isEscalationActive: boolean
  /**
   * `isHeaderCommandPending` over all six item commands. It is computed
   * upstream because the toolbar hands one flag to all three group members, so
   * no member can lock a narrower set than its siblings (`inbox-header-command-pending.ts:19-26`).
   */
  isPending: boolean
  /** Already bound to the item's revision fence by the props selector. */
  onEscalate: () => void
  onResolveEscalation: () => void
  /** The id of the `Escalated` fact, which describes the control wherever it stands. */
  factId: string
  part?: CasePart
}>

/**
 * Last member of the case toolbar's controls: the escalation. It is a
 * control and a fact, kept apart, because the escalation is both a thing you
 * can DO and a thing that IS:
 *
 * | caller    | not escalated              | escalated                                    |
 * | --------- | -------------------------- | -------------------------------------------- |
 * | may act   | `[⚑ Escalate]` control     | `[⚐ Resolve]` control, then `⚑ Escalated`     |
 * | may not   | nothing (no fact to state) | `⚑ Escalated` fact alone                     |
 *
 * The control prints its word at every width: a flag alone does not say what a
 * press does, and a phone has no hover to ask. The word is also the whole
 * accessible name, with no `aria-label` to keep in step with it, and two e2e
 * journeys match it with `exact: true` (`inbox-triage.spec.ts`,
 * `inbox-handling-cycle.spec.ts`). So the state is not folded into the control: a
 * visible `Escalated` that the name `Resolve` does not contain fails WCAG 2.5.3
 * (label in name).
 *
 * So the state is a FACT, in words, at every width, for everyone — a filled
 * flag and `Escalated` in the negative text tone, which clears 4.5:1 on the
 * pane in both themes (`styles.css`, `--negative`). In the group it follows the
 * control, so a manager's controls stay one joined run and the fact sits in the
 * same place whether or not a control precedes it; on a phone it is one of the
 * facts under the title, and the control is the last button of the row. The control
 * is an ordinary bordered button — the fact carries the tone, so one red thing
 * says "escalated" instead of two — and its glyph is `FlagOff`, what a press
 * does. The fact is the control's `aria-describedby`, so a reader tabbing onto
 * `Resolve` also hears why.
 *
 * The fact's flag is filled and negative but sits on no surface, because a fact
 * draws no box.
 *
 * The permission gate reproduces the server's, then narrows it. Both commands
 * check `inbox.write` (`escalate-inbox-item.server.ts:42`, `resolve-escalation.server.ts:41`)
 * and then `canHandleInboxSource` (`:52`, `:51`), which is `inbox.write` AND
 * `SOURCE_HANDLE_PERMISSION[sourceType]` (`inbox-access.server.ts:36-38`). Neither
 * checks `inbox.manage`, and `inbox.manage` does not imply `inbox.write` — the
 * client `can` is a flat membership test (`usePermissions.ts:26`) and custom
 * roles carry no implication rules. Gating on `inbox.manage` alone would
 * offer a custom role holding it without `inbox.write` (or without
 * `feedback.handle`, on a private-feedback item) a command the server throws
 * on. Both server conjuncts are reproduced here, and `inbox.manage` stays on
 * top, deliberately narrower than the server: who may escalate is a product
 * decision. For every built-in role the three coincide.
 *
 * In the group, two elements as a fragment are two direct children — which is what its
 * `[&>*]` edge rules and `CASE_GROUP_CLASS` need to see.
 */
export function InboxDetailManagerActions({
  sourceType,
  isEscalationActive,
  isPending,
  onEscalate,
  onResolveEscalation,
  factId,
  part,
}: Props) {
  const { can } = usePermissions()
  const canCommand =
    can('inbox.write') &&
    can(INBOX_SOURCE_HANDLE_PERMISSION[sourceType]) &&
    can('inbox.manage')

  const fact = isEscalationActive ? (
    // `shrink-0`: the one fact whose word must never be ellipsised. From `md` a
    // long status or name gives first.
    <Fact id={factId} className="shrink-0 text-negative">
      <Flag className="size-3.5 fill-current" aria-hidden="true" />
      Escalated
    </Fact>
  ) : null

  if (part === 'fact') return fact
  if (!canCommand) return part === 'action' ? null : fact

  const Glyph = isEscalationActive ? FlagOff : Flag
  const command = {
    disabled: isPending,
    'aria-describedby': isEscalationActive ? factId : undefined,
    onClick: isEscalationActive ? onResolveEscalation : onEscalate,
  }
  const word = <span>{isEscalationActive ? 'Resolve' : 'Escalate'}</span>
  if (part === 'action') {
    return (
      <Button size="sm" variant="raised" {...command}>
        <CaseActionLabel>
          <CaseSpareGlyph>
            <Glyph aria-hidden="true" />
          </CaseSpareGlyph>
          {word}
        </CaseActionLabel>
      </Button>
    )
  }
  return (
    <>
      <Button size="sm" variant="outline" {...command}>
        <Glyph aria-hidden="true" />
        {word}
      </Button>
      {fact}
    </>
  )
}

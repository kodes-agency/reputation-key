---
status: accepted
date: 2026-12-16
---

# 0077 — Property reply voice by situation

## Why

A guest can report a duplicate charge in a five-star review. A star rating alone
cannot tell us what happened or even whether someone visited. A manager who
selects a written template can also have a particular opening or ending in mind.
Adding the property's general sign-off to that body can give the manager a
different reply from the one they chose.

## Decision

The 2026-12-21 decision authorizes one owner-operated property. Scope the
new editor, library, settings and drafting to the same organization and
property. All other properties retain their v2 workflow. Imported properties
continue using the existing setup. Relinking an enrolled property preserves
its reviewed settings.

One decision about the review governs the body and every local part. Resolve
negation, who is speaking and which business is involved. A supported serious
concern takes priority over a billing dispute, then consider complaints, mixed
feedback, praise with a small issue, praise and unclear feedback. Use a topic
exception only for a clear primary topic. Express regret and offer a check when
the reported issue warrants it. A low rating on its own or praise with a low
rating supplies no issue to investigate. Never admit liability or offer
compensation. Avoid celebratory language for unresolved issues.

A rating without text uses reviewed local wording for its star and language.
Allow no assumed visit, invented issue or automatic invitation to return.
Start with 1–2, 3 and 4–5 stars. Splitting a group retains its choices as
defaults. Show the effect on each star and language before merging it again.

An AccountAdmin can select Close match, Refine or New style separately by
situation. Resolve each field from the primary topic, then the situation,
trying the reply language before an explicit all-language setting at each
level. Keep the full language tag on the request. The greeting, contact,
closing and signature can each be inherited, supplied or left out. An omission
stops inheritance. Omitting the signature also omits its sign-off. Use a first
name only once and only where permitted. Privacy mode takes priority.

Confirm public details at one property. Show every direct and inherited use
before replacing or retiring a contact or signer. A name, a role alone or a
team may sign. Keep legacy approvals within their existing star limits.
Changing a shared account default requires its own explicit choice. Save a
reviewed property change in one transaction after rechecking access, versions,
public name, language, changes and their effects. Managers can see effective
choices without receiving unused directory entries.

For the manual library, amend decision 2 of
[ADR 0073](0073-reply-voice-and-shared-reply-templates.md). A written template
loads just its expanded body. Show unfinished fields for the manager to replace.
A rating-only choice shows the complete, locally assembled reply for the actual
rating. In both cases the manager sees the exact text before loading it. A
changed source or selection requires a new preview. Loading creates or updates
an editable draft. Publication remains a separate human decision.

## Written drafting

Use the existing Reply Drafting permission and recorded notice for this
private pilot. Restrict its compatibility to the approved notice digest
and registered classifier and writer. Explain the provider, redaction,
one optional correction and narrower fallback from an information button
beside the AI button in the composer. It opens on hover, keyboard focus and
tap, and nothing is printed above the reply (amended 2027-01-01). The
composer of all other properties shows the same button with the same text
wherever AI can draft; its drafting rules and the timing of its background
draft do not change. At this property, background preparation starts after
the reply box has been open on Public reply in a visible browser tab for two
uninterrupted seconds. It does not start while Internal note is selected,
while the reply box is folded or while the browser tab is hidden. A draft
request needs no second confirmation. The explanation reads: "The AI service
that can also analyze your reviews reads this one, with contact details and
the customer’s name removed. It may write a draft and fix it once. If that
fails, or for some serious or unclear reviews, it may offer a template or
leave the reply to you. Nothing is published on its own."
An uncertain classification, a safety refusal or a
serious report leaves the manager to write a reply. Offer no automatic
template in those cases. A serious classification stops before writing.
The classifier sees the rating, language and redacted numbered sentences
of the current original. Where space permits, each sentence also carries
the Unicode start and exclusive end of each unmasked word. Compute those
positions locally after redaction. Require numeric evidence against the
unchanged sentence and withhold ambiguous or invalid references. Keep the
word index out of the writer, settlement and saved replies.

Resolve privacy once and bind that choice to the request before the first
dispatch. Require the same name handling at every stage and check it again
before assembly. A translated comment with no original cannot become a
star-only review. If a serious concern or payment dispute remains ambiguous,
withhold the draft.

Verify the main issue against the numbered evidence before selecting one set
of writing choices. Show the writer one invented example matching the case,
language group, opening and order. For example, an acknowledgement in a
mixed review may lead with the problem or the praise. Choose the example in
the requested order and keep it through repair. If a matching example is
missing or ambiguous, withhold the request.

The writer returns a body, language and sentence numbers.
The server checks all three and assembles approved local parts. Keep the same
opening and local choices through at most one repair. Require settled usage
before repair. A draft can be corrected for missing the configured word
range, adding a greeting or sign-off, speaking in the first person singular,
thanking the wrong person or stating a guest's claim as fact. Send fixed
fault codes with the original permitted inputs. Withhold the rejected wording.
Any other hard failure, including a privacy violation, ends the attempt.
A second failure ends generation.

Give each stage a separate operation and spend record under one actor,
request and deadline. Check room for both stages before paying for classification.
A writer can still lose capacity to concurrent work. Keep the original charge
in that case. Keep the six-call property limit and shared account
allocation in [ADR 0058](0058-ai-admission-lanes.md).

## An editable reply

Only a complete, checked preview can enter the editor. A preview leaves the
saved draft untouched until the manager chooses it. A known writing failure
can offer one matching local template while the original request is live.
The manager must choose to preview it and then accept it. A failed
classification or a safety refusal closes that option. Manual writing and
deliberate library choices remain separate actions.

Check the reviewed guest input, reply revision and publication cycle again
on save, approval and claim. A change to the guest input requires another
review even if the guest later restores the original text. Undo restores the
previous saved content only while its conditions still hold. Previewing a reply or
retrying its save cannot publish it.

## Release and data limits

These rules describe the new path. Keep existing provider operations, notices,
saved drafts and published replies under their original terms. Manual examples
use synthetic reviews. Illustrations may demonstrate proposed copy, which
requires owner review before use in replies. Keep contact details, guest names
and signatures local. Store no historical review or reply text for this feature.
Property rights cover the settings, confirmed directory and library order.

Release the new drafting path only together with its checked writer, local
draft delivery, publication safeguards, notice decision and approved copy.
This decision grants no permission to analyse past replies or to publish
automatically. See the [beta obligations](../obligations.md).

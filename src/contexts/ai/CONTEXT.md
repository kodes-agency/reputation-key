# AI — Context

**Audience:** Developers and agents working in `src/contexts/ai/`.

## Responsibility

The AI context owns governed AI authorization reads, operation admission,
provider-inference orchestration, derivative output lineage/lifecycle, Review
Analysis enrollment, Customer voice, and on-demand Reply Drafting.
It does not own Google Review source content, Property access, Inbox workflow,
Reply publication, Portal/Guest data, metrics, goals, or notifications.

## Boundaries

- Cross-context and presentation-facing types/events are exported only through
  `public-api.ts` at the area root.
- `build.ts` is the composition-root boundary. Other contexts do not construct AI repositories, provider adapters, jobs, or control stores.
- Server functions are authenticated delivery adapters; they call the built
  `publicApi` and are not domain authority. Every read `publicApi` serves for a
  reader takes that reader's `AuthContext` and authorizes it for the Property
  itself (`consent/ai-property-read-access.server.ts`: same Organization, the
  read's permission held, current Property access) before the
  merchant-authorization gate is read; a refusal is a tagged `AiError`
  `forbidden`. The permission is the one the read's surface is gated on:
  `dashboard.read` for `readReviewAnalysisProgress` and `inbox.read` for `readReviewAnalysis`, which Inbox calls through its
  `AiReviewInsightsPort` after it has authorized the item.
- Not reader-authorized inside the context: the review-id filters
  (`findCurrentReviewIdsByAttention`, `findCurrentReviewIdsByIssue`), which
  return identifiers only and which Inbox intersects with its own authorized
  item query; the Organization spend read; and the two commands
  (`generateReplySuggestion`, `requestReviewAnalysisNow`), whose only
  authorization is still their server function's execution-policy decision.
- Review supplies one admitted current source snapshot. Portal supplies only the
  exact public display name, profile version, digest, and boolean currentness.
- Lifecycle export and purge contributors are never on `publicApi`; composing one
  does not arm its irreversible phase.

## Feature folders

Reply generation lives in `reply/generate-suggestion.server.ts`. Language and
local-template decisions are in `reply/language.server.ts`; request joining,
stream progress and identity fences are in `reply/requests.server.ts`, with
admission/rewrite helpers and measurements beside them. The Inbox composer stays
Reputation-owned and reads the named AI public contract. The prompt still treats
guest accounts as unverified and never states a reported problem as fact.

- `analysis/`: Review Analysis. It holds:
  - `analyze-review-event.server.ts` with `review-analysis-steps.server.ts`
  - the claim-conflict rule and the operation reaper
  - the output, Property aggregate, review-event and mention-correction stores
  - issue groups and the Urgent alert
  - the Inbox readers (`ai-current-analysis-review-ids`, `ai-current-issue-review-ids`)
  - the processing profile, vocabulary context, provider choice, subject HMAC and profile rebuild
  - `outbox-consumers.server.ts`, which also registers Replay's enrollment consumer
  - its browser-safe file, `review-mention-correction.contracts.ts`
- `consent/`: merchant AI authorization (`ai-authorization.adapter.server.ts`), the reader's
  Property access, and the read gate that every AI read passes.
- `execution/`: the AI operation ledger and operation binding, execution and lane admission,
  in-process inference, and Organization spend.
- `rights/`: AI's rights executor, Organization erasure and Organization export.
- Only these stay in the layer folders:
  - `application/ai-workflow-support.ts`, `application/ports/ai-control.port.ts` and
    `infrastructure/adapters/ai-control.adapter.ts`, because operator scripts import them
  - `infrastructure/testing/handler-harness.test-fixtures.ts`, because a test counts a
    `*.test-fixtures.ts` file in a feature folder as production code, and the harness holds an
    `as unknown as Database` cast
  - `application/aspect-review-evidence.ts` and the fifteen `application/read-models/`
    files (`guest-voice-v2-build`, `-details`, `-causes`, `-concerns`, `-evidence`, `-in-short`,
    `-limits`, `-rating-trend`, `-recency`, `-sections`, `-selection`, `-tally`, `-titles`,
    `-urgent` and `issue-statistics`), because the Storybook fixture
    `guest-voice/ui/guest-voice-fixtures-check-in.ts` runs them in the browser walk, where
    `*.server.ts` files are forbidden

The browser reads Customer voice's `guest-voice/contracts.ts`, the strict
`guest-voice-interactive.contracts.ts` validator, the fixed display vocabulary in
`guest-voice-labels.contracts.ts` and the local-date helpers. Screens, stories and
UI tests live in `guest-voice/ui/`. The page and details share admission in
`get-read-context.server.ts`. Population selection, joining and period assembly
are in `guest-voice-v2-population.server.ts`, `guest-voice-v2-join.server.ts` and
`period.server.ts`. The classifier in `domain/guest-voice-coverage.ts` is pure.
The Monday planner keeps its own readiness rules and seven-day shift.
Build, details and the other steps stay in
`application/read-models/` (see above), and statistics stay in `domain/`. The facts,
calendar and Monday-summary schedule adapters, the sweep and its job are here too.
Recorded display and analysis version strings are unchanged. Server-function entry
paths stay under `server/`. Language-script and Chinese-orthography verifiers remain reachable
through reply-language verification and local-template acceptance.

## Handler tests

Analysis, reply drafting and backlog-policy integration suites share the
PostgreSQL harness in `infrastructure/testing/handler-harness.test-fixtures.ts`.
It uses the production consent, control, operation and budget adapters. Each
example rolls back its rows and global control transitions, including on failure.
Feature fixtures supply synthetic source snapshots and provider responses. Integration
test files own shared test-helper imports and historical runtime mocks, and supply
the backlog fixture with outbox delivery and logging helpers. Model, provider
transport and draft measurement tests retain their focused coverage.

## History replay

`replay/` owns enrollment, backlog draining, reopening abandoned analysis, the analyse-now
request and its job, the backlog drain job, the progress read, applying an authorization
transition, and erasing the derivatives it retires (`ai-review-analysis-erasure.server.ts`).
Its shared contract keeps the stored enrollment vocabulary; the readiness read
reduces it to analysing, needing attention and a verified-through time for the
progress card. Server implementations use `*.server.ts`.

Enrollment pins at most 100 reviews per transaction. The authorization's
start-sequence watermark selects remaining candidates; each committed page
allocates newer sequences and writes its events atomically. A restart therefore
continues with the unpinned reviews. Snapshot evidence includes both remaining
candidates and committed pages. Source changes refresh that evidence instead
of stalling. Changed snapshots invalidate assisted approval; a population over
10,000 waits for fresh operator approval before any further page. Inconsistent
replay evidence remains a durable stalled state, visible as needing attention.

Property locks precede enrollment and Review locks on every page. Settlement
and outstanding-analysis checks still govern catch-up.

The feed keeps the queue topped up without rescanning (ADR 0060, amendment
2026-12-04). An advance starts with two plain reads, the enrollment row and the
Property's queue depth (queued and claimed entries, counted to 1,000), and takes
no lock when there is nothing to do. It pins pages of
`AI_REVIEW_ANALYSIS_REPLAY_PAGE_SIZE` (100, in `replay/contracts.ts`), newest
publication time first (`review_source_contents.reviewed_at`), while the queue
depth plus what the call pinned is below `AI_REVIEW_ANALYSIS_ENROLLMENT_LOW_WATER`
(1,000), at most `AI_REVIEW_ANALYSIS_ENROLLMENT_PAGES_PER_ADVANCE` (5) pages per
call. The population snapshot is recounted only for an enrollment awaiting
assisted approval, for a page that finds more than the stored count or nothing,
and at the final settle step. A review a manager asks for that the enrollment
would still pin is pinned at once, whatever the queue depth, by the same step
with a page of one (`pinRequestedReview`), and queued with `interactive`
priority in that transaction. The request first makes the feed's own checks
(shared with `advance`: `isFeedableEnrollment` says the enrollment is queued or
running; `resolveEnrollmentFeedGate` says its authorization still matches its
fence and the AI execution controls accept work); when one refuses it writes nothing, does not retire the
enrollment, and answers `not_pending`, and the feed pins the review once the
checks pass. A review already waiting in the backlog is handed to the worker only
while the execution controls accept work, otherwise it answers `not_pending`. Between a feed page pinning a review and the
relay delivering its event, a request for that review answers `not_pending`;
that is accepted. Caught-up verification runs only when nothing is
left to pin and the Property's queue is empty; its slow reads run outside the
fence first and are confirmed once under it. An enrollment can wait in `running`
while the Property's queue is at 1,000 or its replayed analyses are still
queued; that is pacing, not a stall. The pure step planner is
`domain/review-analysis-enrollment-step.ts`; the phased reconcile is
`replay/enrollment-reconcile.server.ts`; row helpers are in
`replay/enrollment-row.server.ts`; candidate reads are in
`replay/enrollment-candidates.server.ts`. The snapshot and each page check
content by review ID within its tenant, even while PostgreSQL statistics
still describe the Property before a large import. Worker drain budgets,
the approval command and orphan-sequence release retain their existing roles.

## Model

The active per-Property capabilities are Review Analysis and Reply Drafting.
Customer voice reads completed Review Analysis. Property Trends has no scheduler,
worker job, provider preparation or delivery endpoint. Its empty tables remain declared pending schema contraction, with no runtime
readers, writers or lifecycle entries. Recorded consent vocabulary and
operation-profile attestations remain as stored provenance; they confer no execution authority.

Both active capabilities require AccountAdmin authorization, live access, notice
coverage, provider policy, platform gates and runtime admission controls.

Operators stop or drain all AI calls with `pnpm ops ai-control kill global` or
`drain global`. Persisted provider and capability heads remain in admission and
in-flight generation fences. The command retains scoped inspection and restoration
for recovery; capability restoration still requires a release revision. Deploy
activation uses the existing control adapter and never lifts an operator stop.

Merchant authorization follows the acknowledged notice, independently of the
runtime/deployment recorded as historical evidence (ADR 0074). The shared pure
`isExecutionCompatibleWithConsent` requires an in-force version/digest and an
explicit catalogue entry for the capability and served execution triple. Unknown
pairs fail closed. Operations and execution controls use the served selection;
the gateway still requires the exact served operation/runtime/deployment.
New provider work and settlement use this compatibility rule while retaining
lineage, state, membership, source, epoch and control-generation fences. Reads
and delivery of already-produced outputs, and draft adoption/publication retain their previous rules, including stored analysis under an
unchanged grant whose notice has lapsed.

The served notice is `merchant-ai-notice-2026-11-06.v2`. Earlier notices remain
in force per capability where data use is unchanged; the notice catalogue is
the authority. An out-of-force notice answers `consent_renewal_required` for
drafting, after tenant/access checks and before claiming work. Standing renewal
(ADR 0075) advances only capabilities whose membership/source scope or notice
data use materially changed. A technical runtime refresh writes no consent
evidence or epoch. Retiring Trends advances neither active capability epoch.

Operations, settlements, derivative generations, enrollment heads, schedules,
and output lineage pin authorization, source, policy, model, and lifecycle fences.

## Source text

The text a model reads is made in two versioned stages. Review canonicalizes the
raw provider text and masks the reviewer's name (`ai-review-source-contract.ts`,
`ai-source-v1`); the gateway redacts that text at request time with the deployed
code (`gbp-review-global-v1` over `structured-marker-detectors-v1`, the second
with `ai-address-markers.ts`). Every operation binding records the canonicalizer
(`AI_SOURCE_CANONICALIZER_DIGEST_V1`), and the operation profile attests the
detectors and the redactor by digest, so a change to a rule moves a digest. Both
digests are recomputed from the code; no stored analysis, aggregate or Trend is
compared with them, so a bump hides nothing that was already produced. The one
exception is an operation still pending when the new build starts: its request
fingerprint includes the binding, so its next claim answers `conflict`, the
review is settled not analysable, and the reaper abandons the operation at its
expiry, after which the reopen pass queues the review again.

A change to these text rules is not an "analysis contract change" in the sense
of ADR 0031 (which bumps the capability epoch and re-analyses eligible history):
it changes what the next request sends, not the contract an analysis is stored
under, so it leaves the capability epoch alone and reaches only the reviews that
are analysed after it. If product wants the history analysed again under new
rules, the epoch bump is the lever (it moves with a Merchant AI authorization
transition, not a deploy); the options and their cost are listed in the pull
request that carried the change.

Changing what the canonicalizer produces is not a patch. The Review's source content row stores a
digest and a byte length of the canonical text (`ai_source_digest`,
`ai_source_byte_length`), `readForAi` recomputes them from the raw row, and the
output store refuses a result whose operation digest differs from the Review's.
So a rule change needs a new text revision (`AI_SOURCE_TEXT_REVISION`) with:

1. the previous revision kept reproducible for one content lifetime (30 days,
   ADR 0031), only to recognise a digest stored under it;
2. `readForAi` serving a row under the revision its stored digest names
   (`matchStoredAiReviewSourceProvenance`), so no row turns `policy_unavailable`
   and the digests the AI context compares stay equal;
3. the Review sync treating a stored digest of the previous revision as
   unchanged (`aiSourceUnchanged`), so the row is rewritten quietly on its next
   observation instead of raising `review.updated`, a new analysis sequence and
   a manager notice for a review nobody changed;
4. a new `AI_SOURCE_CANONICALIZER_DIGEST_V1`, derived from the rules named in
   `ai-source-profile.test.ts`.

Revision 2 (2026-10-14) turns a line break or tab between two words into a space
(revision 1 deleted it and fused the words) and replaces Unicode noncharacters
with U+FFFD. A row that holds a noncharacter fails
`encodeCanonicalAiReviewSource`, which revision 1 let through to the gateway
schema, where it was refused later. The revision-1 fallback was removed once
every row stored under it had expired. A quiet rewrite that lands while a review's
analysis is executing makes the store refuse the result (`generation_changed`,
receipt `obsolete`) and opens no sequence; the reaper fails the abandoned
operation as `operation_ambiguous`, a code the reopen pass queues a review again
on. Two inputs the canonicalizer refuses (`AiReviewSourceRefusal`): a text of
16 KB or more after NFKC and a lone surrogate. They no longer fail the
Property's snapshot page: the Review writer stores the review (it is Google's
content and the Inbox and the reply workflow use it) with `ai_source_byte_length`
one byte over the limit (`REFUSED_AI_SOURCE_BYTE_LENGTH`) and a digest of the raw
fields, so every AI reader denies it as `source_too_large` and analysis settles
it as not analysable, exactly as for any oversize source. The review stays out
of the aggregates and the Trend. Nothing logs, counts or alerts on it: the
marker is the only trace, and `SELECT count(*) FROM review_source_contents WHERE
ai_source_byte_length = 16385` sizes the
decision. A reply suggestion for such a review answers `source_changed`
(`reply/generate-suggestion.server.ts` maps every status but `available` to it), which
the author sees as a retryable failure, so the Inbox shows a suggestion button
that cannot succeed for it. Whether the AI should ever read such a review is a
product question: leave it skipped (today), or truncate it at a scalar boundary
(the model reads part of what a guest wrote, a new text revision), or for a lone
surrogate read it as U+FFFD (a new text revision). Either change must follow the
bump list above, and its item 3 then also has to recognise the refused marker
(the over-the-limit length and the digest of the raw fields) as unchanged for
the same observation, or every stored refused review would raise `review.updated`
and a manager notice on its next sync.

Redactor and detector changes need none of this: they act on the next request and
change no stored value. A review the redactor blocked stays settled as not
analysable (`redaction_blocked` is not a reopen code, `review-analysis-reopen.ts`)
until something gives it a new analysis sequence.

The address detector (`ai-address-markers.ts` for the number-first, street-first
and Bulgarian layouts, `ai-address-number-last.ts`, `ai-foreign-address-markers.ts`,
the decision in `ai-address-name-rules.ts`, the word lists in `ai-address-words.ts`)
finds the shapes with patterns and decides in code whether the words are a
street's name or a clause of a review. It reads the number first (`25 Main
Street`, `7 oak lane`, `12 de la Rosa Street`, `12, Oak Road`, `12 St.James
Street`, `Twelve Oak Road`), the street-type word first (`100 Boulevard
Saint-Germain`, `8 place de la concorde`), the number last (`Main Street 25`,
`Baker Street 221B`, `Oak Road (no. 12)`, `Oak Road 12/3`, `oak road 12`, `Pl. de
Catalunya 5`), Bulgarian street words (`ул.`, `бул.`, `ж.к.`), street types
beyond thirteen when the name is written in capitals (`Close`, `Crescent`,
`Gardens`, `Square`, `Terrace`, `Walk`, `Row`... and `50 Broadway`), streets of
other languages (`12 rue de la Paix`, `Calle Mayor 5`, `Via Roma 10`,
`Hauptstraße 12`, `Kungsgatan 12`, `Atatürk Caddesi No: 5`), and whatever follows
`Address:` and its translations when it holds a digit (`Address: Karlova 12`).
Each takes the city and postcode that follow on the same line. A real address
followed by another street-type word (`12 Oak Road. It was a great place`) is
read again with the window cut before each street-type word, longest first, so
the shorter reading that is the address is found.

Capital letters are the evidence: a capitalised name is a street unless it holds
a word no street carries (`was`, `to`), follows an article with a count or praise
in the name (`a 5 Star Place`; `Flat A 12 Oak Road` and `the 5 Park Lane` are
addresses), or is a title-case clause (`5 Nights Near Main Street`). A unit or a
span of time in a capitalised name is a street's own before a street, road or
avenue (`12 Miles Avenue`, `40 Weeks Street`, `9 Pounds Lane`) and, before a
drive, a way or a place, unless a word that makes the number a measure leads
(`Only 2 Minutes Drive`, `It is 5 Minutes Drive`, `within 10 Min Walk`, an article,
a rating label) or the number starts a sentence (`Taxi to 7 Days Way` is an
address). `on`, `in` and `upon` between two words are a place's (`Henley on
Thames Road`).
A name in lower case must hold none of the everyday words (`down`, `this`, `star`,
`great`), and before `place`, `drive` and `way` no count or praise, unless a word
introduces the address: after `at` or within three words of `address`, a name of
up to three words is a street (`We stayed at 12 love place`, `12 all saints
road`), and a capitalised short name too (`12 About Road`). Function words and
plural spans of time in a lower-case name still rule it out. The layouts added
for recall ask more of prose: a count word, `am`, `pm`, `stops` or `out of` after
a number, a name that is only praise or a generic noun, a spelled-out number
before a unit, praise or glue word, a street-first number not followed by the end
of a clause, and a Bulgarian name that is not in capitals are prose.
`ai-redaction-ordinary-prose.test.ts` and `ai-redaction-recall.test.ts` pin both
sides. What still reaches the provider, pinned in `ai-redaction-addresses.test.ts`: a lower-case name
holding an everyday word with nothing that introduces the address (`7 wonderful
place`, `1400 mile end drive` after `near`), which is `a 5 star place` and `a 10
mile drive` in prose; a lower-case name that is a function word, a particle alone
or a plural span of time (`12 not road`, `12 of street`, `12 weeks place`: no street
is named so); a foreign street with no type word and no label (`Karlova 12`);
street words of languages not listed. The Property market is Bulgarian, so Latin
and Cyrillic street words are read; the other languages are an owner decision.

Coordinates (`ai-coordinate-markers.ts`) are read as a pair of decimal degrees
with a comma, a semicolon, a blank, a slash, a bar, an `x`, a hyphen, `&lon=`,
`and long` or labels in brackets between them; with degree signs and hemisphere
letters; in ISO 6709, in degrees with minutes (and seconds), in NMEA; three
decimals after a dot, four after a comma, or fewer after `GPS`, `Pin:`, a label
or a hemisphere letter. `Prices were 12.50, 14.75` and `Kurs 1,0850 1,0920` are not
pairs. IP addresses (`ai-network-markers.ts`) are read with a port, in brackets,
zero-padded, in the four-byte hexadecimal form, after a label and before full
stops or colons. A bare domain is told from a number by its last label (two
letters or more, starting with a letter).

A line break is a blank in the canonical text, so a token it split reaches the
redactor in two pieces (`ai-broken-token-markers.ts`): a domain (`hotelsun
rise.com`, `hotelsunrise .com`, `hotelsunrise. com`, `hotelsunrise.c om`), an
email split beside a dot, an underscore or a hyphen or inside its domain, an IP
address, a coordinate, a short handle, a passport number, a street whose type or
name a break split. The blank before a dot reads a name as a domain's only when
the name is lower case and long, holds a digit or a hyphen, or is in camel case
(`Booking .com said` is prose). What a break through the middle of a word still
leaves, pinned in `ai-redaction-recall-tokens.test.ts`: the first half of an email's
local part (`joh` and `n.smith@gmail.com`; `wrote owner@example.com` cannot be
told from it), a split passport label (`pa ssport`), an IPv6 address split
inside a group, the tail of a URL path. The detectors read a word glued to a full
stop (`hotel.Staff`, `Dr.Smith`) as a domain, because nothing separates it from
`example.Com`. Taking any of the rest is a change to the detectors' digest and a
decision, not a patch.

## Review analysis switch-on (2026-10-30)

Review analysis v3 is the analysis the product runs. The catalogue selects the operation
profile `review-analysis-v3` (`ai-operation-profiles.ts`) on OpenAI `gpt-6-luna` at low
reasoning, pinned by its plain id because the account lists no dated snapshot
(`ai-openai-request-contract.ts`; the quality check of 2026-10-30 is the evidence, ADR 0031).
The price list is `ai-openai-provider-profile.ts` ($0.10 input, $0.01 cached input, $0.50
output per million tokens, from third-party lists of 2026-10-30; OpenAI's pricing page is the
authority). The deployment profile is `private-beta-global-v2` (`ai-provider-deployment-profile.ts`:
the envelope names OpenAI and Anthropic; the provider every capability runs on is OpenAI), the
runtime profile `review-analysis-runtime-v2`, and the served notice
`merchant-ai-notice-2026-10-30.v1`, the only one in force. The v2 profile stays in the
catalogue as retired so that pending and historical v2 operations can still be read and
settled; no new work is claimed on it. Reply drafting uses its independently served runtime and deployment profile.

The provider choice is `OPERATOR_PROVIDER_SELECTION` (`ai-provider-control/operator-provider-selection.ts`),
a constant and not an environment value, and it names OpenAI alone. `createOperatorProviderChoice`
(`analysis/ai-provider-choice.adapter.server.ts`) is the port the build wires; the egress runtime registers
no Anthropic adapter. Moving to Anthropic needs a registered adapter, a key, a provider
control head (migration 0083 seeded `provider:private-beta-global-v2` only), a change of the
constant and the owner's date from the Privacy Notice (docs/obligations.md section 2). It needs no
new deployment profile and no new consent.

Consent: a consent recorded under any earlier notice is refused before work is claimed, and
re-consent moves the notice; its declared material changes advance the affected capability epochs
(`apply_merchant_ai_transition_v1`). The review analysis epoch bump makes the enrollment
replay analyse the history again, and `eraseRetiredDerivatives` deletes the retired epoch's
derivatives. Turning AI off, revoking or erasing also deletes the per-Property issue groups and
the daily star counts, and clears the stored Google category and its read time in the
same transaction (`eraseReviewAnalysisV3Remainder`;
`replay/enrollment-store-turn-off.integration.test.ts`). Operating it, killing it and the limits of a
rollback are `docs/operations/runbooks.md` section 32.

What reads analysis data, after the switch-on: Customer voice reads one thing, the v3 read, and
says "AI analysis is off" or "being prepared" where there is no page (a consent recorded under a
notice no longer in force reads as off, because nothing is being prepared
for it until an AccountAdmin confirms the served one); a live quote is shown
only when the review's current source revision equals the analysed revision; the Overview row
reads the same v3 read; a manager-typed cause passes the same name and four-word guards as an
AI cause (`managerCauseRefusal`); the Inbox reads mentions, and an old `?aspect=` link finds
nothing without an error because a v3 analysis has no aspects; the Priority suggestion is the
v3 attention; reply drafting reads no analysis topics; Settings offer the Customer voice summary
and the Urgent reviews wording. The pages and server functions that read the v2 aspect aggregates
(`property-insights.ts`, `property-aggregates.ts`) are no longer called by
any route; they are kept for the cleanup that removes the aspect read model.

## Review analysis v3 contracts

The shape of a v3 analysis lives in `src/shared` (`review-analysis-v3.test.ts` fails if a
profile or the catalogue does not select it as above). It replaces the
eighteen aspects, the -100 to 100 intensities and the issue label with twelve universal
topics (`review-topic-taxonomy.ts`) and one mention per topic, thing and polarity: a strength
(`mild | clear | strong`), an optional cause (`thing` and `issue`, lowercase, at most
three words each), the one-based sentence numbers that state it (`review-sentences.ts`,
the rule the live display will run on the original text) and a names flag. No quote,
name or sentence text is stored.

Every provider's answer passes one normalizer before it is stored
(`analysis/normalizer.ts`, `review-analysis-normalization-v1`). Only an answer
that is not an object, has no `mentions` array or has no valid sentiment fails an answer
already paid for; any other fault is repaired, or the mention is dropped and counted, and
the result carries closed, content-free flags. A cause that holds a person, brand or
place word (a capitalised word of the review, wherever it stands, the first word of a
sentence and a heading included, that is neither a common word, nor one of the request's
vocabulary hints, nor also written in lowercase in the review), that repeats four or more
contiguous words of the review, or whose shape is not one to three lowercase words of letters and
hyphens (a digit, a comma, an apostrophe, a fourth word, a thing with no issue) is refused and its
mention stays as a topic-level mention (`cause_refused_name`, `cause_refused_quotation`,
`cause_refused_shape`; migration 0082 added the last to the check on a settled operation's flags).
Mentions that repeat a topic, thing and polarity merge; the merged mention keeps the lowest 16
sentence numbers and reports `sentence_refs_capped`, so a merge can never fail a paid answer.
The guard reads capitals, so a name the guest writes entirely in lowercase passes it; the
request's prompt, which forbids names, brands and places in a cause, is the other line. Attention v2
(`deriveReviewAttentionV2`) is derived from the stored answer and the star rating; Urgent
exists only when the provider reports one of its four reasons. `aspect-taxonomy-v1` and
every v2 schema stay as they are for history.

Storage for it (migration 0078, `ai-review-analysis-v3.schema.ts`) is written by the analysis flow
below, which the runtime catalogue has selected since the switch-on (2026-10-30):
`ai_review_analysis_mentions` and `ai_review_analysis_mention_sentences` for the analysis,
`ai_property_aggregate_contribution_mentions` for the same mentions under the contribution
that retracts with them,
`ai_review_analyses.urgent_reason`, and lineage
columns on `ai_operations` (provider, model, request profile, vocabulary hint set,
normalizer, and once settled the closed flags it raised). `ai_review_analyses_result_valid`
tells the two shapes apart by `analysis_profile_version`: a v3 row has no primary category
and no issue label, and carries an Urgent reason exactly when its attention is urgent. A
CHECK passes on an unknown, so each v3 arm states IS NOT NULL beside a comparison. The
execution-control scopes also admit `provider` (`provider:openai`, `provider:anthropic`), but
nothing reads or seeds them yet (see "Left for the slices that need it" below).
Every v3 derivative expires 24 months after it was generated: the sweep deletes the analysis
on `expires_at` (`ai_review_analyses.v3_expired`, v3 rows only) and the three mention tables
go with it by cascade. Nothing in them is a quote, a
sentence, a name or a provider response.

Vocabulary hints steer the `thing` of a v3 mention (`review-vocabulary-hints.ts`,
`review-vocabulary-hints-v1`). A set is chosen from the Property's Google primary
category (`PropertyVocabularyContextPort`, read from `properties`) by an exact alias
after NFKC, whitespace, trim and case-folding, with no substring guessing, and falls back
to `generic-service`. `resolveReviewPropertyContext` returns the `propertyContext` the
request will carry (the category as stored, the set id and version, the hints) and the
`VocabularyHintIdentity` (id, version, digest) to record. The identity belongs in the
request fingerprint and goes to `AiOperationStorePort.claim`, which stores it on
`ai_operations.vocabulary_hint_set_*` and answers `conflict` when a claim under the same
key names other hints. Hints are request context, not analysis semantics: they are in no
operation-profile or runtime digest (`review-vocabulary-hints.test.ts` changes a hint and
shows the logical-artifacts digest does not move), so adding a kind of business or editing
a hint reaches the next request and re-analyses nothing. The catalogue is pinned by a
manifest so an edit is a reviewed change; a hint change that needs a new topic, cause shape
or normalizer rule is not a hint change.

### Evidence request path

A v3 request carries the review as numbered sentences (`review-analysis-v3-request.ts`,
`ai-provider-control/review-evidence-request.ts`). Review cuts the RAW text with
`review-sentences-v1` and canonicalizes each sentence (`readForAi` with `sentences: true`),
so sentence `n` is the sentence the live display underlines for a stored pointer `n`; the
request's `source.text` stays the whole canonical text, so the operation's source digest is
the one v2 computes and the gateway checks that the sentences are that text, cut and
numbered from one (`reviewSentencesMatchText`). Only a binding that names
`review-analysis-v3` may carry sentences and a `propertyContext`. Since the switch-on
the live catalogue serves that binding for review analysis, so the transport accepts it
and refuses the v2 form as cross-wired (the retired form); a v2 request that carries
either is refused too. The property context must be what
`resolveReviewPropertyContext` yields for its category.

The preparer sends `{ rating, languageCode, propertyContext, sentences: [{ number, text }] }`
and no `reviewText`. The sentences are redacted from one scan of the review joined by single
spaces (`redactAiReviewSentences`), so a marker a line break cut in two is read as one and
written into each sentence it touches, the limits (64 intervals, three fifths) are the
review's as they are for the whole text, and no sentence loses its number. That redaction is
then compared with `redactAiReviewText` of the whole canonical text, the fence that has
always run (`reviewRedactionsAgree`): when they differ the review is `redaction_blocked`, so a
sentence-wise redaction is never weaker than v2's. The contract's "redact each sentence
independently" would leak a phone number or an email broken across lines; this does not.

`acceptProviderResult` is the one point where a v3 answer becomes the stored contract
(`normalizeReviewAnalysisV3` over the sentences the provider read). It answers
`{ contract: 'review-analysis-v3', answer, normalization: { version, digest, flags,
droppedMentionCount } }`, which the response schema accepts beside a v2 answer. Only a
top level that is not usable is a billed `output_invalid`. `AiGatewayRoutePreparer` takes its
profiles as a dependency (the live catalogue by default), which is how a path is
exercised without a live entry. The in-process adapter gives a v3 request a bound of
98,304 bytes (v2 keeps 65,536): 512 sentences of 30 characters, all needing a JSON escape,
are the largest request the Review limits allow and fit under it.

### Provider seam

Providers sit behind one interface (`ai-provider-control/provider-contracts.ts`): an adapter
shapes the exact request (`prepare`, no credential), makes the one call (`invoke`) and says
what it charges (`pricing`) and what request profile it pins (`requestProfile`: model, kind,
attestation digest). OpenAI is the first adapter (`openai-provider-adapter.ts`); its `prepare`
is the request building the route preparer used to do inline and its `invoke` is the
connector, both unchanged. `openai-v2-parity.test.ts` pins, as literals taken before the seam
existed, every v2 profile digest, the deployment profile and, for each route, the descriptor,
the digest of the descriptor admission reads and the SHA-256 of the exact body sent to
OpenAI.

Switching providers is an operator's act and nothing else (decision 7,
`provider-selection.ts`). The operator names a provider per capability
(`createAiEgressRuntime({ providerSelection })`; the switch-on kept it a constant,
`OPERATOR_PROVIDER_SELECTION`, with no environment variable). A profile attested for one provider is served by it and ignores the
choice, so naming Anthropic moves no v2 operation. A profile attested for several is served by
the provider named and by nothing else: when its adapter is missing or not ready the answer is
a closed refusal (`policy_unavailable`, or `provider_unavailable` for a provider that is down),
never the other provider, and a refusal, overload, quota stop, truncation or ambiguous dispatch
from the chosen provider is the answer to the caller whichever provider it was. The provider
the preparer selects is the only one the gateway hands the invocation to
(`PreparedGatewayRouteExecution.providerId`; no adapter for it is refused before admission
reserves anything). A v3 request names the provider it was claimed under
(`provider: { id, model, requestProfileVersion, requestProfileDigest }`) and the preparer
ends it with `provider_profile_changed` when the provider in force differs or was
re-attested: an operation does not follow a switch, a new one is claimed, and the claim
records the provider (`AiOperationStorePort.claim` `providerLineage` and `normalization`,
columns of migration 0078; the same key under another lineage answers `conflict`). Moving the
history to the other provider is a new review-analysis epoch, so one evidence window never
mixes two models' judgements.

An operation profile used to hash its prompt and schema beside OpenAI's request shape and
the token count of OpenAI's wrapper. It is now two things, defined once in
`ai-operation-profile.ts`. Every profile and attested-artifact digest (profiles, deployment,
routing policy, runtime capabilities, normalizer, reply lint, examples, leakage, markers,
redactor, template catalogue, request shape) follows one rule, `digestOf` in
`src/shared/ai-operation/ai-digest.ts`: SHA-256 over a domain and the RFC 8785 form of a value. Stored
operations and provenance carry these digests, so `ai-digest.test.ts` pins their values. The logical profile is the operation in no provider's terms: prompt, answer
schema, the artifacts it reads (taxonomy, sentence rules, normalizer, attention formula, source
rules) and limits, with a `logicalDigest` that moves for those and for nothing a provider does.
A provider's attestation (`ai-provider-attestations.ts`; OpenAI's, `ai-openai-provider-attestation.ts`,
restates the deployment contract it already had) covers model, SDK, request shape, endpoint,
name resolution, headers, usage and status mapping, price list, rate limit and posture, with its
own digest. A pairing (`AiOperationProviderPairing`) is one provider's carrying of one logical
profile: the wire schema it derives and the static tokens a reservation prices. The catalogue
entry a provider serves a profile as is built from the logical profile and that pairing
(`operationProfileForCatalogue`), every digest intact (`ai-operation-profile.test.ts`). The catalogue includes
`src/shared/analysis/profile.ts` (review analysis v3, with its Anthropic pairing),
`src/shared/reply/profile.ts` (reply drafting v2), the release canary in
`ai-operation-profiles.ts` and the inactive classifier and writer in
`src/shared/reply/reply-scenario-profile.ts`. Operations
recorded under the retired `review-analysis-v2` and `reply-suggestion-v1` profiles are read by
their recorded version strings (the binding parser in `domain/rules.ts`, the provenance
parser in `ai-reply-provenance.ts`, the consent-compatibility catalogue); no profile object
describes them and nothing claims or prices work under them. `defineProviderDeploymentEnvelope`
names every provider of a deployment by attestation digest (`private-beta-global-v2` is built
from both since the switch-on); choosing one of them is not an
input to it.

Cost follows the provider. A reservation is `maximumCostMicrosWith(adapter pricing, profile,
payload bytes)` from the tokens the provider's pairing reserves; a settlement is
`settledCostMicrosWith` over the price list of the provider recorded on the operation
(`AI_PROVIDER_PRICE_CATALOGUES`; none recorded means OpenAI). The gateway checks the settlement
the authority returns against the same list, a provider with no list or no pairing is refused, and nothing
falls back to OpenAI's.

### Anthropic adapter (dark)

`ai-provider-control/anthropic/` is the second adapter behind the seam. Nothing selects it: no
environment variable, no runtime registration, no catalogue entry, no key. It never calls the
real API, in code or in a test: `messages-stub.test-fixtures.ts` and the `/v1/messages` route of
the e2e provider stub (`e2e/fixtures/ai-provider-stub.ts`) are Messages-shaped fakes.

- The request (`request-profile.ts`, `request-builder.ts`) is one Messages call: model
  `claude-haiku-5-5` (an alias, the provider publishes no dated id for the 5.x line, so the
  evaluation harness and activation re-pin it), `anthropic-version 2026-10-21`, the versioned
  developer prompt as `system`, the redacted data block as the only user message, the
  per-Property `rk1_` safety identifier as `metadata.user_id`, and `output_config.format` (JSON
  schema) with `effort`. Reasoning effort maps none to thinking disabled at low effort, and low,
  medium, high to adaptive thinking at the same effort. No temperature, top_p, stop sequences,
  tools, streaming, `cache_control` or beta header.
- Structured outputs on this provider reject some JSON Schema keywords and enforce none of the
  bounds, and enum casing is not guaranteed. `schema-transform.ts` keeps the supported keywords,
  folds `maxItems`, `minimum`, `maxLength`, `pattern` and the rest into the description, and
  refuses a schema over 24 optional or 16 union parameters. The connector therefore returns the
  parsed JSON object as the provider wrote it, billed, and `acceptProviderResult` (the v3
  normalizer) stays the single acceptance point (contract 1.3).
- The transport is the OpenAI connector's boundary made provider-neutral
  (`connector-boundary.ts`, used by both connectors; the OpenAI path is behaviour-identical and
  `openai-v2-parity.test.ts` pins its bytes): the single-use admission gate, an exact header
  allowlist for the SDK's own request, byte equality with the attested RFC 8785 bytes, pinned
  name resolution to `api.anthropic.com`, HTTP/1.1 with one request per dispatcher, no redirects,
  bounded reads, no SDK retries. The SDK sends `Authorization: Bearer`; the boundary sends five
  fixed headers outbound with `x-api-key`. `@anthropic-ai/sdk` is an exact pin (1.3.0, held from
  grouped dependabot bumps) imported and constructed only in `anthropic/connector.ts`
  (`provider-client-singleton.test.ts`), and `ANTHROPIC_API_KEY` is named nowhere in production
  code.
- A 200 is read by `response-interpreter.ts` and `usage.ts`. A refusal is a billed
  `provider_refused`; `max_tokens` and `model_context_window_exceeded` are `output_truncated`;
  any other stop reason, or content other than exactly one text block (thinking blocks aside),
  is a billed `output_invalid`. Input tokens are input plus cache reads plus cache writes,
  thinking tokens come from `output_tokens_details`, and the usage is read independently of
  every other field, so a billed answer keeps it whatever else is new in the body.
- The error taxonomy (`dispositions.ts`): 529 and 500, 502, 503, 504 are a retryable
  `provider_unavailable` with zero usage; 429 is `rate_limited` with the delay it names. A spend
  limit or an empty credit balance is `quota_exhausted`, never retried and not a circuit
  failure: status 402, a 400 `invalid_request_error` whose message opens with the documented
  usage-limit or credit-balance sentence, and a 429 carrying
  `details.error_code: enforced_spend_limit_reached`. Every other status follows OpenAI's table.
- `attestation.ts` seals the Anthropic provider attestation and `anthropicPairingOf` carries a
  logical profile (`REVIEW_ANALYSIS_V3_ANTHROPIC_PAIRING`). The posture claims (30-day API
  retention, flagged content for up to two years, no zero-data-retention unless agreed, no
  training on customer content under commercial terms) and the 1,024 tokens a reservation adds
  for the provider's own structured-output prompt are provisional: 3.10 confirms the claims with
  counsel and WP0 replaces the allowance with a measurement. The Haiku 5.5 price list ($0.10 input,
  $0.01 cached input, $0.50 output per million tokens) is registered in
  `AI_PROVIDER_PRICE_CATALOGUES` as a non-enumerable property: a settlement recorded against
  Anthropic is priced by it, while the live catalogue's enumerable surface is unchanged.

Left for the slices that need it, not done here: the
`AI_OPERATION_PROFILES` entry, the runtime catalogue row, the notice, the `private-beta-global-v2`
envelope, an Anthropic key, the adapter's registration in the egress runtime and a real-provider
synthetic canary (3.10); `openai-usage.ts` resolving the input ceiling of a profile that is not in
the live catalogue.

One item of that list must be done before the first Anthropic call, because until then an
operator cannot kill, drain or cap one provider alone, only the whole envelope or the capability:
the `provider` execution-control head. Migration 0078 admits the scopes `provider:openai` and
`provider:anthropic`, but the control port knows the global, deployment-profile and capability
heads only: `resolveAiExecutionStopFence` and the budget admission check read the
deployment-profile head (`provider:<deployment profile version>`), the fence holds exactly three
heads, and no head is seeded for a concrete provider. It needs the binding schema in
`ai-internal-transport-contract.ts`, the stop
fence, the claim and the admission check wired to it, a seeded head per provider (migration 0084
or later, since 0078 to 0083 are taken) and a test that kills provider A while B stays eligible.
Nothing can run on Anthropic until it is selected, so nothing is exposed today.

### Analysing, storing and aggregating v3

`analysis/analyze-review-event.server.ts` is one skeleton (authorize, read the source, claim, call the provider,
store, settle). The steps either side of the provider call are plain functions in
`analysis/review-analysis-steps.server.ts` (`prepareReviewAnalysis`, `acceptReviewAnalysis`), and the
profile facts the binding and the request deadline read are its `REVIEW_ANALYSIS_OPERATION_PROFILE`;
the use case takes the vocabulary and provider-choice ports as dependencies. The
runtime catalogue holds `review-analysis-v3` alone for `review_analysis` and its parser refuses
anything else. The v2 analysis code is gone; rows and operations it left behind stay readable
through the profile catalogue and the stored-provenance readers.

What those steps (`analysis/review-analysis-steps.server.ts`) do:

- Before the claim it reads the Property's Google primary category through
  `PropertyVocabularyContextPort`, resolves the vocabulary hints, and asks `AiProviderChoicePort`
  which provider the operator has chosen. A category the hint resolver refuses, a review whose
  sentences the source cannot give, or no provider are refusals the review waits out within its
  horizon (`property_context_invalid`, `sentences_unavailable`, `provider_unavailable`,
  `provider_selection_required`), never a verdict on the review. Since the switch-on the port is
  wired: `build.ts` hands the use case `createOperatorProviderChoice()`, which answers
  `OPERATOR_PROVIDER_SELECTION` (OpenAI alone).
- The claim records the lineage the database requires of a v3 operation: the hint set, the
  provider, model and request profile, and the normalizer. The request carries the numbered
  sentences, the hints (never the Property's name) and the provider it was claimed under, so the
  gateway can end it with `provider_profile_changed` after a switch.
- The answer is the gateway's normalized one, checked by `reviewAnalysisV3GatewayResultSchema`
  and never the provider's own. Attention is derived with the attention formula
  (`deriveReviewAttentionV2`) from the stored answer and the star rating, then the analysis is
  stored through `AiOutputStorePort.storeAnalysisV3`. An answer that fails the schema is a
  charged `output_invalid`.

`storeAnalysisV3` writes, in one transaction and under guards (the
source epoch and revision, the authorization lineage, the review analysis epoch, the operation's
attempt), one `ai_review_analyses` row (`ready`, no primary category, its Urgent reason when its
attention is urgent), the mention rows and the sentence numbers each cites
(`analysis/ai-review-analysis-mentions.server.ts`), and completes the operation with the closed normalization
flags and the count of mentions dropped. `analysis_profile_version` and the shape of the row
must agree (`analysisProfilePairValid`): a v2 profile with mentions or a v3 profile with a
primary category is refused before it reaches the database check. The same transaction files the
Property's aggregate contribution: a v3 contribution is a `ready` contribution with no primary
category, described by a copy of the mentions
(`ai_property_aggregate_contribution_mentions`) that retracts with it. The daily v2 cube is not
touched by a v3 analysis (statistics read the latest effective contributions and their mentions
directly), and the legacy window excludes v3 contributions, so a Property that moved between
contracts never mixes the two in one number.

Immediately after that copy, under the aggregate transaction's first-statement Property advisory
lock, every mention is assigned to a stable Property issue group (migration 0079). Assignment
uses a stored member, then an existing canonical group, then creates a group; the statements are
set-based for the analysis. Its deadline only moves forward to the latest analysis expiry ever
assigned to it.

A current-analysis read answers `{ status: 'ready_v3', topics, urgent reason, ... }` for a v3
row: topics, polarity, strength, the optional cause and the names flag, never a quote or a
sentence. The Inbox reads it: `src/composition/get-inbox-review-analysis.server.ts` turns it into the Inbox's own
`ready_v3` (the numbers of the cited sentences, the Property issue each mention belongs to now, a
manager's correction beside it), which the pane draws as cause chips and underlines in the guest's
own words (`src/contexts/reputation/CONTEXT.md`).

The unused daily star-count projection remains declared only for schema contraction.
The Customer voice page uses the server's supported comparison and likely issue
changes. The topic list orders the existing complaint and praise counts without
deriving a new trend or assessment. Local photos in `public/customer-voice/`
load on demand. `guest-voice/ui/guest-voice-topic-photo.ts` picks only a fixed
asset, using a topic, the browser's business family and the approved issue title.
The Google category and private review text are never sent for photo selection.

Customer voice counts from the live review population (`readTrendPopulation`). Legacy
aspect children and their daily projections have no runtime readers or writers;
ready v2 output is not delivered or aggregated without its retired evidence.
The child-free v1 scalar read remains available. Also left: including v3 derivatives in an organization export. The statistics that read
the mentions (the Customer voice read model) and the wiring of `AiProviderChoicePort`, the runtime
catalogue row and the served-contract constants (`isCurrentAuthorizedEffect`, the deployment
profile string) serve the current analysis contract. Property issue assignment and its
Customer voice and Inbox readers are live; there are no rename, hide or merge commands.

### Property issue groups

`ai_property_issue_groups` is one stable random UUID for a normalized `thing` under one Property
and topic. `ai_property_issue_members` remembers observed normalized spellings. Resolution is
deterministic and Property-local: stored member, canonical key, then insert. A topic-level mention
uses `__topic__`. The governed `property-issue-normalization-v1` catalogue (rules v2) singularizes
the last word of a phrase (the explicit forms it lists first, then one rule: `ies` after a
consonant to `y`, `es` dropped after `ss`, `ch`, `sh` and `x`, any other final `s` dropped; a word
of three letters or fewer, a word ending `ss`, `us` or `is`, and the words it keeps as written,
such as `stairs` and `news`, stay) and applies exact topic-scoped synonyms (`server` to `waiter`,
`outboard motor` to `engine`, `front desk clerk` to `front desk`). The evaluation scorer passes
the gold and the answer through the same function. A reviewed edit moves its digest but does not
regroup history because stored members win. No model clusters, proposes or learns a group across
Properties.

An ID survives re-analysis, epochs and new spellings. Assignment carries Organization and
Property predicates and runs under the aggregate writer's Property advisory lock. Readers and
assignment follow stored redirects in one hop; composite database foreign keys keep a group
within its Property and topic. Customer voice honors stored display names and visibility.

`expires_at` is the greatest expiry of any analysis assigned to the group and never moves back.
The sweep runs `ai_review_analyses.v3_expired` first, then deletes an expired group only
when no contribution mention references it; members and redirects cascade. Organization
lifecycle removes contribution mentions before members and groups. A contribution mention's
foreign key to its group is deferred to commit, because erasing a Property deletes groups and
mentions along different cascade paths and an immediate check refused the erasure.

`display_name` is manager text: it is a protected local fact and may reach none of provider
input, logs or events.

Terminal analysis delivery always repeats the idempotent aggregate mutation, which owns the
settlement ledger and terminal sequence. The reaper records the origin event's consumer receipt
after that mutation and fences delivery with the operation's state and attempt.

### Evaluation harness (dark)

`pnpm eval:review-analysis-v3` (`scripts/evaluation/`) measures a provider against the synthetic
test set in `test-fixtures/review-analysis-v3/` (424 invented reviews, 419 with a settled gold
label in `gold-v1.1.jsonl`; the owner still settles `cl-0021`, `cl-0054`, `cl-0163`, `cl-0174` and
`cl-0188`, which no score includes). 24 of the reviews are Bulgarian and Spanish Urgent and near-miss
items, so Urgent recall can be read in all three languages (44 Urgent cases: 30 English, 7 each). It asks the production question: each review goes through the Review context's
source canonicalizer and sentence splitter, the deterministic redactor, the production prompt, answer
schema and request payload (the Property's vocabulary hints chosen from the review's business), and
the one place a provider answer becomes the stored contract (`acceptReviewAnalysisV3Answer`).
Only the transport differs. An answer the production path would not accept, a refusal, a
truncation, a failed call and a review the redactor refuses are scored as an empty answer: for
Urgent that is a review whose danger nobody saw.

The reference is the gold as the production normalizer accepts it, so a label the stored contract
cannot hold (an `issue` such as "30 minutes") does not count against a provider; the report names
the labels that changed (none in gold v1.1, which words the three that changed in v1 so the contract
holds them). The loader refuses a gold label whose `thing` is a generic word (annotation guide v3.3,
rule 3: place, staff, team, welcome, price, location...; `src/shared/analysis/review-generic-things.ts`, the
list the prompt gives the model). The report also names the reviews the redactor
changed (`cl-0041`, `cl-0138`, `cl-0184`: it reads "oil.For" and "working.Not", a missing space
after a full stop, as web addresses) and any review the live path would not send. Causes are
compared through `property-issue-normalization-v1`, so "ac" agrees with "air conditioning".

The gates are decision 6 of the contract decisions ([`docs/plan/guest-voice-2.md`](https://github.com/kodes-agency/reputation-key/blob/docs-archive-2026-11-05/docs/plan/guest-voice-2.md)), as gates v2
(`review-analysis-gates-v2`) read them after the first OpenAI measurement, for the whole set and
for English, Bulgarian and Spanish: Urgent with zero safety or health misses, at least 95% recall
and at most 2% of non-urgent reviews flagged; topic micro F1 at least 0.85 and no topic below 0.70
in a slice that holds at least 10 gold reviews of it (a smaller topic is scored and named in the
gate's note, not held to the floor); thing agreement at least 0.60, after the same normalisation of
the gold and the answer (the two labelling families agree with each other at 0.59 by this metric).
The reasons are in ADR 0031, amendment of 2026-10-30, part (b), and in the header of
`review-analysis-v3-gates.ts`. A gate over nothing is "not measurable", never a pass; a provider
passes only if no measured gate fails and every gate over the whole set could be read. Sentiment, polarity, strength, evidence sentences,
the names flag (with the count of named people the answer missed), robustness, run-to-run
disagreement and the context slices (other languages, business family, length, sarcasm, rating
conflicts, near misses) are reported, not gated.

The providers the command can name are `fake-gold` (answers with the gold: the ceiling and a
smoke test), `answers:<file>` (scores answers recorded by any governed tool) and `openai` and
`anthropic`, which are declared and refuse to run. The tests and the package script reach no
provider: nothing in `scripts/evaluation` imports an HTTP client or an SDK or reads a key, and a
test pins that. Reports (`report.json`, `report.html`, one labels file per provider and run) go to
`test-results/review-analysis-v3/`; they hold counts, rates, topic ids and review ids, never a
review's text or a provider's raw answer.

Left for the slices that need it: the evaluation transport for the real providers with their own
evaluation keys and the dated model snapshots (decision 4), and the live slice's evaluation table
(ADR 0031, amended 2026-10-30). The first quality check against OpenAI ran outside this command: a
bundle of the harness's own preparation, prompt, schema and normalizer ran inside the beta worker
with synthetic items and wrote nothing; its answers were scored here with `answers:<file>`.

## Runtime

Identity's merchant-AI fact drives one durable lifecycle command, which opens a
freshly queued enrollment's replay on delivery. The unconditional one-minute
enrollment sweep recovers first-enablement intent; outbox receipts and
operation state, not BullMQ delivery or in-process callbacks, are recovery
authority.

Provider calls are admitted once per lane before an execution attempt is
claimed (ADR 0058): interactive work (reply drafts, on-demand analysis) and
background work (history) have independent global, organization and property
buckets. The last authority before a provider call is
`execution/ai-execution-admission.adapter.server.ts`: one transaction
locks the executing operation, re-reads the consent, epochs, processing profile
and control generations it was claimed under (`execution/ai-authorized-effect.server.ts`) and
its review source (`execution/ai-review-source-fence.server.ts`), in the output write's lock
order, and only then reserves the budget. Whether an admission is open,
charged or released is read from that reservation; an operation admits again
only after a release at zero cost, and the reservation reaper charges every
stale reservation in full. Historical and backfill analysis events queue their provider work in
`ai_review_analysis_backlog` (`src/shared/db/schema/ai-review-analysis-backlog.schema.ts`),
which a 5-second drain empties as a pump (ADR 0058, amendment 2026-12-04) and
records an enrollment caught up as soon as its last review settles; a review
opened in the Inbox is analysed ahead of the queue, pinned first on its own
when the enrollment has not reached it yet. The pump keeps
`AI_BACKLOG_DRAIN_CONCURRENCY` analyses in flight (the global background
in-flight cap), refills freed slots in batches with one claim statement per
batch, claims for 120 seconds (`AI_BACKLOG_CLAIM_WINDOW_MILLIS`) and lets the
tail finish; the job's timeout is 240 seconds. It first returns claims past their
lease to the queue with `requeueExpiredClaims`, so `claimReady` reads only queued
rows. History is worked in age stages by the review's own publication time,
stored in the queue's `reviewed_at` column at enqueue (null from an older image,
treated as stage 1): stage 0 is an entry a manager asked for (interactive), stage
1 is within 372 days or of unknown date, stage 2 within 760 days, stage 3 older
(`domain/review-analysis-stages.ts`). Requested reviews are planned in their own
lane, first and beside history, from each Property's best requested review; the
history plan reads each Property's best history entry, so a requested review
never holds its Organization's history back. Within one Organization every
Property finishes a history stage before any starts the next, and Organizations
take turns, so the hand-out is by Organization turns, not by Property. Two indexes serve it:
`ai_review_analysis_backlog_age_ready_idx` for the hand-out and
`ai_review_analysis_backlog_claimed_idx` for lapsed claims. The drain parks a
scope a refusal names (global, Organization or Property) until its retry time and
the hand-out leaves it out. A retry before any provider attempt waits too: an
unavailable lane store (`admission_unavailable`) or language runtime
(`language_runtime_unavailable`) pauses all history until the retry
time, and a Property profile that cannot be read (`property_profile_*`) leaves that
Property out until then; other retries wait for nothing. A pump logs its first 5
thrown entries one by one and the rest in one summary line (count and error names). The pump caps itself: it holds at most
`AI_ADMISSION_IN_FLIGHT.organization.background` per Organization and
`.property.background` per Property, counted apart from the interactive lane,
so its own claims do not provoke in-flight refusals. A short claim is followed by
another within one slice (`IDLE_CHECK_MILLIS`, 1 second); with nothing in flight
it sleeps in slices and claims after every slice until the earliest parked
Organization or Property can be asked again. A park from a background-lane refusal
(Organization, Property or the global background pause) holds back history
(stage 1 and later) only; a requested review (stage 0) is held to the interactive
lane's own caps and room, and an interactive refusal parks only its Property's
requested reviews, never that Property's history. `claimReady` takes the optional
`perOrganization`, `organizationRoom`, `propertyRoom`,
`excludedBackgroundOrganizationIds`, `excludedBackgroundPropertyIds`,
`backgroundPaused`, `excludedInteractivePropertyIds` and `interactive` (the
interactive lane's caps, room and Property cursor); `excludedOrganizationIds` is
always empty from the pump. Each Organization's Properties rotate from a
per-Organization cursor, one per lane, that the drain advances by the entries of
that lane the Organization was handed; only Organizations rotate by turn. Enrollment top-ups run only from the pump and start nothing after
abort, close or the end of the claim window; the pump's end waits only for the one
already running, and `drainReview` advances only its own Property. The enrollment
sweep rotates: `listActionable(limit, after?)` returns queued and running
enrollments oldest first past an optional resume enrollment; the sweep keeps the
resume point in process memory, serialises overlapping ticks, waits at most 30
seconds on a previous read (a stale read that settles late cannot move the resume
point), wraps on a short or empty page and visits every actionable enrollment
within `ceil(n / batch)` ticks. Once the worker is closing (or the job signal aborts) the sweep starts no further enrollment and the feed no further page, and the pump's enrollment top-up is handed the same stop so it starts no further page either (the outbox consumer's advance on a delivered event and `drainReview`'s advance of its own Property carry no stop: each is one bounded advance); the one in progress finishes and commits, and the unvisited rest of a page (including an enrollment the stop reached before its first page, which is neither counted as visited nor as waiting for a replay) is given back to the cursor so the next tick resumes after the last enrollment visited. A restart restarts from the oldest; several
processes rotate independently. A full page is logged at info, not warn. Limits come from one constant,
`AI_BACKGROUND_ANALYSES_PER_MINUTE` in `domain/admission-lanes.ts` (first step 350,
target 700): Organization and Property get 90% of the rate and of the in-flight
cap, in flight is rate / 10, and a rate step is a deploy that changes that one
number. A busy admission carries its widest `scope` (`global`, `organization` or
`property`; background draft caps count as `organization`), and the
analyze-review-event retry result carries it as `admissionScope`. The drain's schedule is tenant-cross, so it asks current platform policy
about each claimed entry's own Organization and Property before analysing it
(ADR 0032): an entry refused by the kill switch, a suspension or the allowlist
goes back to the queue untried, with no attempt counted and nothing settled,
and is analysed once the stop is lifted. A review that arrives during a stop
waits in the backlog as well (ADR 0058, 2026-10-13). The analysis consumer's
catalogue row is ungated, because a refused consumer is never retried: before
it analyses an ongoing review on delivery it asks the drain's policy question,
and a review policy refuses is queued after the checks that need no provider
call. A stopped AI execution control (killed or draining at the global,
provider or capability scope, or a missing head) is answered `stopped`, never
settled: the consumer queues the review, and the drain and the on-demand job
return it untried until the control accepts work again. A review that was
tried before such a stop cannot resume its operation, which is bound to the
control generations it was claimed under: after the restore its claim answers
`conflict`, the analysis closes that pending operation as `execution_suspended`
and settles the review against it, and the reopen pass queues it again
(`analysis/analysis-claim-conflict.server.ts`). The sweep also reopens a text
review whose analysis settled without a result because its operation gave up
on a transient failure (ADR 0058, 2026-09-29): a fresh analysis sequence and a
backfill event, at most three times per revision. An enrollment is not caught
up while one of its replayed reviews still owes an analysis. The replay and the
reopen pass lock the Property's source fence before their enrollment row and
reviews, the order Review writers and authorization changes take (ADR 0060).
`readReviewAnalysisProgress` reports queued, running, analysed and
not-analysable counts, and `needs_attention` once the work is done but enrollment
stalled or was superseded. A missing or unreadable processing profile, an
unreadable language runtime and a preparation refusal are never settled against the
review: it stays runnable until the cause clears. Customer voice reads a review settled
without an analysis by the sequence Review issued for it, so an unsupported language
no longer holds a figure provisional; a newer sequence still waits.
The settled counter is no longer recounted on every result: a head whose counter
is 0 is brought to the ledger once, and a counter above 0 only increments; drift
above 0 is repaired by the runbook section 22 statement.
Reply Draft provider output remains session-ephemeral until an explicit,
atomically revalidated adoption creates Review-owned draft content.

Admission is typed and permit-only. The PostgreSQL authority mints a single-use
admission in process; no signed grant, request-binding HMAC or nonce exists, and
`ai_operations` no longer has the four handshake columns (nonce, request-binding
key id and HMAC, grant key id; migration 0156). Settlement is
`settle(permit, outcome)` against the open reservation for the stored permit and
attempt. New reply provenance names the execution permit and attempt; provenance
tokens bound to an earlier request-binding HMAC are still read for rows admitted
before the change, and the browser provenance keys stay. The key-inventory
variable `AI_KEY_INVENTORY_PROFILE` and its inventory entries remain: retiring
the two unused entries needs a new deployment profile version, and consent is
recorded against that version, so it waits for a real profile change.

Property Trends is retired. Its schedule, jobs, readers and tables are gone. What
remains is recorded data and fences: the `ai.property_trend.generation_requested`
event type is decoded only while outbox rows exist, `property_trends` stays a
readable capability value in recorded consent, epochs and control heads, and the
control-head CHECK constraints still admit its scope. The served merchant notice
`merchant-ai-notice-2026-11-06.v2` removes its processing promise and marks
`property_trends` alone as materially changed. The previous notice stays in
force for analysis and drafting, so this retirement advances neither live
capability epoch and cannot erase or replay their results (ADR 0075).

Two version vocabularies meet on the Customer voice page and are kept apart. The display
generation ("Customer voice 2.0", `readGuestVoiceV2`, `guest-voice-v2-*` read models) is a
transient page shape computed on every read and stored nowhere. The analysis storage
versions (`review-analysis-v3`, the stored `ready_v3` rows and contributions, the
statistics version) are what is recorded and compared; their strings never change with
the page. Renaming a display file or type never changes a recorded string.

### Customer voice for one Property

Overview and Customer voice use `getGuestVoiceV2Fn`. Opening a sheet calls
`getGuestVoiceDetailFn`. Both require the transient `coverage-v1` marker. A
missing marker is a stale-client refusal before reading data. Strict validation
applies on delivery and before the browser accepts a result. The page never
starts an analysis job.

1. Check the tenant, dashboard grant, Review Analysis capability, consent,
   notice, provider and processing profile. Determine today's date in the
   Property's timezone. Ask Review for one complete snapshot, counting ratings
   without text against the 10,000-row ceiling. Automatic selection seeks
   60 comments across 30, 90, 180 or 365 days. Only overflow narrows a read.
   Keep explicit dates. A failed annual check preserves a valid selection.
2. Count the selected period separately from the 365 days before it. The
   365 days ending on the selected end date decide whether recurring patterns
   qualify. Ten comments in a complete shorter window suffice. Only a complete
   year can establish a smaller number or supply an annual total.
3. Under the aggregate share lock, check authority and epochs before
   distinguishing an absent Review head, a missing profile aggregate and
   readable facts. Only the current profile supplies assessments. Another
   profile's contribution for this sequence protects a rebuilding result
   from being mistaken for an exclusion. Release the lock before a bounded
   batch checks outstanding retries and before looking up Inbox items.
4. Match ID, revision, analysis sequence and local day. Undated settlements
   use the live day and exact sequence. A ready v3 result counts even with
   no effective mentions. A size refusal without an assessment, a final
   unavailable result and an exhausted retry count as unavailable. Queued
   work, owed replay and recoverable failures count as pending. The first
   three recoverable failures on a revision allow reopening. The fourth is
   final. Contradictions or an unproved decision leave the breakdown unknown.
5. For known figures, assessed plus pending plus unavailable equals all
   comments. Ratings without text stand alone. Only full assessment of a
   nonempty selection can support an all-clear. A change also needs a fully
   assessed nonempty comparison. The Property-wide settlement counter and
   `hasV3Analyses` still serve the Monday path. Neither decides interactive
   coverage. Recheck access and scope before releasing any figures.

A serious report counts once under its reason and primary surviving complaint.
Prefer safety, then strength, then mention order. A report without an issue
still has its own reason. Hidden issues remain eligible. Concern counts,
recency, history and examples use exactly these members. The page sends ten
groups in `items` and all remaining summaries in `additionalItems`. Overview
shows the lead group's count and the distinct total separately. Expanding
the list makes no new request. The page and the topic drawer render large
lists in batches, preserving document order and keyboard access. Lists in one
dialog, or on the page, fill one at a time from the top, so a filling list
never pushes thousands of mounted rows below it down each frame.

After corrections, each review counts once per issue and sentiment. A mixed
review can support both sides. Hidden groups stay out of rankings. Three
complaints qualify for Fix first, sorted by urgency and then stars at stake.
One or two qualify for Watch. Apply display labels after selection so weekly
ordering and the quiet-week decision stay intact. Automatic names and causes
come only from the reviewed table. A cause in a headline needs support from
every counted review. Other details carry distinct counts. A topic detail folds
the groups with no manager name and no reviewed object word into one "Other
<topic> problems" (or "praise") row, shown last, with no running number. Preserve
explicit manager labels. Resolve automatic collisions across the complete view, including
collapsed rows. Team copy uses fixed topics, dates, distinct review counts and
coverage.

`guest-voice-rating-trend-v1` reads current servable comments from the chosen
Review population, including unanalysed comments and excluding star-only ones.
The fixed recent split is min(90, max(7, floor(inclusive days / 4))); before is
the remainder. At least 20 before and 10 recent comments and complete analysis
are needed for a verdict. The existing independent Beta(1,1) happy-share
comparison uses a .05 margin and central 95% threshold, and requires an
unrounded mean change of at least .20 stars in the same direction. Steady is
not equivalence. Monthly means weight raw rating counts, retain empty months
and partial calendar bounds, and may span thirteen months. These are comment
ratings, not Google's rating; dataThrough is the calendar cut-off, not sync time.
Topic status needs six unique mentioning reviews and uses happy share of all
mentions (including mixed/neutral), at .45/.65/.80 cut-offs. The four per-review
categories are disjoint. All-neutral feedback gets a neutral label. Hidden
groups remain in topic totals.

### Customer voice detail and Inbox access

Issue and topic bookmarks pass the same annual test as the page. A concern
needs its exact reason and nullable issue, including groups beyond ten.
Overview links carry the exact local start and end dates as well as the
selected window. The server verifies its length and rejects future dates.
The drawer, Inbox and return link preserve this selection across midnight.
The brief's Check report target restricts a concern to reviews open in
the last fourteen Property days. The Inbox link pairs the membership digest
with stable keys for up to 156 reports. Larger selections store only those
keys for up to 23 hours in Redis. If that entry expires or Redis is unavailable,
the live open set must still match the digest. Each Inbox page checks the original members,
including reports answered since opening the drawer and excluding those already
closed at that point. An unrelated report cannot shift a new link's selection.
The keys never grant access or replace the live source checks. When no
report is open, only gaps in those same fourteen days can leave the brief
checking or unavailable. The ordinary concern target retains the selected
period's history and coverage, including handled reports.

A changed rolling window returns `refresh_required`. A missing target returns
`not_found`. Issue bars compare assessed comments with the other assessed
comments. Issue history covers the current and eleven preceding calendar
months when available. Otherwise it covers the selected dates. Concern
history always uses the selection. Clip calendar months to covered dates
and distinguish absent observations from an assessed zero.

There is no whole-review clearance signal. Interactive reads fetch no
sentences or review text. Clearing a mention leaves the original name flag
intact. Full pages request no card examples. A proved small Property can show
up to three recent rows, including star-only reviews. For details, preserve
the former picker's still-permitted links. Fill vacancies from exact group
members, including flagged reviews and reports without an issue. For equal
strength and date, prefer praise without same-issue criticism, then the
existing ID order. This never displaces a reserved link.

`server/guest-voice-evidence.server.ts` checks Inbox execution and both
`inbox.read` and `review.read` for the Property, even with no candidates.
`guest-voice-v2-resolve.server.ts` checks at most 100 distinct candidates
through Inbox and then Review's text-free `readCurrentSourceMembers`. A
current item supplies only the Inbox item ID, day and stars. A reply or Low
priority alone leaves it accessible. A changed or expired source loses all
three fields. A denied reader keeps authorised dashboard counts without
item IDs or search destinations.

For a finding, `getGuestVoiceInboxFn` rebuilds all members of the selected
issue and sense, topic or exact reason and nullable issue on each page. The
drawer sends only the target, Property, local dates, range and a revision
of membership. This revision conveys no access. Check every batch of up to
100 through both readers. Compare the live snippet revisions to the counted
versions and recheck the full set after the Inbox read. On mismatch reread
once, then offer Retry. The
Inbox reads the proved set across queues, including replied reviews, and
the original reader is verified again before releasing the page.
Issue rename, hide and merge commands remain unpublished.

The page names the Property's Google rating goal beside the top problem, and AI knows nothing
of it: the route reads the goal card (`ratingGoalCardQuery`, the Reporting context's read) and
passes the active goal's facts to the page (`guestVoiceGoalOf` in
`routes/_authenticated/properties/$propertyId/-guest-voice-v2.ts`). A Property with no active
goal, or a reader who cannot read it, draws no line, and a failed read is never an error on the
page. The line says where the goal stands in the goal's own words and, when Fix first has a top
problem, what it could be worth (`upTo` of its statistics, on the page's own window); it links to
the goal's page and never promises that fixing the problem reaches the goal.

An Urgent analysis raises the one alert an AI finding may start (v3 contract decision 10;
ADR 0031 and ADR 0046, amended 2026-10-30). `storeAnalysisV3` writes it in the transaction
that stores the analysis (`analysis/ai-urgent-alert.server.ts`): one identifier-only
fact, `ai.review_analysis.urgent_detected`, naming the Organization, Property, review, source
epoch, source revision and the analysis, and nothing of why (the reason stays in
`ai_review_analyses.urgent_reason` and is read in the app; a payload field called `reason`
would be stripped as content). It is one fact per review REVISION: the fact's id is derived
from the revision and an existing fact is not written again, and an earlier ready analysis of
the same revision that was already Urgent means it was raised even if its fact has left the
outbox (a re-consent's new epoch, a reopen and the replay of history all analyse a revision
again). A new revision of the review is a new alert. Feed owns the rest (its CONTEXT.md): the
recipients, the words, the silence for old or handled reviews, and the delivery. Nothing here
changes the review: no status, assignment, escalation or priority.

The Monday email (v3 contract decision 11; ADR 0046, amended 2026-10-30) is decided here and
mailed by Feed. An hourly sweep (`ai-guest-voice-summary-sweep`, `runGuestVoiceSummarySweep`,
tenant-cross, each Property decided under the schedule's own action) lists the Properties with
Review Analysis enabled whose own clock reads Monday 08:00 to 10:59 (`isSummaryMorning`, in
the runtime and not in SQL, so a timezone it does not know drops one Property and not the
sweep), asks `planGuestVoiceSummary` and records one governed fact,
`ai.guest_voice_summary.ready`, for each that has something to say (id derived from the
Property and the day, so the later runs of the morning write nothing). The plan is the Guest
voice read worked out for today and for a week ago over one read of the analysis: a week is
quiet when Fix first held its order and members, no issue is new to Fix first or Watch and no
review was Urgent in the last seven days (`isQuietWeek`), and a quiet week sends nothing; the
first Monday of the month (`isFirstMondayOfMonth`) sends the roundup whatever the week held. A
Property with no v3 analysis, or too few reviews with text to show patterns, sends nothing,
and one too full to read a year before its window has no last week to compare with and is
never called quiet. The fact is the page's three "In short" lines as topic, counts, the stars a
problem may be worth, which way a change went and the issue's id (`summaryLines`); no issue
name, cause, quote or review is in it. Known limit, deferred past the switch-on: one sweep looks
at the first 500 due Properties by id (`GUEST_VOICE_SUMMARY_SWEEP_LIMIT`), and the two catch-up
runs of the morning take the same 500, so above that many Properties due at once the later ones
are never reached; a keyset page over the due set (consent filtered before the paging) fixes it.
The trigger is 250 Properties enabled for the summary, half the limit; the beta has two
Organizations, so nobody is missed today.

A manager corrects what the AI said of a review in the Inbox ("Correct topics", `correctReviewMention`,
migration 0080, decision Q11), and the correction takes effect at once. The kept answer is never
changed: a correction is one row beside a mention (`ai_review_analysis_mention_corrections`, at most
one per mention) that every read lays over the answer before it counts anything
(`guest-voice/ai-guest-voice-facts.adapter.server.ts`, the Inbox's current-analysis read, the Inbox's issue filter).
Three kinds. `remove_topic` sets aside every mention of that topic in the analysis, written and
given back together. `not_a_problem` is for a complaint and counts as neutral. `change_cause`
gives the thing and what was wrong as one or two short lowercase phrases (the stored contract's
own: `normalizeCausePhrase`; a thing needs its issue) and moves the mention to the issue of that
thing, found or made as an analysis's mentions are (`resolveIssueGroupForThing`, under the
Property lock, keeping the issue at least as long as the analysis). A correction is written only
for the review's current ready v3 analysis under the authorization's fences, so a review that has
changed since the Inbox read it answers not found; a new revision is a new analysis, starts with
none, and leaves the old correction beside the old answer, where it is no longer effective. An
undo deletes the row. The row holds a kind, two phrases a manager chose and the manager's id, never
a quote or a name; it goes with its analysis at 24 months (cascade from the mention) and with the
issue it moved to. Nothing is learned from it: it changes no prompt, hint or catalogue, and the
correction rate per topic (corrections over the topic's mentions) is a count over this table.

The server function names the reading the manager saw (`analysisSequence`): a mention number only
means something inside the analysis it came from, so a call that names another sequence than the
review's current one answers not found, writing nothing, even before the use case runs. The Inbox
asks through a plain function fetched with its first use (`routes/_authenticated/-inbox-fns.ts`),
so the stub stays out of the first-paint closure.

`analysis/ai-property-aggregate-settlement.server.ts` owns ledger identity, replay and stale-sequence
decisions. The aggregate adapter holds the Property advisory lock and supplies its
transaction, so ledger writes, contribution changes and coverage updates commit together.
The ledger identity deliberately excludes the processing profile version; coverage
remains specific to each profile's head.

The aggregate head counts every settled sequence, including superseded sequences.
An epoch's only head reconciles its count with the ledger on each settlement.
A processing-profile rollover creates a new, incomplete head in the profile
transaction. `analysis/ai-profile-rebuild.server.ts` resumes bounded batches from the recurring
enrollment sweep, using contributions still assigned to older profiles as durable
pending work. It takes Review's Property fence before the aggregate advisory lock,
then rechecks the active source, merchant authorization and profile. Each batch
moves effective contributions to the new profile and recomputes their local dates;
mentions, corrections and operation provenance stay attached to the same sequences.
Inbox reads and filters accept the rebuilt projection of that exact sequence while
retaining the profile recorded on its paid operation.
Coverage excludes pending effective contributions until rebuilding converges. No
provider work or replay of the current profile population is started.

A newer no-result settlement withdraws the review's contributions across profiles
so an interrupted rebuild cannot resurrect them. Legacy daily/aspect projection
writers are retired; retained legacy window reads derive counts and aspects from
current contributions and stored analysis evidence. The historical drift queries
in `docs/operations/runbooks.md` §22 remain available for older data.

Coverage owes a settlement for every sequence after the authorization's start
up to the Review head, except the ones Review gave back. The Review writer
records a sequence it allocated and did not use (a replayed or out-of-order
observation) in `review_ai_analysis_released_sequences`, and every reader of
coverage subtracts the released numbers of the same source epoch that lie in
that range and that no settlement already counts: the stall monitor
(`alert-aux-reads.ts`), the aggregate read (`releasedAwaitingSequenceCountSql` in
`src/shared/db/review-analysis-released-sequences.ts`). AI never writes the
ledger. Its own allocations (the reopen pass and the enrollment replay) stamp
the number on a review and announce it in the same transaction, or roll back.
`pnpm ops ai release-orphan-sequences` records the numbers a past leak left
(ADR 0058, 2026-10-22). `pnpm ops ai-reopen-analyses` reopens, past the
three-reopen budget, the reviews a lasting outside cause left settled without
an analysis (`listSpentReviewAnalyses` and `reopenSpentReviewAnalyses` in the
reopen adapter, the sweep's own path; ADR 0058, 2026-10-25).

The recurring recovery passes treat each row on its own. The operation reaper
recovers every ownerless operation it lists independently, and the enrollment
sweep every enrollment, so one that keeps failing is logged by identifier and
counted (`candidatesFailed`, `enrollmentsFailed`) without stopping any other
Organization's recovery, and the job logs its completion line at warn while the
count is above zero. A row the operation listing cannot parse is skipped by the
listing, reported to the reaper by identifier and counted the same way. A failed
analysis operation is a reaper candidate only while its origin event is still in
the outbox and unreceipted: the retention sweep deletes a published event, and
its receipts with it, 30 days after publication, and a receipt cannot be written
for an event that is gone.

## Staged reply drafting (private pilot, inactive by default)

The default in `src/shared/merchant-ai-notice/ai-runtime-capability-contract.ts`
continues to serve v2. The server parses `REPLY_DRAFTING_V3_PROPERTIES` once,
as one exact organisation and property pair in the composition root. The private
pilot uses the current Reply Drafting permission. The notice must cover both
`reply-scenario-v1` and `reply-suggestion-v3`. The policy is selected again
for each execution. A repair uses the writer. The grant's recorded versions,
Review Analysis and unlisted properties retain their existing policy.
No browser request or property setting can select the pilot.
The Reply Drafting owner should remove this temporary selector on 2027-01-19.
Review outstanding drafts and approvals with Reputation before removal. A
wider release requires a separate decision.

- `reply/written-reply-input.server.ts` checks the current original, language,
  source, actor and property snapshot. Its intent digest binds the resolved
  privacy setting before classification. Classifier, writer, repair and local
  assembly must agree. Each stage masks repeated family names and applies
  the same name rule to the whole review and its numbered sentences.
  `reply/written-reply.server.ts` owns the
  decision and transient body. It verifies the evidence, reserves one local
  frame and assembles the checked result. A body alone has no authority to
  change a saved reply or publish it.
- `execution/reply-stage-claims.server.ts` elects a single owner and locks the
  predecessors. `reply/written-reply-attempt.server.ts` binds the deadline
  and acquires capacity for each operation. Each stage settles independently.
  Operation rows retain identifiers, versions, digests, settlement and bounded
  fault codes. Keep prose, decisions, evidence spans and confirmed details out
  of the ledger.
- `src/shared/ai-provider-control/reply-stages.ts` constructs the redacted
  input and checks the final request bytes. Classification alone can include
  an index of word boundaries derived from the redacted sentences, up to
  1,536 extra bytes. The local verifier always checks the original numeric
  evidence against those sentences. Writer acceptance includes the
  output language, primary evidence, safety and the case-specific style.
  The writer book in `src/shared/reply/reply-drafting-v3-examples.json`
  supplies one invented example by case, language group, opening, order
  and reserved variation. Health privacy mode uses its own example for every
  language, opening and order in `reply-drafting-v3-private-examples.json`.
  The writer receives only the chosen scenario guidance. All variants keep
  the common safety rules. Private requests omit ordinary name instructions.
  A property that selects consistency gets the first
  example. The writer defaults to US English for English without another
  region. It keeps amounts, signatures and contact lines out of the body.
  A single eligible repair keeps the same example and adds only fault codes.
  `REPLY_REPAIR_FAULTS` fixes the order for explicit word limits, greeting,
  sign-off, singular voice, misdirected thanks and unattributed claims.
  Privacy and safety refusals block repair even when the length is wrong.
  Before v3 classification, `domain/reported-emergency-injury.ts` checks
  for nearby reports of both an injury and emergency treatment in the
  original English, Spanish or Bulgarian sentences. A match leaves writing
  to the manager. It produces no template, flag or stored medical detail.
  A filtered or uncertain provider stop cannot offer a checked template.
  For truncation, require both the provider's explicit output-token limit
  reason and settled usage equal to that limit.
  The written flow rechecks the request after classification and stops
  before selecting the writer frame if the request is no longer live.
- `execution/ai-lane-admission-trial.server.ts` and
  `execution/account-token-budget.server.ts` model the separate action, call
  and account token checks. With an approved reserve, background work and
  on-demand analysis must leave tokens for a complete interactive draft.
  On-demand analysis at the enrolled property leaves two calls, one
  action and one in-flight slot. After a writer in the last minute the
  property keeps one call available. Other properties retain v2 limits. Protected policies must let
  an empty lane admit an analysis alongside that draft. Interactive
  v2 and v3 replies can use the reserve. All senders use one account ledger.
  Each admission initially holds the registered maximum. An exact, single-use
  prepared request can reduce only the payload term before authorization.
  Admission is complete before claiming execution. The later check can
  only validate or reduce an existing hold. A stale permit fails the
  claimed attempt before spend authorization and never triggers a repair.
  Cancellation can race a committed reduction but still stops dispatch.
  A detected loss of live holds blocks all senders through the last
  possible expiry and at least one full warm-up. On an empty first boot,
  only staged drafting waits for warm-up.
  Confirmed responses keep weight for a minute from confirmation. Ambiguous
  sends keep their bound through the last possible dispatch plus a minute.
  Default limits remain in force. Activation requires
  a reviewed capacity decision, current source and access checks, approved copy
  and the full delivery and publication safeguards. Migrations 0177–0179 build
  the protected indexes, which `execution/reply-stage-indexes.server.ts` checks
  before a staged request can run.
- `src/composition/reply-delivery.server.ts` leaves delivery uninstalled
  without an allowlist. Both processes use the same server-side limits
  when a pair is configured. See [ADR 0058](../../../docs/adr/0058-ai-admission-lanes.md)
  for the shared account allocation and warm-up.
  Web must have its signing and sealing keys. Workers must have neither.
  The composer shows the notice before written drafting. An uncertain
  classification, serious report or safety refusal leaves manual
  writing available without an automatic template.
  `reply/draft-sessions.server.ts` shares a
  bounded request between ordinary and streaming subscribers.
  `reply/draft-stage-owner.server.ts` elects a live recipient and
  `reply/draft-producer.server.ts` routes local and written work. A lost
  subscriber cannot start the next stage on its own.
- `reply/draft-attempt-check.server.ts` carries a check for this request
  into admission. Bind the original deadline to the earliest of manager
  grant expiry, source expiry and request timeout. Recheck after the budget
  wait and before dispatch, including time spent waiting for commit.
  The gateway signs a checked assembly. On acceptance,
  `reply/reply-writer-authority.server.ts` verifies the original chain and
  records adoption in Reputation's transaction. Keep subscriber state,
  local choices and the provider spend ledger separate.

See [ADR 0077](../../../docs/adr/0077-property-reply-voice.md).

## Reply drafting v2 contract — served

The default drafting selection is `reply-drafting-runtime-v2` / `reply-suggestion-v2`; the
`reply-drafting-runtime-v1` / `reply-suggestion-v1` row is `served: false` and stays in the
catalogue so consent compatibility still reads historical operations; neither the use case in
`reply/generate-suggestion.server.ts` nor the gateway route preparer and request schema has a
v1 execution path, and no operation profile object describes v1. The notice, UI and the
stored-operation readers are unchanged. B2 registered the streaming execution as compatible with the notice
already in force (ADR 0074). No new notice or consent write accompanied B2.

The new identities are operation `reply-suggestion-v2`, profile `reply-draft-v4`, runtime
`reply-drafting-runtime-v2`, prompt `reply-suggestion-prompt-v2` and provenance v4.
The prompt and synthetic English/Bulgarian example books are versioned and pinned. On a
review of 1-3 stars a draft never states what the guest reports as fact and promises only
to check (ADR 0073, amended 2026-11-01). Numbered source uses Review's existing raw-text sentence identities and the
joined-scan, sentence-preserving redactor. The provider receives only rating, tone, target
language, bounded length/opening/apology options, numbered redacted sentences and profile
identity. Those options, the resolved language and voice configuration are execution-bound
and fingerprinted. Dynamic examples/rewrite instructions have a separately reserved byte
ceiling. V2 uses medium effort and 4,096 output tokens; v1 retains its own settings.

Sentence references validate reference integrity, not factual truth. The existing
commitment/leakage authorities remain, with Spanish stems added only to the new contract.
AI-body lint has fixed codes/severity/digest; hard findings contain no matched terms.
The operation writer and database CHECK admit only closed metadata keys, fixed apology
starts and hard rule codes; avoidance terms cannot be stored in rewrite metadata.
An invalid billed draft ends its operation. At most one rewrite child is independently
claimed, admitted, permitted, reserved and settled. A locked failed/settled root and the
unique parent index prevent duplicate children and grandchildren. Its instructions contain
fixed rule descriptions, never rejected text or avoidance terms. Provider refusals,
transport ambiguity and unavailable scanners do not cause a rewrite. The child re-reads
source, reply revision, consent and voice, and v2 checks them again after settlement before
delivery. Only accepted text is framed, signed and delivered; unadopted text stays ephemeral.

Frame usage is scoped by Property, language, rating band and configuration digest. The
Review-owned reservation ledger holds option identities only: recent reservations rotate
concurrent/unpublished regenerations; adopted usage survives subsequent text edits.
Published template usage is aggregated under that exact scope at publication time.
When v2 is served, template generation records the frame band in content-free voice choices, so later
source edits cannot reclassify an option. Historical choices without a recorded band stay
unknown and are not assigned a guessed band. A thanking body excludes thanking closings,
with omission when none remain. The signed v4
choices survive adoption. Choice changes do not change the voice configuration digest.
Unadopted reservations expire from eligibility after fifteen minutes and are pruned on the
next generation; Property deletion cascades the ledger. It contains no source/manager
text and is not manager-authored export content. Migration 0085 appends the runtime,
provenance, rewrite uniqueness and reservation schema without rewriting historical grants.

Re-verified map items 1–6 on the supplied stacked base `af57b9c36` (current implementation anchors):

| Map item                                   | Authority                                                                                                                                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 — profile/prompt/schema/provenance       | `src/shared/reply/profile.ts:25`, `src/shared/reply/schema.ts:24`, `src/shared/reply/ai-reply-provenance.ts:151`                                                                                                 |
| 2 — numbered input/options/binding         | `src/shared/reply/request.ts:152`, `src/contexts/ai/reply/workflow.server.ts:72`, `src/shared/ai-provider-control/reply-drafting-v2.ts:248`                                                                      |
| 3 — effort/output/reservation bounds       | `src/shared/reply/profile.ts:25`, `src/shared/db/ai/ai-budget.ts:97`                                                                                                                                             |
| 4 — lint/one independently charged rewrite | `src/shared/reply/reply-drafting-v2-contract.ts:89`, `src/contexts/ai/reply/workflow.server.ts:44`, `src/contexts/ai/execution/reply-rewrite-parent.server.ts:16`                                                |
| 5 — Spanish/historical readers/schema      | `src/shared/reply/reply-drafting-v2-contract.ts:89`, `src/shared/reply/ai-reply-provenance.ts:151`, `src/shared/db/schema/reply-ai-provenance-check.ts:4`, `drizzle/0085_reply_drafting_v2_contract.sql:1`       |
| 6 — frame choice/usage/adoption            | `src/contexts/reputation/library/ai-reply-v2-frame.server.ts:21`, `src/contexts/reputation/library/ai-frame-reservation.server.ts:156`, `src/contexts/reputation/replies/ai-suggested-draft-store.server.ts:481` |

## Reply drafting progress and background intent — dark (B2, 2026-10-31)

The authenticated `generateReplySuggestionStreamFn` POST returns a raw streamed
`Response` with NDJSON and private/no-store headers. Installed Start server core
1.169.39 returns a Response body directly with `x-tss-raw`; client core 1.170.34
returns that raw Response without JSON buffering. This avoids another API/auth
boundary. The existing lazily loaded server module imports the new transport so
Start discovers its endpoint; the production build manifest confirms it. The
composer still calls the original server function and has no new UI.

Only v2 sends `stream: true`. Its separate OpenAI request/transport attestation and
`private-beta-global-v3` deployment are compatible technical refreshes under the
unchanged notice. Migration 0086 seeds that deployment's control head only. The
switch-on PR widens the consent-evidence and enablement deployment CHECKs; no
grant is rewritten. Every v1 wire/deployment pin remains unchanged. SSE is bounded
at 1 MiB including ignored events, validated
as UTF-8 across chunk boundaries, and the accumulated JSON text at 16 KiB. The
larger response envelope accounts for SSE event overhead. Terminal usage is
validated through the original usage authority and settled once, including when
output is refused, malformed, truncated, or a browser disconnects. Trailing bad
frames invalidate delivery without discarding terminal usage already received.

Progress is metadata only: admitted/source-read `reading`, dispatched `thinking`,
complete schema-valid/source-valid `answering` sentence numbers, first reply
characters `writing`, validator/lint `checking`, and admitted child `rewording`
ordinal. The ordered JSON-prefix scanner never repairs partial JSON or emits
strings. Unavailable/out-of-order metadata stages are skipped. The final strict
parse, body/language/Google checks, local framing, settlement, freshness and signed
provenance use the existing acceptance path. Its accepted result or the unchanged
governed local template fallback enters `done`; explicit failures use controlled
`refused` reasons. Sequence numbers and
step ordering are browser-stream local, with one bounded rewrite cycle.

`intent: background` uses only background admission, never waits for capacity and
returns `deferred` quietly on the stream when no result is available. Atomic
sliding-minute draft caps of 6 per actor and 30 per Organization protect the
shared analysis lane; a denial consumes no lane capacity or provider call. Explicit
requests retain their interactive lane and actionable refusal codes. An explicit
join of background work that defers before admission starts one deduplicated
interactive successor under the same key; an already admitted generation is joined
without another provider call. Background
eligibility reads current local and Google-observed reply truth, eligible current
source, notice/capability, language, profile and voice. Reply truth is rechecked
before dispatch, rewrite and delivery; it is not inferred from reply revision alone.
The authenticated adapter asks the same tenant/Property execution policy as v1.

Same-key requests join only within an actor's running logical generation. The
request fingerprint binds tenant, Property, Review, source epoch/revision, base
reply revision, tone, concrete language, voice digest, contract and options; late
joins recheck current identity before receiving progress. The durable idempotency
scope includes actor for v2 only, preventing cross-manager key collisions. The
in-flight map retains promises and content-free progress/identity only while work
runs; completion removes the entry. No completed draft/result cache, table or new
content class exists. A browser owns its final result in memory. Cancelling or
aborting its response closes that browser's stream and drops future delivery;
the provider/settlement deadline is independent and the operation continues.
Each stream logs one content-free outcome (done/refused/deferred/cancelled),
contract, intent, duration and rewrite flag; unexpected failures log only error
name/code, with no exception message or draft content.
A later request cannot recover a completed result or cause same-key regeneration.
The two-second timer, session owner and reveal behavior belong to B3.

Re-verified map items 7–8 against origin/main `cf1e33c66` (B1 merged):

| Map item                                                | Current authority                                                                                                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7 — authenticated POST / cancellation                   | `src/contexts/ai/server/reply-suggestion-stream.ts:32`, `src/contexts/ai/server/reply-progress-stream.server.ts:16`                                                                    |
| 7 — safe incremental metadata / bounded provider stream | `src/shared/ai-provider-control/reply-progress-parser.ts:15`, `src/shared/ai-provider-control/bounded-event-stream.ts:2`, `src/shared/ai-provider-control/openai-stream-response.ts:7` |
| 7 — v2-only request attestation / deployment            | `src/shared/ai-provider-profile/ai-openai-stream-profile.ts:32`, `src/shared/reply/profile.ts:25`, `drizzle/0086_reply_drafting_progress.sql:1`                                        |
| 8 — lane / active actor ownership / identity            | `src/contexts/ai/reply/requests.server.ts:20`, `src/contexts/ai/execution/ai-operation-store.adapter.server.ts:854`                                                                    |
| 8 — authoritative local/Google reply eligibility        | `src/contexts/reputation/reviews/unanswered-review.server.ts:11`                                                                                                                       |

## Invariants

1. AI processes only currently eligible Google Review content loaded through the Review public source port plus the exact public Property display name loaded through Portal's narrow Brand authority. Brand image URLs, colors, localized content, Private Portal ratings, feedback, contact details, Inbox notes, manager-internal text, and Guest media never enter AI admission, prompts, outputs, logs, or derived tables.
2. Every operation is fenced by Organization, Property, source epoch, source revision, authorization epoch, capability epoch, policy/profile versions, model/deployment, idempotency key, and lifecycle generation.
3. Consent follows the notice, with explicit per-capability execution compatibility (ADR 0074); recorded runtime/deployment is historical evidence. Authorization is a maximum allowed capability set. A PropertyManager may operate only within the AccountAdmin-authorized set and current Property access; operating a feature never expands authorization.
4. Disable fences new and in-flight work immediately and hides outputs. Erasure purges local derivatives within the policy window while retaining only content-free evidence. Re-enable reuses an output only when every lineage, policy, model, authorization, and freshness fence still matches. An adopted Reply draft is Review-owned, so the control, Authorization and profile transitions withdraw the unedited ones in their own transaction through the AI draft purge (`src/shared/db/ai/ai-draft-purge.ts`; the rule is in the Review context's Model): a Reply nobody confirmed is deleted, and a confirmed one that has not been dispatched is cancelled and emptied while its publication authorization stays as evidence. A Reply whose publication already failed keeps its text, and Review's publish worker withdraws it the same way when a manager tries it again: its read of Google before the claim (an observation of the Review) withdraws it once the ten-minute adoption window has passed, and the claim refuses it when an input changed, claimed before or not.
5. Provider output is advisory. It cannot mutate Inbox status/assignment/escalation, publish a Reply, change Portal behavior, alter a Goal/Metric/Recognition result, or trigger workforce decisions. It starts no notification either, with one exception: an Urgent finding of review analysis v3 raises one content-free alert per review revision (`ai.review_analysis.urgent_detected`, below), and that alert changes nothing about the review (ADR 0031 and ADR 0046, amended 2026-10-30).
6. Reply Drafting is never cached as a generic suggestion detached from the Review revision or Brand Profile version. A manager must explicitly request it, may edit it, and must separately adopt, then Confirm & Publish through the Reply workflow.
7. Review Analysis enrollment is exhaustive for the authorized eligible source population; internal batching controls work size but never becomes a product cap or silently drops older Reviews.
8. Missing, stale, or unreadable data returns `preparing`/unavailable evidence rather than zero. Coverage-incomplete Property insight aggregates may expose exact applied results only with an explicit provisional marker and coverage counts; period comparisons remain absent until both windows are complete.
9. No source content or credential is stored in Redis, queues, events, telemetry, operation identifiers, or subject references. Durable facts are identifier-only and protected subjects use audience-separated HMAC references.
10. Provider work is cell-local and permit-bound. A provider outage, denied route, quota ambiguity, Redis/control outage, or authorization uncertainty fails closed without direct-network fallback.
11. The enrollment safety ceiling is a pause, not a population limit. No replay becomes actionable until the governed operator command records exact-fence, ticket-digest, operator, and correlation evidence. That command cannot change consent, select a subset, start work, or activate provider execution.
12. Raw provider requests/responses, prompts, private data, tokens, and unredacted errors are prohibited from database, Redis, job payload, log, and evidence artifacts.

## Verification

Unit tests stay beside admission, lineage, lifecycle, enrollment, drafting,
worker, server, and public-boundary subjects. PostgreSQL integration tests cover
transactional fences, replay, erasure, lifecycle, aggregate coverage and export behavior.

The context contains substantial control, admission, lifecycle, analysis, drafting, aggregate, and schedule infrastructure. That does not mean every beta capability is release-ready. The comprehensive program status ledger is the completion authority; live provider/cell drills, full product-facing enrollment progress, and deployed lifecycle/recovery evidence remain required until their packages are evidence-complete.

The unconditional recurring enrollment sweep is registered, catalogued, and scheduled through the shared operational authority; deployed scheduler/runtime observation remains release evidence rather than a local-code claim. A broader manager-facing analyzed/candidate/excluded/failed and Verified Through surface remains a product gap. Deployed scheduler/runtime observations remain release evidence, not a local-code claim. Reply Draft cross-context deletion proof, provider-side deletion evidence where applicable, and deployed recovery evidence remain release gates.

The first-enablement Review Analysis enrollment replay and the sweep's reopen pass are the only producers of `ai.review_analysis.backfill_requested`; a reopened review's event is correlated to the operation it replaces, never to an enrollment. Migration 0157 adds the fixed whole-snapshot safety pause, assisted-approval evidence, readiness counts, and `ops:ai-approve-enrollment`; a broader manager-facing analyzed/candidate/excluded/failed and Verified Through surface remains a product gap.

## Text-free draft measurement — live (B3a, 2026-10-31)

`reply/measurement.server.ts` observes both served contracts, once per
logical root request; the separately admitted rewrite remains a provider attempt.
The content-free recorder is `shared/db/ai/draft-generation-measurement.ts`.
Generation rows and Reply revision links are tenant-exportable and cascade from
operation metadata through a separate operation reference. Only Organization purge,
Property deletion and disabling or revoking Reply Drafting consent erase them.
Profile, binding, Review revisions and execution controls retain measurement metadata.
They grant no authorization and are never evidence of AI authorship.

Map item 10 was re-verified on stacked base `2add7d844`: adoption is at
`ai-suggested-draft-store.server.ts:378–513` (binary receipt 495–511); first save is at
`reply-repository.server.ts:580–597`; provenance clearing remains
`../reputation/replies/store.server.ts` and `reply-set-clause.server.ts:30–47`; submission is
`reply-operations.server.ts:529–568`; confirmed observation is
`google-reply-observation-store.server.ts:510–565`. The map itself starts item 10 at
line 383. Those are base references; this change adds measurement alongside them.

Other map-10 base references: the adoption columns in `ai.schema.ts` are now
271–276 (the map's 263–269 is stale), with their CHECK at 375; Reply AI fields
start at `review.schema.ts:836`, authorship CHECK at 919, and the provenance CHECK
is delegated at 932 to `reply-ai-provenance-check.ts:26`. Browser dismiss/adopt
start at `replies/ui/use-reply-suggestion.ts:251/256`, composer adoption/Undo/submit at
`replies/ui/use-reply-composer.ts:185/237/294`, and save/submit callbacks at
`use-reply-actions.ts:199/214`. The first-save clearing rule remains
`reply-ai-text.ts:65` and the write guard at `../reputation/replies/store.server.ts`.

## Reply drafting v2 release — PR-B3b (pending owner deployment approval)

The B1/B2 sections above record the earlier dark stages. The served selection now
uses `reply-suggestion-v2`, `reply-drafting-runtime-v2`, and `private-beta-global-v3`.
`merchant-ai-notice-2026-11-01.v1` alone is in force. Its material-change scope is
`reply_drafting`; renewal preserves analysis/trends epochs and the analysis watermark.
Migration 0088 expands historical notice/deployment CHECKs and replaces the SQL notice
change catalogue; it rewrites no grants. `mapSnapshot` reads the v3 deployment.

The first admitted `reading` event carries only the local frame's prefix/suffix and
an ephemeral SHA-256 digest of the exact original review text. Sentence highlighting
requires that digest to match the original on screen. No review text is streamed as
progress. The accepted result carries the actual frame (a duplicate thank-you closing
may have been omitted), so Shorter counts body words only. Adoption stores two numeric frame lengths in the existing Reply voice-choice metadata.
Saved body boundaries therefore survive voice changes without duplicating any text;
historical rows can be reconstructed from their choices when the voice still matches,
without reserving or rotating a frame.

The detail owns dwell, cancellation, request keys, variation and held results above
conditional editors. Hidden work has no UI/error/save/adoption side effects. Explicit
intent wins over the dwell timer. Deferred background work may take an interactive
successor only when requested; busy retries retain key/options/variation. Expired
results are evicted. Stop closes browser delivery; provider accounting finishes once.
Serving languages are selected on one line in `REPLY_DRAFTING_V2_SERVED_LANGUAGES`,
separately from the immutable language contract/history catalogue.

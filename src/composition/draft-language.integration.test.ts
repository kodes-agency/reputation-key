// The labels and writer bodies are fixed examples. This exercises the language
// checks and property choices through delivery, never provider accuracy.
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { committedDrafts } from '#/contexts/ai/reply/draft-database.test-fixtures'
import type { DraftScenario } from '#/contexts/ai/reply/draft-channels.test-fixtures'
import { replica, acceptance } from '#/contexts/ai/reply/draft-handoff.test-fixtures'
import { createCld3ReplyLanguageDetector } from '#/shared/ai-reply-language-verifier'
import { exhaustedWriter } from '#/shared/ai-provider-control/reply-stages.test-fixtures'
import caseTemplates from '#/shared/reply-library/case-templates-v1.json'
import {
  replyScenarioVoices,
  aiDraftMeasurements,
  properties,
  replyVoiceDetails,
} from '#/shared/db/schema'
import { propertyReplyVoices } from '#/shared/db/schema/reply-library.schema'
import { recordDraftWriterGeneration } from '#/shared/db/ai/draft-generation-measurement'
import { readDraftMeasurementReport } from '#/shared/db/ai/draft-measurement-report'
import examples from '#/shared/reply/reply-drafting-v3-examples.json'
import {
  WRITTEN_SCENARIOS,
  type WrittenScenario,
  type ReplyScenarioDecision,
} from '#/shared/reply/reply-scenario'

type Language = keyof typeof examples
type Format = 'manager' | 'body'
function decisionFor(scenario: WrittenScenario, tag: Language): ReplyScenarioDecision {
  const hasBoth = scenario === 'mixed' || scenario === 'praise_with_issue'
  // The Spanish mixed example expresses both points in one sentence.
  const problem = hasBoth && !(scenario === 'mixed' && tag === 'es-Latn') ? [2] : [1]
  return {
    case: scenario,
    primary: problem,
    primaryTopic: null,
    secondary: hasBoth ? [{ refs: [1], kind: 'praise', topic: null }] : [],
    pointCoverage: 'complete',
    seriousRefs: scenario === 'serious' ? [1] : [],
    disputeRefs: scenario === 'money' ? [1] : [],
    praiseRefs: hasBoth || scenario === 'praise' ? [1] : [],
    problemRefs: hasBoth || scenario === 'complaint' ? problem : [],
    uncertainty: scenario === 'unclear' ? 'ordinary_ambiguity' : 'clear',
    avoidSpans: [],
  }
}

const voices = {
  'en-Latn': {
    conversational:
      "It's great to hear you're riding comfortably now! We're glad we could walk you through each step of the fitting.",
    formal:
      'Thank you for mentioning how we explained each step of the bicycle fitting. We are pleased that you now ride in comfort.',
  },
  'es-Latn': {
    conversational:
      '¡Nos alegra saber que ahora pedalea a gusto! Gracias por mencionar cómo le explicamos cada paso del ajuste de la bici.',
    formal:
      'Le agradecemos que destaque la explicación de cada paso del ajuste de su bicicleta. Nos complace saber que ahora pedalea con comodidad.',
  },
  'bg-Cyrl': {
    conversational:
      'Много се радваме, че вече Ви е удобно на колелото! Благодарим Ви, че споменахте как обяснихме всяка стъпка от настройката.',
    formal:
      'Благодарим Ви, че отбелязахте как сме обяснили всяка стъпка от настройката на велосипеда. Радваме се, че вече карате удобно.',
  },
} as const
const manager = {
  'en-Latn': { name: 'Marta Blake', title: 'General Manager' },
  'es-Latn': { name: 'Marta Blake', title: 'directora general' },
  'bg-Cyrl': { name: 'Марта Блейк', title: 'управител' },
} as const
const privatePart =
  /Marta Blake|General Manager|directora general|Марта Блейк|управител|desk@example|signerDigest|entryRevision/iu
async function confirmForms(t: DraftScenario) {
  await t.db
    .update(replyVoiceDetails)
    .set({
      forms: { all: manager['en-Latn'], ...manager },
      revision: 2,
      confirmedAt: t.f.nowDate(),
    })
    .where(eq(replyVoiceDetails.id, t.source.signer))
}

async function property(
  t: DraftScenario,
  scenario: WrittenScenario,
  format: Format,
  choice?: { opening: string; order: string | null },
) {
  const omit = { action: 'omit' } as const
  const local = format === 'manager'
  if (local) await confirmForms(t)
  await t.db
    .delete(replyScenarioVoices)
    .where(eq(replyScenarioVoices.propertyId, t.f.property))
  await t.db.insert(replyScenarioVoices).values({
    organizationId: t.f.org,
    propertyId: t.f.property,
    scenario,
    topic: 'base',
    language: 'all',
    signerId: local ? t.source.signer : null,
    contactId: local ? t.source.contact : null,
    settings: {
      register: local ? 'formal' : 'neutral',
      ...(choice && { opening: choice.opening }),
      ...(choice?.order && { order: choice.order }),
      greeting: omit,
      closing: omit,
      useFirstName: false,
      ...(local ? {} : { signature: omit, contact: omit }),
    },
  })
}
const formats = (name: WrittenScenario): Format[] =>
  name === 'money'
    ? ['body', 'manager']
    : name === 'serious' || name === 'complaint'
      ? ['manager']
      : ['body']
const cases = (['en-Latn', 'es-Latn', 'bg-Cyrl'] as const).flatMap((tag) =>
  WRITTEN_SCENARIOS.flatMap((name) =>
    formats(name).map((format) => ({ name, tag, format })),
  ),
)
// The first illustration must work without explicitly setting an opening
// or order. The others exercise the alternative choices saved by an admin.
const draftableCases = cases.filter(({ name }) => name !== 'serious')
const writerCases = draftableCases.flatMap((c) =>
  examples[c.tag][c.name].replies.map((reply, index) => ({
    ...c,
    ...reply,
    defaults: index === 0,
  })),
)

describe.sequential('written replies at five stars across the supported languages', () => {
  const setup = committedDrafts()
  it('classifies a new action once and never turns a language or case choice into a retry', async () => {
    const { guest: text, replies } = examples['en-Latn'].mixed
    const english = replies[0]!.body
    const spanish = examples['es-Latn'].mixed.replies[0]!.body
    const decision = decisionFor('mixed', 'en-Latn')
    const englishBody = { replyText: english, languageCode: 'en-Latn', mainPoint: [2] }
    const t = await setup(
      [
        decision,
        englishBody,
        decision,
        { ...englishBody, replyText: replies[1]!.body },
        decision,
        { replyText: spanish, languageCode: 'es-Latn', mainPoint: [2] },
        decision,
        englishBody,
        decision,
        englishBody,
      ],
      { text, detector },
    )
    try {
      t.measure.mockImplementation((input) => recordDraftWriterGeneration(t.db, input))
      await property(t, 'mixed', 'body')
      await t.db
        .update(properties)
        .set({ defaultReplyLanguage: 'es-Latn' })
        .where(eq(properties.id, t.f.property))
      const request = await t.read()
      const first = await t.api.ordinary(request, t.actor)
      expect(first).toMatchObject({
        status: 'writer_preview',
        scenario: 'mixed',
        languageTag: 'en-Latn',
        overrides: expect.arrayContaining(['praise_with_issue']),
      })
      const generations = () =>
        t.db
          .select()
          .from(aiDraftMeasurements)
          .where(eq(aiDraftMeasurements.propertyId, t.f.property))
      expect(await generations()).toHaveLength(1)
      let calls = 2
      const actions = [
        { trigger: 'override', override: 'praise_with_issue' },
        {
          trigger: 'language',
          target: { kind: 'property_default' },
          targetTag: 'es-Latn',
        },
        { trigger: 'try_again' },
        { trigger: 'tone', tone: 'friendly' },
      ] as const
      for (const change of actions) {
        const next = { ...(await t.read()), ...change }
        expect(t.sent).toHaveLength(calls)
        const preview = await t.api.ordinary(next, t.actor)
        expect(preview).toMatchObject({
          status: 'writer_preview',
          scenario: change.trigger === 'override' ? 'praise_with_issue' : 'mixed',
          languageTag: change.trigger === 'language' ? 'es-Latn' : 'en-Latn',
        })
        calls += 2
        expect(t.sent).toHaveLength(calls)
        await t.api.ordinary(next, t.actor)
        expect(t.sent).toHaveLength(calls)
        const rows = await generations()
        expect(rows).toHaveLength(calls / 2)
        const trigger =
          change.trigger === 'override' || change.trigger === 'language'
            ? 'draft'
            : change.trigger
        expect(rows.find((r) => r.requestKey === next.requestKey)).toMatchObject({
          intent: 'explicit',
          trigger,
          draftPressed: trigger === 'draft',
          tryAgainPressed: trigger === 'try_again',
          tonePressed: trigger === 'tone',
          shorterPressed: false,
          providerAttempts: 1,
          outcome: 'ready',
        })
      }
      expect(
        await readDraftMeasurementReport(t.db, { propertyId: t.f.property }),
      ).toMatchObject({
        totals: 5,
        buttons: { draft: 3, shorter: 0, try_again: 1, tone: 1 },
        v3Operations: { requests: 5, knownCharges: 10, unresolved: 0 },
      })
    } finally {
      await t.close()
    }
  })
  let detector: Awaited<ReturnType<typeof createCld3ReplyLanguageDetector>>
  beforeAll(async () => {
    detector = await createCld3ReplyLanguageDetector()
  })
  afterAll(() => detector?.dispose())
  it.each(
    (['en-Latn', 'es-Latn', 'bg-Cyrl'] as const).flatMap((tag) =>
      (['conversational', 'formal'] as const).map((register) => ({ tag, register })),
    ),
  )(
    'delivers the same $tag praise in a $register property voice',
    async ({ tag, register }) => {
      const text = examples[tag].praise.guest
      const body = voices[tag][register]
      const decision = decisionFor('praise', tag)
      const t = await setup(
        [decision, { mainPoint: decision.primary, languageCode: tag, replyText: body }],
        { text, detector, languageCode: tag, rating: 5 },
      )
      try {
        const formal = register === 'formal'
        const omit = { action: 'omit' } as const
        await confirmForms(t)
        const signOff = {
          'en-Latn': 'Kind regards,',
          'es-Latn': 'Saludos cordiales,',
          'bg-Cyrl': 'С уважение,',
        }[tag]
        await t.db
          .update(propertyReplyVoices)
          .set({
            version: 2,
            ...(formal
              ? { localized: { [tag]: { signOffWords: { positive: [signOff] } } } }
              : {
                  overriddenFields: ['emojiSet', 'emojiMode'],
                  emojiSet: ['💛'],
                  emojiMode: 'positive',
                }),
          })
          .where(eq(propertyReplyVoices.propertyId, t.f.property))
        await t.db.insert(replyScenarioVoices).values({
          organizationId: t.f.org,
          propertyId: t.f.property,
          scenario: 'praise',
          topic: 'base',
          language: 'all',
          signerId: formal ? t.source.signer : null,
          settings: {
            register,
            contact: omit,
            closing: omit,
            useFirstName: false,
            greeting: formal ? { action: 'use', value: 'dear' } : omit,
            emojiMode: formal ? 'off' : 'positive',
            opening: formal ? 'thanks' : 'acknowledgement',
            ...(!formal ? { signature: omit } : {}),
          },
        })
        const request = await t.read()
        const preview = await t.api.ordinary(request, t.actor)
        expect(preview).toMatchObject({
          status: 'writer_preview',
          scenario: 'praise',
          languageTag: tag,
        })
        if (preview.status !== 'writer_preview') throw Error('Missing praise preview')
        expect(t.sent).toHaveLength(2)
        expect(t.sent.join('')).not.toMatch(privatePart)
        const payload = JSON.parse(JSON.parse(t.sent[1]!).input[1].content)
        expect(payload.style).toMatchObject({
          register,
          opening: formal ? 'thanks' : 'acknowledgement',
        })
        if (formal) {
          expect(preview.text).toContain('\n\n' + body + '\n\n')
          expect(preview.text).toContain(
            signOff + '\n' + manager[tag].name + ', ' + manager[tag].title,
          )
          expect(preview.text).not.toMatch(/\p{Extended_Pictographic}/u)
        } else {
          expect(preview.text).toBe(body + ' 💛')
          expect(preview.text).not.toMatch(privatePart)
          expect(preview.text).not.toContain('\n')
        }
        const b = await replica(t)
        try {
          const saved = await b.api.command(acceptance(request, preview), t.actor)
          expect(saved).toMatchObject({
            status: 'saved',
            reply: { origin: 'provider', text: preview.text, stateRevision: 1 },
          })
          const [row] = await b.saved()
          expect(row?.text).toBe(preview.text)
          if (formal) expect(row?.detailBlocks).toHaveLength(1)
          else expect(row?.detailBlocks).toBeNull()
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )
  it.each(cases.filter(({ name }) => name === 'serious'))(
    'leaves a serious $tag review to the manager before spending a writer call',
    async ({ name, tag, format }) => {
      const t = await setup([decisionFor(name, tag)], {
        text: examples[tag][name].guest,
        detector,
        languageCode: tag,
        rating: 5,
      })
      try {
        await property(t, name, format)
        const request = await t.read()
        expect(await t.api.ordinary(request, t.actor)).toMatchObject({
          status: 'unavailable',
        })
        expect(t.sent).toHaveLength(1)
        expect(t.measure).not.toHaveBeenCalled()
      } finally {
        await t.close()
      }
    },
  )
  it.each(draftableCases)(
    'requires an explicit choice after a failed $tag $name writer with $format',
    async ({ name, tag, format }) => {
      const text = examples[tag][name].guest
      const body = caseTemplates.templates.find((entry) => entry.case === name)?.text[tag]
        .text
      if (!text || !body) throw Error('Missing local example')
      const t = await setup([decisionFor(name, tag), exhaustedWriter], {
        text,
        detector,
        languageCode: tag,
        rating: 5,
      })
      try {
        await property(t, name, format)
        const request = await t.read()
        const offer = await t.api.ordinary(request, t.actor)
        expect(offer).toMatchObject({ status: 'control', state: 'template_available' })
        expect(offer).not.toHaveProperty('text')
        const b = await replica(t)
        try {
          expect(await b.saved()).toEqual([])
          const preview = await t.api.ordinary(
            { ...request, kind: 'choose_template', position: 0 },
            t.actor,
          )
          expect(preview).toMatchObject({
            status: 'local_preview',
            reason: 'explicit_template',
            scenario: name,
            languageTag: tag,
          })
          if (preview.status !== 'local_preview') throw Error('Missing chosen template')
          expect(preview.text.split('\n')[0]).toBe(body)
          if (format === 'manager') {
            expect(preview.text.split('desk@example.test')).toHaveLength(2)
            expect(preview.text.split(manager[tag].name)).toHaveLength(2)
            expect(preview.text).toContain(manager[tag].title)
          } else expect(preview.text).toBe(body)
          expect(await b.saved()).toEqual([])
          const saved = await b.api.command(acceptance(request, preview), t.actor)
          expect(saved).toMatchObject({
            status: 'saved',
            reply: {
              origin: 'local',
              aiGenerated: false,
              text: preview.text,
              replyLanguageTag: tag,
            },
          })
          const [row] = await b.saved()
          expect(row?.text).toBe(preview.text)
          expect(t.sent).toHaveLength(2)
          expect(t.sent.join('')).not.toMatch(privatePart)
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )
  it.each(writerCases)(
    'checks, displays and accepts $tag $name with $format, $opening and $order',
    async ({ name, tag, format, opening, order, defaults, body: replyText }) => {
      const text = examples[tag][name].guest
      if (!text || !replyText) throw Error('Missing example')
      const decision = decisionFor(name, tag)
      const t = await setup(
        [decision, { mainPoint: decision.primary, languageCode: tag, replyText }],
        { text, detector, languageCode: tag, rating: 5 },
      )
      try {
        await property(t, name, format, defaults ? undefined : { opening, order })
        const request = await t.read()
        const preview = await t.api.ordinary(request, t.actor)
        expect(preview).toMatchObject({
          status: 'writer_preview',
          scenario: name,
          languageTag: tag,
        })
        if (preview.status !== 'writer_preview') throw Error('No checked writer')
        expect(t.sent).toHaveLength(2)
        const writer = JSON.parse(t.sent[1]!).input
        expect(JSON.parse(writer[1].content).style).toMatchObject({ opening, order })
        expect(writer[0].content.endsWith('\nBody: ' + replyText)).toBe(true)
        expect(t.sent.join('')).not.toMatch(privatePart)
        expect(t.measure).toHaveBeenCalledOnce()
        if (format === 'manager') {
          expect(preview.text.startsWith(replyText)).toBe(true)
          expect(preview.text.split('desk@example.test')).toHaveLength(2)
          expect(preview.text.split(manager[tag].name)).toHaveLength(2)
          expect(preview.text).toContain(manager[tag].title)
          expect(preview.text).not.toMatch(/💛|😊|🎉/u)
        } else expect(preview.text).toBe(replyText)
        const b = await replica(t)
        try {
          const command = acceptance(request, preview)
          const saved = await b.api.command(command, t.actor)
          expect(saved).toMatchObject({
            status: 'saved',
            reply: {
              origin: 'provider',
              text: preview.text,
              replyLanguageTag: tag,
              stateRevision: 1,
            },
          })
          expect(await b.api.command(command, t.actor)).toMatchObject({
            status: 'saved',
            reply: { text: preview.text, stateRevision: 1 },
          })
          const [row] = await b.saved()
          if (format === 'manager') expect(row?.detailBlocks).toHaveLength(2)
          else expect(row?.detailBlocks).toBeNull()
          expect((await t.rows()).map((r) => r.draftStage).sort()).toEqual([
            'classify',
            'write',
          ])
        } finally {
          await b.close()
        }
      } finally {
        await t.close()
      }
    },
  )
})

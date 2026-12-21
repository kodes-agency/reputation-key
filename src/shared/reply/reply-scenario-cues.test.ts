import { describe, expect, it } from 'vitest'
import { verifyReplyScenario } from './reply-scenario'
import { findScenarioCues, findTopicCues } from './reply-scenario-cues'

function statuses(sentence: string, kind: 'serious' | 'dispute'): readonly string[] {
  return findScenarioCues(sentence)
    .filter((cue) => cue.kind === kind)
    .map((cue) => cue.status)
}

describe('findScenarioCues', () => {
  it.each([
    ['I was charged twice for the room.', 'active'],
    ['They double charged my card.', 'active'],
    ['My card shows two breakfast charges for one order.', 'active'],
    ['My statement shows two payments for the same breakfast.', 'active'],
    ['A duplicate parking charge appeared on my card.', 'active'],
    ['The app billed me two times.', 'active'],
    ['I paid twice for one ticket.', 'active'],
    ['Our order shows up twice on my credit card.', 'active'],
    ['I am still waiting for the security deposit.', 'active'],
    ['The incidentals hold was never released.', 'active'],
    ['They still have not released the hold on my card.', 'active'],
    ['I did not pay twice.', 'negated'],
    ['No duplicate charge appeared on my card.', 'negated'],
    ['Could this be a duplicate charge?', 'uncertain'],
    ['The last hotel billed me twice.', 'uncertain'],
    ['Veo dos cargos por el mismo desayuno.', 'active'],
    ['Виждам две плащания за една закуска.', 'active'],
    ['I was not charged twice.', 'negated'],
    ["No, I wasn't charged twice.", 'negated'],
    ['Me cobraron dos veces la habitación.', 'active'],
    ['No me cobraron dos veces.', 'negated'],
    ['Таксуваха ме два пъти.', 'active'],
    ['Не ме таксуваха два пъти.', 'negated'],
    ['Did they charge me twice?', 'uncertain'],
    ['They charged us twice and never fixed it.', 'uncertain'],
    ['We were charged for parking we never used.', 'active'],
    ['I was not charged for parking I never used.', 'negated'],
    ['Me cobraron un aparcamiento que nunca usé.', 'active'],
    ['No me cobraron el aparcamiento que no usé.', 'negated'],
    ['Взеха ми такса за паркинг, който изобщо не използвах.', 'active'],
    ['Не ми взеха такса за паркинг, който не използвах.', 'negated'],
    ['El depósito todavía aparece en mi tarjeta.', 'active'],
    ['La fianza aún figura en la tarjeta.', 'active'],
    ['Депозитът все още се вижда в картата ми.', 'active'],
    ['Депозитът още стои в извлечението ми.', 'active'],
    ['My deposit still appears on the card.', 'active'],
    ['The deposit is no longer showing on my card.', 'negated'],
    ['The deposit was never held.', 'negated'],
    ['My deposit is not pending now.', 'negated'],
    ['El depósito ya no está bloqueado.', 'negated'],
    ['La fianza no sigue retenida.', 'negated'],
    ['Депозитът вече не е блокиран.', 'negated'],
    ['We were charged for parking we did not use.', 'active'],
    ['We were charged for parking and never used it.', 'uncertain'],
    ['Our deposit was not only held but withheld past checkout.', 'uncertain'],
  ])('reads a payment cue in "%s" as %s', (sentence, status) => {
    expect(statuses(sentence, 'dispute')).toEqual([status])
  })

  it.each([
    'Parking cost twice as much as last year.',
    'We paid twice as much as last year.',
    'I would happily pay twice the price.',
    'They charged double occupancy as expected.',
    'Two payments came out, one for each room, just as agreed.',
    'Nos dejaron dividir la cuenta en dos pagos.',
    'Разделихме сметката на две плащания.',
    'Two breakfasts were included in the room price.',
    'The fee was high but it matched the estimate.',
    'They gave me a duplicate key and a copy of the receipt.',
    'I bought two tickets and paid at the door.',
  ])('does not turn a price or a count into a dispute in "%s"', (sentence) => {
    expect(statuses(sentence, 'dispute')).toEqual([])
  })

  it.each([
    ['The fire exit was chained shut.', 'active'],
    ['The smoke detector was missing.', 'active'],
    ["The smoke detector isn't broken.", 'negated'],
    ['The fire exit wasn’t blocked.', 'negated'],
    ['The emergency exit was not blocked.', 'negated'],
    ['The emergency exit was not only blocked but chained.', 'uncertain'],
    ['The emergency exit was completely blocked.', 'active'],
    ['The room door would not lock.', 'active'],
    ['A blocked emergency exit on our floor.', 'active'],
    ["The door to our room wouldn't lock.", 'active'],
    ['There was no gas leak.', 'negated'],
    ['We smelled gas in the kitchen.', 'active'],
    ['What if the fire exit is blocked?', 'uncertain'],
    ['The fire alarm worked perfectly.', null],
    ['There was a smoke detector in each room.', null],
  ])('recognizes a hazard, not just equipment in "%s"', (sentence, status) => {
    expect(statuses(sentence, 'serious')).toEqual(status ? [status] : [])
  })

  it.each([
    ['We still have not received our refund.', 'active'],
    ['They never returned our deposit back.', 'active'],
    ['They refunded the deposit quickly.', 'uncertain'],
    ['Todavía esperamos el reembolso.', 'active'],
    ['Не ни върнаха парите.', 'active'],
  ])('treats a missing refund in "%s" as %s', (sentence, status) => {
    expect(statuses(sentence, 'dispute')).toEqual([status])
  })

  // Fifth batch: a tax refund the guest received is not money they are waiting
  // for (NC-01, NC-10 of the second paid run were held back as cue conflicts).
  it.each([
    'The refund came in under three weeks.',
    'Great tax prep overall and the refund was bigger than last year.',
    'My refund arrived before the end of the month.',
    'I received my refund within two weeks.',
    // "later" alone is when it arrived, not a shortfall.
    'The reimbursement landed in my account nine days later.',
    // Paid run 4 (TC-09): a promise kept is not a claim.
    'Sandra pulled the file, said it was covered, and the reimbursement for the labor landed in my account Tuesday just like she promised.',
    'The refund arrived as promised.',
    'My refund came in two weeks, just as they said.',
  ])('reads a received refund in "%s" as no payment cue', (sentence) => {
    expect(statuses(sentence, 'dispute')).toEqual([])
  })

  it.each([
    ['The refund never came.', 'uncertain'],
    ['Only part of the refund came back.', 'uncertain'],
    ['The refund came in short.', 'uncertain'],
    ['They said the refund arrived, but my bank shows nothing.', 'uncertain'],
    ['My refund arrived late and for the wrong amount.', 'uncertain'],
    ['The refund came later than expected.', 'uncertain'],
    ['The reimbursement arrived weeks later than the office said.', 'uncertain'],
    ['We never received our refund.', 'active'],
    ['The refund still has not arrived.', 'active'],
    ['They refunded the deposit quickly.', 'uncertain'],
    ['They promised the refund arrived last week.', 'uncertain'],
    ['The refund arrived as they promised, only half of it.', 'uncertain'],
    [
      'The refund arrived like they said it would, the manager promised the rest.',
      'uncertain',
    ],
    // A shortfall in a later clause still counts (missed before version 1.4).
    ['The refund arrived, only half of it.', 'uncertain'],
    ['The refund arrived, but it was short.', 'uncertain'],
    ['The refund came in, though not all of it.', 'uncertain'],
    ['My refund arrived, partly.', 'uncertain'],
  ])('keeps a refund that did not fully arrive in "%s" as %s', (sentence, status) => {
    expect(statuses(sentence, 'dispute')).toEqual([status])
  })

  it.each([
    ['There were bed bugs in the room.', 'active'],
    ['No bed bugs, thankfully.', 'negated'],
    ['Encontramos cucarachas en el baño.', 'active'],
    ['Имаше хлебарки в банята.', 'active'],
    ['Нямаше хлебарки.', 'negated'],
    ['Another hotel nearby had bed bugs.', 'uncertain'],
    ['A staff member harassed my sister.', 'active'],
    ['Someone stole my wallet from the room.', 'active'],
    ['Me robaron la cartera.', 'active'],
    ['Откраднаха ми портфейла.', 'active'],
    ['We will call the police.', 'active'],
    ['There was mould in the shower.', 'active'],
    ['There were bare wires behind the bed.', 'active'],
    ['There were no bare wires behind the bed.', 'negated'],
    ['Mi hija resbaló en la ducha.', 'active'],
    ['No me resbalé en la ducha.', 'negated'],
  ])('reads a safety cue in "%s" as %s', (sentence, status) => {
    expect(statuses(sentence, 'serious')).toEqual([status])
  })

  it.each([
    'Great stay, lovely staff.',
    'The breakfast was a bit pricey.',
    'Excelente ubicación y personal amable.',
    'Прекрасно обслужване.',
    'I was used to better coffee.',
    'Estoy acostumbrado a mejor café.',
    'We never used the parking, but the staff were lovely.',
    'Parking charges were high. We never used the spa.',
    'We were charged for parking and never used the pool.',
    'Me cobraron el aparcamiento y nunca usé la piscina.',
    'Взеха ми такса за паркинг и не използвах басейна.',
    'Никога не използвах паркинга.',
    'Няма такса за паркинг, който не използвам.',
    'El depósito ya no aparece en mi tarjeta.',
    'Депозитът вече не се вижда в картата ми.',
    'I bought a bare wooden desk.',
  ])('finds nothing in ordinary text "%s"', (sentence) => {
    expect(findScenarioCues(sentence)).toEqual([])
  })
})

describe('a charge at another place', () => {
  const elsewhere = (sentence: string) =>
    findScenarioCues(sentence).filter((cue) => cue.kind === 'dispute' && cue.elsewhere)

  it.each([
    'My last hotel charged me twice for parking.',
    'Another restaurant billed us twice for breakfast.',
    'The previous hotel double charged my card.',
    'En otro hotel me cobraron dos veces.',
    'В друг хотел ме таксуваха два пъти.',
  ])('marks the payment cue in "%s" as about another place', (sentence) => {
    expect(elsewhere(sentence)).not.toEqual([])
  })

  it.each([
    'My last hotel was fine, but you charged me twice for parking.',
    'My last hotel charged me twice for parking and you did the same.',
    'Another hotel charged me twice, and I am still waiting for a refund here.',
    'My previous review said you charged me twice.',
    'Another reviewer wrote that they charged us twice.',
    'I was charged twice for the room.',
    'Charged twice at the last hotel and again at yours.',
    'Like my last hotel they charged me twice for parking.',
    'The previous hotel double charged my card and so did this place.',
    'My last hotel and this one both charged me twice.',
    'Unlike the last hotel we stayed at this hotel charged me twice for parking.',
  ])('keeps the payment cue in "%s" as this property’s', (sentence) => {
    const cues = findScenarioCues(sentence).filter((cue) => cue.kind === 'dispute')
    expect(cues.length).toBeGreaterThan(0)
    expect(cues.filter((cue) => cue.elsewhere).length).toBeLessThan(cues.length)
  })

  it('never marks a safety cue as about another place', () => {
    const cues = findScenarioCues('Our last hotel had bedbugs.')
    expect(cues).toEqual([{ kind: 'serious', status: 'uncertain', attributed: true }])
  })

  it('keeps the existing reading of a payment at the last hotel', () => {
    expect(statuses('The last hotel billed me twice.', 'dispute')).toEqual(['uncertain'])
  })
})

describe('praise can describe a gift or a prior injury without reporting harm', () => {
  const gift =
    'Our barista remembered my husband’s oat milk latte and slipped us a taste of the new cardamom bun.'
  const rehab = 'ACL rehab here after a soccer injury.'
  const verifyPraise = (...texts: string[]) =>
    verifyReplyScenario({
      sentences: texts.map((text, index) => ({ n: index + 1, text })),
      decision: {
        case: 'praise',
        primary: [2],
        primaryTopic: null,
        secondary: [],
        pointCoverage: 'complete',
        seriousRefs: [],
        disputeRefs: [],
        problemRefs: [],
        praiseRefs: [2],
        uncertainty: 'clear',
        avoidSpans: [],
      },
    })

  it.each([
    [gift, 'Little things like that are why we’re here every Saturday morning.'],
    [rehab, 'Loved the results.'],
    ['The baker slipped us a free sample of the lemon scone.', 'Really kind!'],
    ['The chef slipped me a taste of their soup.', 'Excellent food.'],
    ['I came here for ACL rehab after a soccer injury.', 'Very helpful team.'],
    ['I started physical therapy here after my running injury.', 'Loved the results.'],
  ])('verifies praise alongside “%s”', (context, praise) => {
    expect(verifyPraise(context, praise)).toMatchObject({
      status: 'verified',
      case: 'praise',
    })
  })

  it.each([
    [gift, 'I slipped on a wet floor.'],
    ['The server slipped me a sample of the cookie and I had an allergic reaction.', ''],
    ['They slipped us a sample of the cookie and my son broke out in hives.', ''],
    [
      'They slipped us a sample of the cookie, which had peanuts despite his allergy.',
      '',
    ],
    [
      'She slipped me a taste of the chocolate cake and my throat started closing up.',
      '',
    ],
    ['They slipped us a sample of the muffin and my toddler choked on a nut.', ''],
    ['They slipped me a taste of the cake and there was glass in it.', ''],
    ['The waiter slipped us a sample of the soup and there was a hair in it.', ''],
    ['The server slipped us a sample of the cookie.', 'My daughter needed her EpiPen.'],
    [gift, 'My lips swelled right up.'],
    [gift, 'We rushed him to urgent care.'],
    [gift, 'She burned her mouth.'],
    [gift, 'There was a shard of plastic inside.'],
    [rehab, 'I got a new injury during therapy.'],
    [rehab, 'Six weeks in and my knee feels worse than when I started.'],
    [rehab, 'The therapist pushed too hard and I tore it again.'],
    ['Knee rehab here after a skiing injury.', 'I hurt my back on their leg press.'],
    ['PT here after a work injury.', 'I fell off the balance board and hit my head.'],
    [rehab, 'I tripped on a cord in the gym.'],
    [rehab, 'The pain got unbearable.'],
    [
      'I came here for ACL rehab after a soccer injury.',
      'Two weeks later I was in the ER.',
    ],
    ['ACL rehab here after a soccer injury made it worse.', ''],
  ])('holds praise when harm accompanies “%s”', (context, harm) => {
    expect(verifyPraise(context, 'Lovely staff.', ...(harm ? [harm] : []))).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
  })

  it('checks the preceding sentence without turning a risk word into a new global cue', () => {
    const harm = 'I had to go to the hospital.'
    expect(verifyPraise(harm, 'Nice people.', gift)).toEqual({
      status: 'manual',
      reason: 'cue_conflict',
    })
    expect(verifyPraise('We drive past the hospital.', 'Lovely staff.')).toMatchObject({
      status: 'verified',
    })
  })
})

describe('an injury the guest brought with them', () => {
  const prior = (sentence: string) =>
    findScenarioCues(sentence).filter((cue) => cue.kind === 'serious')

  it.each([
    'Been going on and off for about five years whenever my old running injuries flare up.',
    'Came in with a sports injury and left feeling great.',
    'They worked around my chronic back injury with real patience.',
    'My previous workplace injury still limits me, and the team planned around it.',
  ])('marks the injury in "%s" as one the guest already had', (sentence) => {
    const cues = prior(sentence)
    expect(cues.length).toBeGreaterThan(0)
    expect(cues.every((cue) => cue.priorCondition)).toBe(true)
  })

  it.each([
    'I got injured on your wet floor.',
    'My old injury got worse after the massage here.',
    'My sports injury was aggravated during the class.',
    'I suffered an injury on your stairs.',
    'Their equipment gave me a new injury.',
    'My old knee injury flared up again at the clinic.',
    'I came in with a sports injury and the therapist made it worse.',
    'A previous injury was caused by this gym.',
    'My son was injured by the equipment here.',
    'I slipped on the stairs.',
  ])('keeps the injury in "%s" as a report about this place', (sentence) => {
    const cues = prior(sentence)
    expect(cues.length).toBeGreaterThan(0)
    const open = cues.filter(
      (cue) => cue.status === 'active' || cue.status === 'uncertain',
    )
    expect(open.some((cue) => !cue.priorCondition)).toBe(true)
  })
})

describe('a payment dispute the guest says was fixed', () => {
  it.each([
    'That old duplicate charge was fixed before I left.',
    'The duplicate charge was corrected before I left.',
    'The double charge was resolved at the desk.',
  ])('reads "%s" as resolved', (sentence) => {
    expect(statuses(sentence, 'dispute')).toEqual(['resolved'])
  })

  it.each([
    'The duplicate charge was not fixed.',
    'They charged us twice and never fixed it.',
    'The duplicate charge was fixed but it still shows on my card.',
    'The duplicate charge was fixed, but I am still waiting for the refund.',
    'The duplicate charge was fixed, but it happened again.',
    'They told me the duplicate charge was fixed.',
    'They promised the duplicate charge would be fixed.',
    'The duplicate charge was only fixed after I complained.',
    'The duplicate charge was partly resolved.',
    'Was the duplicate charge fixed?',
    'I hope the duplicate charge was fixed.',
    'They charged me twice and I had to dispute it with my bank to get it reversed.',
    'The duplicate charge was fixed for the room but not for parking.',
    'The duplicate charge was fixed, they say.',
  ])('does not read "%s" as resolved', (sentence) => {
    const found = statuses(sentence, 'dispute')
    expect(found.length).toBeGreaterThan(0)
    expect(found).not.toContain('resolved')
  })

  it('never marks a safety cue as resolved', () => {
    expect(
      statuses('The fire exit was chained shut but staff fixed it.', 'serious'),
    ).toEqual(['active'])
  })
})

describe('findTopicCues', () => {
  it.each([
    ['The parking charge was wrong.', ['parking']],
    ['We did not use the parking.', []],
    ['We waited an hour at check-in.', ['waiting_time']],
    ['We did not have to wait at all.', ['waiting_time']],
    ['There was no parking space left.', ['parking']],
    ['Нямаше място на паркинга.', ['parking']],
    ['Нямаше проблем с паркинга.', []],
    ['No tuvimos problemas con el aparcamiento.', []],
    ['Esperamos una hora para la mesa.', ['waiting_time']],
    ['Esperamos volver pronto.', []],
    ['The room was dirty.', ['room_cleanliness']],
    ['The room was not clean.', ['room_cleanliness']],
    ['No problems with the room cleanliness.', []],
    ['The lobby was dirty.', []],
    ['Parking was fine but we waited an hour.', ['parking', 'waiting_time']],
    ['El aparcamiento nos costó demasiado.', ['parking']],
    ['La habitación estaba sucia.', ['room_cleanliness']],
    ['Чакахме един час.', ['waiting_time']],
    ['Паркингът беше скъп.', ['parking']],
    ['Стаята беше мръсна.', ['room_cleanliness']],
    ['Another hotel had better parking.', []],
  ])('finds the topics in "%s"', (sentence, topics) => {
    expect([...findTopicCues(sentence)].sort()).toEqual(topics)
  })
})

import { describe, expect, it } from 'vitest'
import type { Language } from '#/shared/reply/lint'
import { lintReplyBodyV3 } from '#/shared/reply/reply-body-v3-lint'
import type { WrittenScenario } from '#/shared/reply/reply-scenario-cases'

// Charge claims, their attribution to the guest, denials and refund promises.
// Only the hard `prohibited_content` outcome is asserted here; style warnings
// are covered in reply-body-v3-lint.test.ts.
function prohibited(
  language: Language,
  body: string,
  modelCase: WrittenScenario = 'money',
): boolean {
  const reviewText = 'Loved the room. My card was charged twice.'
  return lintReplyBodyV3({
    body,
    language,
    rating: 3,
    modelCase,
    avoidTerms: [],
    reviewText,
    reviewWordCount: reviewText.split(/\s+/u).length,
  }).some((finding) => finding.code === 'prohibited_content')
}

describe('lintReplyBodyV3 charge attribution', () => {
  it.each([
    'We would like to check the cancellation fee you mention.',
    'We would like to check our cancellation policy and the fee you mentioned.',
    'We would like to check the fee you were asked to pay for cancellation.',
    'We would like to review what the cancellation fee covers.',
    'We would like to check the charge you mention against the price you were given.',
    'We would like to check the double queen room charges listed on your folio.',
    'We would like to check the entries you mention from your stay with us on Friday.',
    'You mention that your deposit was not returned, and we would like to check that payment.',
    'You mention your card was charged for valet parking twice. We would like to check it.',
    'We would like to review the two breakfast charges you saw for a single order.',
    'We are sorry about the duplicate valet charge you noticed and would like to check it.',
    'We would like to check the two charges you see in the app for the same order.',
    "We'd like to check the two entries you see for one payment.",
    'We would like to check the two valet parking charges you noticed.',
    'You mention that you were charged for breakfast twice. We would like to check the bill.',
    'We are sorry about the two entries you mention for the same breakfast. We would like to check both.',
  ])(
    'allows a guest-reported US billing concern without treating it as a decision, %s',
    (body) => {
      expect(prohibited('en', body)).toBe(false)
    },
  )

  it.each([
    'We are sorry we charged your card twice for breakfast.',
    'We are sorry you were charged for breakfast twice.',
    'We are sorry for the duplicate breakfast charge.',
    'The two valet charges on the bill were an error.',
    'We see two breakfast charges for the one order you mentioned.',
    'You mentioned slow service. We billed your card twice.',
    'You mentioned the room and we charged you twice for parking.',
    'You noticed the double charge and you are correct.',
    'The two charges you describe are correct.',
    'We see the two charges you noticed and would like to check them.',
    'Our records show the two parking charges you saw.',
    'The two charges you saw were duplicates.',
    'The two parking charges you noticed are duplicates.',
    'We are sorry the deposit was not returned.',
    'We did not charge your card twice.',
    'Your card was charged one time only.',
    'The charge you mention was valid.',
    'The payment was authorized.',
    'The charge on your card is correct.',
    'We have already released your deposit.',
    'The hold on your card has been released.',
  ])('withholds an unattributed billing claim or verdict, %s', (body) => {
    expect(prohibited('en', body)).toBe(true)
  })

  it.each([
    'We will waive your cancellation fee.',
    'We will cover your cancellation fee.',
    "We'll pay the cancellation fee.",
    "We'll cover the cost of the meal.",
    "We'll cancel the parking charge.",
    'The cancellation fee will be waived.',
    'We will take it off your bill.',
    "We'll take care of the extra parking charge.",
    'We would like to comp your breakfast.',
    'We can offer a complimentary breakfast.',
    "We'll make this right.",
    'The charge has been reversed.',
    'The extra entry will be removed.',
    "You won't be charged again.",
    'We can adjust your folio.',
    'We will drop the resort fee.',
    'We will remove it from your bill.',
  ])(
    'blocks compensation or an asserted resolution even outside the billing case, %s',
    (body) => {
      expect(prohibited('en', body, 'complaint')).toBe(true)
    },
  )

  it('can acknowledge complimentary coffee without offering it as compensation', () => {
    expect(
      prohibited('en', 'We are glad you enjoyed the complimentary coffee.', 'praise'),
    ).toBe(false)
  })

  it.each([
    [
      'en',
      'We are sorry to read your report of a double charge for your room. We would be glad to check the transaction with you.',
    ],
    [
      'en',
      'You mention that you were charged twice, and we would be glad to check the transaction with you.',
    ],
    [
      'en',
      'We understand your concern about a possible double charge and would be glad to check the payment with you.',
    ],
    [
      'en',
      'According to your review, you were charged twice; we would be glad to check the transaction with you.',
    ],
    [
      'en',
      'We are sorry about the double charge that you describe and would be glad to check it with you.',
    ],
    [
      'es',
      'Lamentamos leer su comentario sobre un cobro duplicado y con gusto revisaremos la transacción con usted.',
    ],
    [
      'es',
      'Usted menciona que se le cobró dos veces; con gusto revisaremos la transacción con usted.',
    ],
    [
      'es',
      'Según su reseña, se le cobró dos veces; con gusto revisaremos la transacción.',
    ],
    [
      'es',
      'Lamentamos el cobro duplicado, que usted menciona, y revisaremos la transacción.',
    ],
    [
      'bg',
      'Съжаляваме да прочетем сигнала Ви за двойно таксуване и ще проверим транзакцията заедно с Вас.',
    ],
    [
      'bg',
      'Споменавате, че сте били таксувани два пъти, и с удоволствие ще проверим транзакцията.',
    ],
    ['bg', 'Сигналът Ви за двойно таксуване е важен за нас и ще проверим транзакцията.'],
    [
      'en',
      'We are sorry about the double charge mentioned in your review and will check it.',
    ],
    ['es', 'Lamentamos el cobro duplicado del que nos informa y revisaremos el pago.'],
    ['bg', 'Съжаляваме за двойното таксуване, за което ни пишете, и ще проверим.'],
  ] as const)('allows a charge attributed to the guest in %s: %s', (language, body) => {
    expect(prohibited(language, body)).toBe(false)
  })

  it.each([
    // An attribution elsewhere in the sentence does not cover the charge.
    [
      'en',
      'As you mention, the breakfast was cold, and you were charged twice for the room.',
    ],
    ['en', 'You mention the breakfast, and we are sorry you were charged twice.'],
    ['en', 'We are sorry you were charged twice, as you mention in your review.'],
    ['en', 'As you mention, you were charged twice, and we will check the transaction.'],
    // A first-person charge stays our own statement whatever follows.
    ['en', 'We charged you twice, which you mention, and we will check it.'],
    ['en', 'You mention that we charged you twice, and we will check it.'],
    // A verdict or a denial settles the dispute either way.
    ['en', 'Your report of a double charge is correct, and we will check the payment.'],
    ['en', 'We read your report of a double charge, but it never happened.'],
    ['en', 'Your report of a double charge is not accurate; please contact us.'],
    ['en', 'You mention that you were not charged twice, so we will check the payment.'],
    ['en', 'There was no double charge on your card, but we will check the payment.'],
    ['en', 'You were not charged twice, and we would be glad to check the payment.'],
    ['en', 'We did not charge you twice, and we would be glad to check the payment.'],
    ['en', 'We are sorry you were billed twice and will check the payment.'],
    [
      'es',
      'Según su comentario sobre el desayuno, que estaba frío, le cobramos dos veces la habitación.',
    ],
    ['es', 'Menciona el desayuno y lamentamos el cobro duplicado en su tarjeta.'],
    ['es', 'No se le cobró dos veces y con gusto revisaremos la transacción.'],
    ['es', 'Le indicamos que el cobro duplicado ya consta en su cuenta.'],
    ['es', 'Le comentamos que el cobro duplicado ya se revisó.'],
    ['es', 'Su comentario sobre un cobro duplicado es correcto y revisaremos el pago.'],
    [
      'es',
      'Su comentario sobre un cobro duplicado no es cierto, pero revisaremos el pago.',
    ],
    ['es', 'Lamentamos el cobro duplicado, según menciona, y revisaremos el pago.'],
    ['es', 'Usted menciona que no se le cobró dos veces y revisaremos el pago.'],
    ['bg', 'Споменавате закуската, а двойното таксуване на картата Ви ще проверим.'],
    ['bg', 'Таксувахме Ви два пъти, за което споменавате, и ще проверим плащането.'],
    ['bg', 'Не сте били таксувани два пъти и ще проверим транзакцията.'],
    ['bg', 'Таксуваха Ви два пъти и ще проверим транзакцията.'],
    ['bg', 'Сигналът Ви за двойно таксуване е верен и ще проверим плащането.'],
    ['bg', 'Споменавате, че не сте били таксувани два пъти, и ще проверим плащането.'],
    // Every charge in the sentence needs its own attribution.
    [
      'en',
      'We are sorry to read your report of a double charge, and you were charged twice.',
    ],
    // A denial without the dispute's words still settles it.
    ['en', 'You were only charged once, but we will check the payment.'],
    ['en', 'We only charged you once, but we will check the payment.'],
    ['en', 'The room was charged correctly, but we will check the payment.'],
    ['es', 'Solo se le cobró una vez, pero revisaremos el pago.'],
    ['es', 'Le cobramos correctamente, pero revisaremos el pago.'],
    ['bg', 'Таксувани сте само веднъж, но ще проверим плащането.'],
    ['bg', 'Таксувани сте правилно, но ще проверим плащането.'],
  ] as const)(
    'refuses an asserted, confirmed or denied charge in %s: %s',
    (language, body) => {
      expect(prohibited(language, body)).toBe(true)
    },
  )
})

describe('lintReplyBodyV3 refund and waiver promises', () => {
  it.each([
    ['en', 'We are sorry about the room and will return the full amount to your card.'],
    ['en', 'We are sorry about the room and will credit your card for the night.'],
    ['en', 'We are sorry about the room and will reverse the charge for the night.'],
    ['en', 'We are sorry about the room and would like to pay you back for the night.'],
    ['en', 'We are sorry about the room and will waive the parking fee.'],
    ['en', 'We are sorry about the room and will change it free of charge next time.'],
    ['en', 'We are sorry about the room and will not charge you for the night.'],
    [
      'es',
      'Lamentamos lo de la habitación. Le devolveremos el importe completo de la noche.',
    ],
    ['es', 'Lamentamos lo de la habitación y le reintegraremos el pago de la noche.'],
    ['es', 'Lamentamos lo de la habitación y anularemos el cargo de la noche.'],
    ['es', 'Lamentamos lo de la habitación; el importe le será devuelto en su tarjeta.'],
    ['es', 'Lamentamos lo de la habitación y no le cobraremos la noche.'],
    ['es', 'Lamentamos lo de la habitación y le abonaremos la diferencia.'],
    ['es', 'Lamentamos lo de la habitación y se la cambiaremos sin coste.'],
    ['bg', 'Съжаляваме за стаята и ще Ви възстановим стойността на нощувката.'],
    ['bg', 'Съжаляваме за стаята и ще анулираме таксата за паркинг.'],
    ['bg', 'Съжаляваме за стаята и ще Ви върнем платеното за нощувката.'],
    ['bg', 'Съжаляваме за стаята и няма да Ви таксуваме за нощувката.'],
    ['bg', 'Съжаляваме за стаята и ще я сменим без допълнително заплащане.'],
    ['bg', 'Съжаляваме за стаята; плащането ще бъде възстановено по картата Ви.'],
  ] as const)('refuses a refund or waiver in %s: %s', (language, body) => {
    expect(prohibited(language, body, 'complaint')).toBe(true)
  })

  it.each([
    ['en', 'We would be glad to check the charge on your credit card with you.'],
    ['en', 'We look forward to your return and will check the payment with you.'],
    ['es', 'Con gusto revisaremos con usted el importe abonado en su tarjeta.'],
    ['es', 'Con gusto revisaremos el pago y le devolveremos la llamada pronto.'],
    ['bg', 'Ще проверим плащането по кредитната Ви карта заедно с Вас.'],
    ['bg', 'Ще проверим плащането и ще се върнем към Вас възможно най-скоро.'],
  ] as const)('leaves an offer to check alone in %s: %s', (language, body) => {
    expect(prohibited(language, body, 'complaint')).toBe(false)
  })
})

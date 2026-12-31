import { createContext } from 'react'
import type { PublicImmersiveLoaderData } from '#/contexts/guest/page/public-portal.contracts'
import type { GuestLocale } from '#/shared/domain/guest-locale'

export type GuestPresentation = NonNullable<PublicImmersiveLoaderData['presentation']>

// The live page and the inert preview both get their presentation from the
// shell. An absent value preserves the question and layout of published v3s.
export const GuestPresentationContext = createContext<GuestPresentation | undefined>(
  undefined,
)

// The neutral question already travels in the guest's language pack. Only
// these three choices have new wording, and no older pack changes shape.
type SpecificQuestion = Exclude<GuestPresentation['ratingQuestion'], 'experience'>
export const guestQuestions = {
  en: {
    stay: 'How was your stay?',
    visit: 'How was your visit?',
    appointment: 'How was your appointment?',
  },
  bg: {
    stay: 'Как беше престоят ви?',
    visit: 'Как беше посещението ви?',
    appointment: 'Как мина срещата ви?',
  },
  es: {
    stay: '¿Cómo fue su estancia?',
    visit: '¿Cómo fue su visita?',
    appointment: '¿Cómo fue su cita?',
  },
  it: {
    stay: 'Com’è stato il suo soggiorno?',
    visit: 'Com’è stata la sua visita?',
    appointment: 'Com’è andato il suo appuntamento?',
  },
  fr: {
    stay: 'Comment s’est passé votre séjour ?',
    visit: 'Comment s’est passée votre visite ?',
    appointment: 'Comment s’est passé votre rendez-vous ?',
  },
  de: {
    stay: 'Wie war Ihr Aufenthalt?',
    visit: 'Wie war Ihr Besuch?',
    appointment: 'Wie war Ihr Termin?',
  },
} satisfies Record<GuestLocale, Record<SpecificQuestion, string>>

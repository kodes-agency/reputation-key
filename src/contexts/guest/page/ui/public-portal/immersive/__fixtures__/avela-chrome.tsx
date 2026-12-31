// The header and title block of boards G01, G02, G10 and G11, built from the
// real pieces with the Avela copy of the boards, for stories only. English and
// Bulgarian and German use the shipped v2 packs.

import type { ReactNode } from 'react'
import { GUEST_LOCALES, type GuestLocale } from '#/shared/domain/guest-locale'
import { GuestHeader } from '../guest-header'
import { GuestLanguageSwitcher } from '../guest-language-switcher'
import { GuestTitleBlock } from '../guest-title-block'
import type { LanguageSwitcherCopy } from '../language-options'
import { bgCopy } from '../../language-packs/bg'
import { deCopy } from '../../language-packs/de'
import { enCopy } from '../../language-packs/en'
import type { GuestPortalCopy } from '../../language-packs/guest-copy'
import { STORY_LOGO } from '../../../../../../../components/features/guest/public-portal/immersive/__fixtures__/story-logo'

export type AvelaLocale = 'en' | 'bg' | 'de'

const PAGE: Readonly<
  Record<AvelaLocale, { copy: LanguageSwitcherCopy; title: string; logoAlt: string }>
> = {
  en: { copy: enCopy.copy, title: 'Pool & Terrace', logoAlt: 'Avela Resort logo' },
  bg: { copy: bgCopy.copy, title: 'Басейн и тераса', logoAlt: 'Лого на Avela Resort' },
  de: {
    copy: deCopy.copy,
    title: 'Pool & Terrasse',
    logoAlt: 'Logo von Avela Resort',
  },
}

/** The four languages of board G02, in the portal's order. */
export const AVELA_LOCALES = [
  'en',
  'bg',
  'es',
  'de',
] as const satisfies readonly GuestLocale[]

export type AvelaChromeProps = Readonly<{
  displayName?: string
  locale?: AvelaLocale
  locales?: readonly GuestLocale[]
  withLogo?: boolean
  /** Replaces the title, to try a title that is a fallback or a very long name. */
  title?: string
  /** The wordmark, to try a long one or none (`null`); "Avela" by default. */
  wordmark?: string | null
}>

export function AvelaChrome({
  displayName = 'Avela Resort',
  locale = 'en',
  locales,
  pack,
  withLogo = false,
  title,
  wordmark = 'Avela',
}: AvelaChromeProps & { pack?: GuestPortalCopy }): ReactNode {
  const page = PAGE[locale]
  const selectedLocale = pack?.locale ?? locale
  const defaultLocales = AVELA_LOCALES.some((code) => code === selectedLocale)
    ? AVELA_LOCALES
    : GUEST_LOCALES
  return (
    <>
      <GuestHeader
        displayName={displayName}
        wordmark={wordmark}
        logo={withLogo ? STORY_LOGO : null}
        logoAlt={page.logoAlt}
      >
        <GuestLanguageSwitcher
          locales={locales ?? defaultLocales}
          selectedLocale={selectedLocale}
          token="story-token"
          accessArtifactId={undefined}
          copy={pack?.copy ?? page.copy}
        />
      </GuestHeader>
      <GuestTitleBlock title={{ value: title ?? page.title }} displayName={displayName} />
    </>
  )
}

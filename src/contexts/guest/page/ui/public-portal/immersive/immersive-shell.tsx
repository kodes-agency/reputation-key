import type { CSSProperties, ReactNode } from 'react'
import { useGuestImage } from './use-guest-image'
import { isAccentReadableOnField } from '#/shared/domain/portal-field-colour'
import { GuestPresentationContext, type GuestPresentation } from './guest-presentation'
import { GUEST_PRESENTATION_CSS } from './guest-presentation-styles'
import { GuestBackdrop } from './guest-backdrop'
import {
  GuestHero,
  type ImmersiveHeroAlt,
  type ImmersiveHeroMedia,
} from '../../../../../../components/features/guest/public-portal/immersive/guest-hero'
import {
  resolveImmersiveLook,
  type ImmersiveBrandColours,
} from '../../../../../../components/features/guest/public-portal/immersive/immersive-look'
import { IMMERSIVE_CSS, IMMERSIVE_STYLE_HREF } from './immersive-styles'

export type ImmersiveShellProps = Readonly<{
  /** The two brand colours and, when the property has one, its photo. */
  brand: ImmersiveBrandColours & Readonly<{ hero: ImmersiveHeroMedia | null }>
  /**
   * The photo's description; an empty value marks the photo decorative. `lang`
   * is set when the text is a fallback from another language than the page's.
   */
  heroAlt: ImmersiveHeroAlt
  /** The page's language: it selects hyphenation and the screen-reader voice. */
  lang: string
  /**
   * `page` fills the viewport (the public route): it is the page's `main`
   * landmark and it owns the document's colour scheme and body colour.
   * `container` fills whatever frame it is placed in, so a preview fits a
   * phone frame: it is a plain `div`, since the host page owns the landmark,
   * and it leaves the host document alone.
   */
  height?: 'page' | 'container'
  presentation?: GuestPresentation
  children?: ReactNode
}>

/**
 * The frame of the Immersive Hub (snapshot schemas v3 and v4): the colour field, the
 * backdrop and hero behind it, and a centred column for the page's content. At
 * page height it is the page's `main` landmark. The header, title, rating card, Linktree and
 * footer are the children (slices 13 to 17).
 *
 * It owns the page's look: colours from `resolveImmersiveLook`, glass and
 * type from its stylesheet, and it answers the app's global link, theme and
 * line-breaking rules so none of them reaches the page (see the stylesheet).
 */
export function ImmersiveShell({
  brand,
  heroAlt,
  lang,
  height = 'container',
  presentation,
  children,
}: ImmersiveShellProps) {
  const look = resolveImmersiveLook(brand)
  const Frame = height === 'page' ? 'main' : 'div'
  // A dark brand accent can be ideal on a paper surface even when the
  // dark-field resolver has replaced it for contrast. Validate it for both.
  const style = presentation
    ? {
        ...look.style,
        '--ih-ink': isAccentReadableOnField(brand.accentColour, '#F8F5F0')
          ? brand.accentColour
          : look.field,
      }
    : look.style
  return (
    <Frame
      className={`ih-root ih-root--${height}`}
      lang={lang}
      dir="ltr"
      data-ih-surface={brand.hero ? 'photo' : 'field'}
      data-ih-layout={presentation?.layout}
      style={style as CSSProperties}
    >
      <style href={IMMERSIVE_STYLE_HREF} precedence="default">
        {IMMERSIVE_CSS}
      </style>
      {presentation ? (
        <GuestPresentationContext value={presentation}>
          <style href="guest-presentation" precedence="default">
            {GUEST_PRESENTATION_CSS}
          </style>
          <PresentationCover hero={brand.hero} alt={heroAlt} />
          <div className="ih-column">{children}</div>
        </GuestPresentationContext>
      ) : (
        <>
          {/* The hero first: its eager, high-priority request is the one the preload
          scanner meets, and the blurred copy of the same URL follows it. Stacking
          is by z-index, not by order. */}
          <GuestHero hero={brand.hero} alt={heroAlt} />
          <GuestBackdrop hero={brand.hero} />
          <div className="ih-column">{children}</div>
        </>
      )}
    </Frame>
  )
}

// A failed cover follows the same arch or solid fallback as no upload.
// A different photo in the editor is immediately eligible to load.
function PresentationCover({
  hero,
  alt,
}: Readonly<{ hero: ImmersiveHeroMedia | null; alt: ImmersiveHeroAlt }>) {
  const { failed, imageProps } = useGuestImage(hero?.url)
  if (!hero || failed)
    return <div className="ih-cover ih-cover--field" aria-hidden="true" />
  return (
    <div className="ih-cover">
      <GuestHero hero={hero} alt={alt} imageProps={imageProps} />
    </div>
  )
}

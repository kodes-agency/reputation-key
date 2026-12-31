// A whole Immersive Hub page, for the quality gate: the real shell at page
// height (the document scrolls, as on the public route), the real header and
// title block, the real rating card, the real Linktree and the real footer. The
// route mounts the same pieces for a v3 snapshot (`ImmersivePublicPortal`); this
// composition stays so the quality gate can place them in a story, with a story
// photo and no session. Stories only.

import { useEffect, useState } from 'react'
import type { GuestPagePreviewState } from '../../guest-page-preview-state'
import type { GuestPortalCopy } from '../../language-packs/guest-copy'
import { enCopy } from '../../language-packs/en'
import { ImmersiveFooterView } from '../immersive-footer'
import { immersiveFooterCopy, type ImmersiveFooterCopy } from '../immersive-footer-copy'
import { ImmersiveLinktree, type ImmersiveLinktreeLink } from '../immersive-linktree'
import { GuestPageCheck } from '../immersive-public-portal'
import { immersiveResponseProps } from '../immersive-response-preview'
import {
  ImmersiveResponseView,
  type ImmersiveResponseViewProps,
} from '../immersive-response-view'
import { ImmersiveShell } from '../immersive-shell'
import type { GuestPresentation } from '../guest-presentation'
import { AvelaChrome, type AvelaChromeProps } from './avela-chrome'
import { LINKTREE_LINKS_EN } from './linktree-links'
import { STORY_HERO_PHOTO } from '../../../../../../../components/features/guest/public-portal/immersive/__fixtures__/story-hero-photo'

const CHAMPAGNE = { accentColour: '#EAD6A8', fieldColour: '#15110D' } as const
const DISPLAY_NAME = 'Avela Resort'
const noop = () => undefined

/**
 * How the footer starts. `swaps-after-paint` is the server's footer: the
 * server cannot read `localStorage`, so it paints the one-row acknowledged
 * footer, and a guest who has not acknowledged sees it swap to the taller
 * notice once the page has hydrated. The story paints the row first, then
 * shows the notice two frames later, which is the same two paints.
 */
export type FooterStart = 'acknowledged' | 'notice' | 'swaps-after-paint'

type PageState =
  | GuestPagePreviewState
  | { kind: 'google-failed' }
  | { kind: 'removed' }
  | { kind: 'unavailable' }
  | { kind: 'started-over' }

export type GuestPageCompositionProps = Readonly<{
  withPhoto: boolean
  presentation?: GuestPresentation
  colours?: { accentColour: string; fieldColour: string }
  chrome?: AvelaChromeProps
  state?: PageState
  check?: 'loading' | 'retry'
  /** The pack the rating card and the footer speak. */
  pack?: GuestPortalCopy
  footerStart?: FooterStart
  footerCopy?: Partial<ImmersiveFooterCopy>
  links?: readonly ImmersiveLinktreeLink[]
  linktreeTitle?: string
}>

function storyResponse(
  state: PageState,
  options: { pack: GuestPortalCopy; displayName: string },
): ImmersiveResponseViewProps {
  if (state.kind === 'google-failed') {
    return {
      ...immersiveResponseProps({ kind: 'rated', rating: 4 }, options),
      failure: 'google',
    }
  }
  if (state.kind === 'started-over') {
    return {
      ...immersiveResponseProps({ kind: 'arrival' }, options),
      notice: 'started-over',
    }
  }
  if (state.kind === 'unavailable') {
    return {
      ...immersiveResponseProps({ kind: 'arrival' }, options),
      availability: 'unavailable',
    }
  }
  if (state.kind !== 'removed') return immersiveResponseProps(state, options)
  const props = immersiveResponseProps({ kind: 'rated', rating: 2 }, options)
  return {
    ...props,
    response: props.response && { ...props.response, status: 'deleted', rating: null },
  }
}

function FooterAfterPaint({ copy }: Readonly<{ copy: ImmersiveFooterCopy }>) {
  const [isNoticeVisible, setNoticeVisible] = useState(false)
  useEffect(() => {
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setNoticeVisible(true))
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [])
  return (
    <ImmersiveFooterView
      copy={copy}
      isNoticeVisible={isNoticeVisible}
      onAcknowledge={noop}
    />
  )
}

export function GuestPageComposition({
  withPhoto,
  presentation,
  colours = CHAMPAGNE,
  chrome,
  check,
  state = { kind: 'arrival' },
  pack = enCopy,
  footerStart = 'acknowledged',
  footerCopy,
  links = LINKTREE_LINKS_EN,
  linktreeTitle = 'Around the resort',
}: GuestPageCompositionProps) {
  const displayName = (presentation && chrome?.displayName) || DISPLAY_NAME
  const brand = { ...colours, hero: withPhoto ? STORY_HERO_PHOTO : null }
  if (check) {
    const empty = { value: '', fallbackFrom: null }
    return (
      <GuestPageCheck
        pack={pack}
        onRetry={check === 'retry' ? noop : undefined}
        immersive={{
          presentation,
          brand: {
            ...brand,
            displayName,
            wordmark: chrome ? (chrome.wordmark ?? null) : 'Avela',
            logo: null,
          },
          content: {
            title: { value: chrome?.title ?? 'Pool & Terrace', fallbackFrom: null },
            heroAlt: empty,
            shortDescription: empty,
            linktreeTitle: empty,
          },
          timeZone: 'Europe/Sofia',
          linktree: { enabled: false },
          links: [],
        }}
      />
    )
  }
  const copy = { ...immersiveFooterCopy(pack, displayName), ...footerCopy }
  const props = storyResponse(state, { pack, displayName })
  return (
    <ImmersiveShell
      presentation={presentation}
      brand={brand}
      heroAlt={{
        value: withPhoto ? 'The colonnade pool at dusk, under an old olive tree' : '',
      }}
      lang={chrome?.locale ?? pack.locale}
      height="page"
    >
      <AvelaChrome {...chrome} pack={pack} />
      <ImmersiveResponseView {...props} />
      <ImmersiveLinktree
        enabled
        title={{ value: linktreeTitle, fallbackFrom: null }}
        defaultTitle={pack.copy.linktreeDefaultTitle}
        links={links}
        hrefFor={() => '#tile'}
      />
      {footerStart === 'swaps-after-paint' ? (
        <FooterAfterPaint copy={copy} />
      ) : (
        <ImmersiveFooterView
          copy={copy}
          isNoticeVisible={footerStart === 'notice'}
          onAcknowledge={noop}
        />
      )}
    </ImmersiveShell>
  )
}

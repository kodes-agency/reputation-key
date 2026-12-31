// Decorative previews for the three printed pieces and the two print styles.
import type { PortalPrintKitView } from '#/contexts/portal/application/portal-management-contracts'
import type { PrintLook, PrintPiece } from '#/shared/domain/portal-print'
import { useMemo } from 'react'
import { printLiveArea } from '#/shared/domain/portal-print-measures'
import { printAddressShape } from '#/shared/domain/portal-print-address'
import { printShareCheck, type PrintSharePrint } from './print-state'
import type { PrintState } from './use-print'
import { ptToContainerWidth } from './print-kit-paper-art-layout'
import { PrintDrawnFaceArt } from './print-face-art'
import { usePrintDrawnFace, type PrintDrawnFaceInput } from './use-print-drawn-face'
import {
  PRINT_KIT_INK,
  PRINT_KIT_PAPER,
  PRINT_KIT_TILE,
  immersivePrintKitPalette,
} from '#/shared/domain/portal-print-kit-palette'

/** The look's ground on a thumbnail: unprinted paper, or the property's field fading from its accent. */
function groundOf(look: PrintLook, colours: PortalPrintKitView['look']): string {
  if (look === 'paper') return PRINT_KIT_PAPER
  const palette = immersivePrintKitPalette(colours.accentColour, colours.fieldColour)
  return `linear-gradient(180deg, ${palette.accentLine} 0%, ${palette.field} 72%)`
}

type PieceProps = Readonly<{
  piece: PrintPiece
  state: PrintState
  print: PrintSharePrint
  view: PortalPrintKitView
}>

/** Use the same layout, media cache and quiet zone as the full preview.
 * Each piece has its own trim, orientation and maximum code size. */
export function PrintPieceThumbnail({ piece, state, print, view }: PieceProps) {
  const orientation = state.choice.orientations[piece]
  const face = useMemo(
    () => ({ ...state.face, piece, orientation }),
    [state.face, piece, orientation],
  )
  const tile = useMemo(
    () =>
      printShareCheck(
        {
          ...print,
          piece,
          orientation,
          chosenPerSheet: undefined,
          backPage: piece === 'tent' ? false : print.backPage,
        },
        {
          address: printAddressShape(state.code.address),
          symbolModules: state.symbolModules,
        },
      ).tile,
    [print, piece, orientation, state.code.address, state.symbolModules],
  )
  return (
    <div
      aria-hidden
      inert
      className="pointer-events-none flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted/50 sm:h-36 sm:w-full"
    >
      {tile === null ? (
        <PrintLookThumbnail look={face.look} colours={view.look} />
      ) : (
        <PieceArt
          face={face}
          tile={tile}
          look={view.look}
          blocks={state.blocks}
          codeUrl={state.code.url}
        />
      )}
    </div>
  )
}

function PieceArt({
  codeUrl,
  ...input
}: PrintDrawnFaceInput & Readonly<{ codeUrl: string | null }>) {
  const drawn = usePrintDrawnFace(input)
  const { face, look } = input
  const { widthPt, heightPt } = printLiveArea(face)
  const tint = groundOf('immersive', look)
  return (
    <div
      className="relative"
      style={{
        width: face.orientation === 'upright' ? '44%' : '74%',
        maxWidth: (112 * widthPt) / heightPt,
        aspectRatio: widthPt + ' / ' + heightPt,
        containerType: 'inline-size',
        transform: face.piece === 'small' ? 'rotate(-6deg)' : undefined,
      }}
    >
      {face.piece === 'small' ? (
        <div
          className="absolute inset-0 rotate-[14deg] rounded-sm shadow-md"
          style={{ background: tint }}
        />
      ) : null}
      {face.piece === 'tent' ? (
        <div
          className="absolute inset-0 origin-top -skew-x-12 opacity-55 shadow-sm"
          style={{ background: tint }}
        />
      ) : null}
      <div className="absolute inset-0 overflow-hidden rounded-[1px] shadow-lg ring-1 ring-border/40">
        <PrintDrawnFaceArt
          drawn={drawn}
          look={look}
          codeUrl={codeUrl}
          pt={(points) => ptToContainerWidth(points, widthPt)}
        />
      </div>
      {face.piece === 'counter' ? (
        <div className="absolute -inset-x-1.5 -bottom-0.5 h-1 rounded-full bg-white/80 shadow-sm" />
      ) : null}
    </div>
  )
}

/** A look as a little wide card: its ground and its code. */
export function PrintLookThumbnail({
  look,
  colours,
}: Readonly<{ look: PrintLook; colours: PortalPrintKitView['look'] }>) {
  const paper = look === 'paper'
  return (
    <span
      aria-hidden
      style={{
        position: 'relative',
        display: 'block',
        flex: 'none',
        width: 26,
        height: 17,
        borderRadius: 2,
        background: paper
          ? PRINT_KIT_PAPER
          : groundOf('immersive', colours).replace('180deg', '90deg'),
        boxShadow: paper ? 'inset 0 0 0 1px var(--border)' : undefined,
      }}
    >
      <span
        style={{
          position: 'absolute',
          right: 3,
          top: 3,
          width: 9,
          height: 9,
          background: paper ? PRINT_KIT_INK : PRINT_KIT_TILE,
        }}
      />
    </span>
  )
}

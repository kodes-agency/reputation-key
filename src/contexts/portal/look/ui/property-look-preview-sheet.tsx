// The preview where there is no room for it beside the form: a button, and the
// sheet it opens.
import type { ReactNode } from 'react'
import { Button } from '#/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '#/components/ui/sheet'
import { RESPONSIVE_DETAIL_SHEET } from '#/components/ui/sheet-layouts'

type Props = Readonly<{
  open: boolean
  onOpenChange: (open: boolean) => void
  /** For an opening that did not come from the button: where the focus returns. */
  onCloseAutoFocus?: (event: Event) => void
  children: ReactNode
}>

export function PropertyLookPreviewSheet({
  open,
  onOpenChange,
  onCloseAutoFocus,
  children,
}: Props) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline">
          Preview
        </Button>
      </SheetTrigger>
      <SheetContent
        layout={RESPONSIVE_DETAIL_SHEET}
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <SheetHeader>
          <SheetTitle>Preview</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
      </SheetContent>
    </Sheet>
  )
}

// A list on a phone: one card around all of its rows, on the page's own ground, with a
// hairline between two rows. The Inbox list and its placeholder wear it. From `md` up these
// classes do nothing.

/**
 * The element around the rows. It clips them to its round corners without being a scroller
 * (`overflow-clip`), and as the last thing in the list it leaves ground under itself.
 */
export const PHONE_LIST_CARD =
  'max-md:mx-3 max-md:overflow-clip max-md:rounded-xl max-md:border max-md:bg-card max-md:shadow-xs max-md:last:mb-3'

/**
 * The line above every row but the first, 16 px short of the card. The row is `relative`,
 * and a tap on the line is the row's.
 */
export const PHONE_ROW_LINE =
  'max-md:after:pointer-events-none max-md:after:absolute max-md:after:inset-x-4 max-md:after:top-0 max-md:after:border-t max-md:after:border-border max-md:first:after:hidden'

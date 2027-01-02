function wordsOf(node: Node): Range {
  const range = document.createRange()
  range.selectNodeContents(node)
  return range
}

/** The box of the words themselves, whatever element holds them. */
export function textBox(node: Node): DOMRect {
  return wordsOf(node).getBoundingClientRect()
}

/** How many lines the words take; for an element that holds only words. */
export function textLines(node: Node): number {
  return wordsOf(node).getClientRects().length
}

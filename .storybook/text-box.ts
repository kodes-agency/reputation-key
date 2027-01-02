/** The box of the words themselves, whatever element holds them. */
export function textBox(node: Node): DOMRect {
  const range = document.createRange()
  range.selectNodeContents(node)
  return range.getBoundingClientRect()
}

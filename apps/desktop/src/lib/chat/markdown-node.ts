export type MarkdownNode = {
  type: string
  tagName?: string
  value?: string
  children?: MarkdownNode[]
}

/** Reads what a piece of Markdown says, however its words are wrapped to animate. */
export function textOf(node: MarkdownNode | undefined): string {
  return node?.value ?? node?.children?.map(textOf).join("") ?? ""
}

/** Whether a piece of Markdown shows a picture anywhere in it. */
export function hasImage(node: MarkdownNode | undefined): boolean {
  return node?.tagName === "img" || (node?.children?.some(hasImage) ?? false)
}

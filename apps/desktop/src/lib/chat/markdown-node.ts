export type MarkdownNode = {
  type: string
  value?: string
  children?: MarkdownNode[]
}

/** Reads what a piece of Markdown says, however its words are wrapped to animate. */
export function textOf(node: MarkdownNode | undefined): string {
  return node?.value ?? node?.children?.map(textOf).join("") ?? ""
}

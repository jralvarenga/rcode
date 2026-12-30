// Kept while the app runs, so changing tabs or pages doesn't lose a comment.
const drafts = new Map<string, string>()

export function readCommentDraft(url: string): string {
  return drafts.get(url) ?? ""
}

export function keepCommentDraft(url: string, text: string): void {
  if (text.trim()) drafts.set(url, text)
  else drafts.delete(url)
}

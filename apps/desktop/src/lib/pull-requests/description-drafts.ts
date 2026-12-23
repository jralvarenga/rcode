/** A description being written, and the one on GitHub it started from. */
export interface DescriptionDraft {
  before: string
  text: string
}

// Kept while the app runs, so changing tabs or pages doesn't lose an edit.
const drafts = new Map<string, DescriptionDraft>()

export function readDraft(url: string): DescriptionDraft | undefined {
  return drafts.get(url)
}

export function keepDraft(url: string, draft: DescriptionDraft): void {
  if (draft.text.trimEnd() === draft.before.trimEnd()) drafts.delete(url)
  else drafts.set(url, draft)
}

export function dropDraft(url: string): void {
  drafts.delete(url)
}

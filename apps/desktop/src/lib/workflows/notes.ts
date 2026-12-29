// Kept while the app runs, so changing tabs doesn't lose a note being written.
const notes = new Map<string, string>()

const keyOf = (runId: string, stepId: string) => `${runId}/${stepId}`

/** The note written so far for an approval that isn't answered. */
export function readNote(runId: string, stepId: string): string {
  return notes.get(keyOf(runId, stepId)) ?? ""
}

/** Keeps the note of an approval. An empty one is forgotten. */
export function keepNote(runId: string, stepId: string, note: string): void {
  if (note) notes.set(keyOf(runId, stepId), note)
  else notes.delete(keyOf(runId, stepId))
}

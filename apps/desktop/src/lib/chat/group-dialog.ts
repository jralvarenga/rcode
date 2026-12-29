import { create } from "zustand"

type GroupDialogState = {
  /**
   * The group to change, missing for a new one, and the chats it starts with
   * checked. `undefined` while it's closed.
   */
  request: { groupId?: string; chatIds: readonly string[] } | undefined
  /** Goes up every time it opens, so each starts over. */
  visit: number
}

/** The dialog that makes a group of chats or changes one, open from anywhere. */
export const useGroupDialog = create<GroupDialogState>()(() => ({
  request: undefined,
  visit: 0,
}))

export function openGroupDialog(request: GroupDialogState["request"]): void {
  useGroupDialog.setState(({ visit }) => ({ request, visit: visit + 1 }))
}

export function closeGroupDialog(): void {
  useGroupDialog.setState({ request: undefined })
}

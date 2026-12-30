/** What is being dragged in the sidebar: a chat, or a group by its heading. */
export type Dragged =
  | { kind: "chat"; id: string; groupId: string | undefined }
  | { kind: "group"; id: string }

/** The type a drag carries, so other drop targets leave it alone. */
export const DRAG_TYPE = "application/x-rcode-sidebar"

let dragged: Dragged | undefined

/**
 * Notes what a drag carries. A drop target can't read the drag's data until
 * the drop, but it has to say before then whether it takes it.
 */
export function startDrag(item: Dragged, transfer: DataTransfer): void {
  dragged = item
  transfer.effectAllowed = "move"
  transfer.setData(DRAG_TYPE, item.id)
}

export function endDrag(): void {
  dragged = undefined
}

/** What is being dragged, when it's from the sidebar. */
export function readDrag(transfer: DataTransfer): Dragged | undefined {
  return transfer.types.includes(DRAG_TYPE) ? dragged : undefined
}

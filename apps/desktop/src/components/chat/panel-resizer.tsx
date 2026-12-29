import { useWorkspacePanel } from "@/lib/chat/workspace-panel"

/** The least room a docked panel and the chat beside it keep. */
const MIN_PANEL = 360
const MIN_CHAT = 340
const STEP = 0.04

interface Props {
  /** How much of the workspace the panel takes, and how wide it all is. */
  share: number
  width: number
  onResizing: (isResizing: boolean) => void
}

/** The edge of a docked panel, dragged or moved with the arrow keys. */
export function PanelResizer({ share, width, onResizing }: Props) {
  const least = MIN_PANEL / width
  const most = Math.max(least, 1 - MIN_CHAT / width)
  const resize = (next: number) =>
    useWorkspacePanel.setState({
      browserShare: Math.min(most, Math.max(least, next)),
    })
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> can't be moved.
    <div
      aria-label="Resize the panel"
      aria-orientation="vertical"
      aria-valuemax={Math.round(most * 100)}
      aria-valuemin={Math.round(least * 100)}
      aria-valuenow={Math.round(share * 100)}
      className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize touch-none outline-none hover:bg-ring/30 focus-visible:bg-ring/50"
      onKeyDown={(event) => {
        const by = { ArrowLeft: STEP, ArrowRight: -STEP }[event.key]
        if (by === undefined || event.metaKey || event.altKey) return
        event.preventDefault()
        resize(share + by)
      }}
      onLostPointerCapture={() => onResizing(false)}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        onResizing(true)
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
        const panel = event.currentTarget.parentElement
        if (!panel) return
        resize((panel.getBoundingClientRect().right - event.clientX) / width)
      }}
      role="separator"
      tabIndex={0}
    />
  )
}

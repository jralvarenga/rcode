// The floating preview follows T3 Code's (MIT, Copyright (c) 2026 T3 Tools
// Inc.): its handle, its pill of actions and its edges. See THIRD_PARTY_NOTICES.
import { cn } from "@repo/ui/lib/utils"
import { PanelRight, PictureInPicture2, X } from "lucide-react"
import {
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { BrowserStatus } from "@/components/browser/browser-status"
import { PagePrompt } from "@/components/browser/page-prompt"
import { PageSurface } from "@/components/browser/page-surface"
import { DeviceScreen } from "@/components/devices/device-screen"
import { TopbarAction } from "@/components/topbar-action"
import { useReopenPage } from "@/hooks/browser/use-reopen-page"
import { useScopeName } from "@/hooks/terminal/use-scope-name"
import {
  type Direction,
  type Frame,
  moveFrame,
  placeFrame,
  resizeFrame,
} from "@/lib/browser/player-layout"
import {
  closePlayer,
  type Preview,
  placePlayer,
  usePlayerStore,
} from "@/lib/browser/player-store"
import { openPopout } from "@/lib/browser/popout"
import { currentTabOf, selectTab, useBrowserStore } from "@/lib/browser/store"
import { pageName } from "@/lib/browser/url"
import { DEFAULT_SIZE, type Size } from "@/lib/browser/viewport"
import { usePreferences } from "@/lib/chat/preferences"
import {
  useWorkspacePanel,
  type WorkspaceView,
} from "@/lib/chat/workspace-panel"
import { useDeviceSelection } from "@/lib/devices/selection"
import { showError } from "@/lib/errors"
import { isDesktopApp } from "@/lib/platform"

const EDGES: { direction: Direction; className: string }[] = [
  { direction: "n", className: "inset-x-0 -top-1 h-2 cursor-ns-resize" },
  { direction: "s", className: "inset-x-0 -bottom-1 h-2 cursor-ns-resize" },
  { direction: "w", className: "inset-y-0 -left-1 w-2 cursor-ew-resize" },
  { direction: "e", className: "inset-y-0 -right-1 w-2 cursor-ew-resize" },
  { direction: "nw", className: "-top-2 -left-2 size-4 cursor-nwse-resize" },
  { direction: "ne", className: "-top-2 -right-2 size-4 cursor-nesw-resize" },
  { direction: "sw", className: "-bottom-2 -left-2 size-4 cursor-nesw-resize" },
  {
    direction: "se",
    className: "-right-2 -bottom-2 size-4 cursor-nwse-resize",
  },
]

/** The screen's shape until its first picture. */
const PHONE: Size = { width: 402, height: 874 }

interface Props {
  chatId: string
  /** The chat's open panel, which can show the same thing already. */
  view: WorkspaceView | undefined
}

function isSame(a: Preview, b: Preview | undefined): boolean {
  if (a.kind === "browser") {
    return b?.kind === "browser" && a.tabId === b.tabId
  }
  return b?.kind === "device" && a.id === b.id && a.platform === b.platform
}

/**
 * A browser page or a device that floats over its chat (picture in picture),
 * to be dragged and resized. It's away while the panel or the window over
 * other apps shows the same.
 */
export function MiniPlayer({ chatId, view }: Props) {
  const preview = usePlayerStore(({ open }) => open[chatId])
  const popout = usePlayerStore((state) => state.popout?.preview)
  const shown = useBrowserStore((state) => currentTabOf(state, chatId)?.id)
  if (!preview || isSame(preview, popout)) return null
  if (preview.kind === "browser") {
    if (view === "browser" && shown === preview.tabId) return null
    return (
      <BrowserPlayer chatId={chatId} key={preview.tabId} preview={preview} />
    )
  }
  if (view === "devices") return null
  return <DevicePlayer chatId={chatId} key={preview.id} preview={preview} />
}

function BrowserPlayer({
  chatId,
  preview,
}: {
  chatId: string
  preview: Extract<Preview, { kind: "browser" }>
}) {
  const { tabId } = preview
  const tab = useBrowserStore(({ tabs }) => tabs.find(({ id }) => id === tabId))
  const status = useBrowserStore((state) => state.status)
  useReopenPage(tab)
  if (!tab) return null
  const size = tab.size ?? DEFAULT_SIZE
  const { page } = tab
  return (
    <Shell
      chatId={chatId}
      isRecording={tab.recording !== undefined}
      label="Floating browser preview"
      onOpenInPanel={() => {
        usePreferences.setState({ browserIn: "panel" })
        selectTab(tab)
        useWorkspacePanel.getState().select(chatId, "browser")
      }}
      preview={preview}
      size={size}
      title={pageName(tab)}
    >
      {(frame) => (
        <>
          <PageSurface scale={frame.width / size.width} tab={tab} />
          <BrowserStatus status={status} tab={tab} />
          {page && (page.dialog || page.chooser) && (
            <PagePrompt chooser={page.chooser} dialog={page.dialog} tab={tab} />
          )}
        </>
      )}
    </Shell>
  )
}

function DevicePlayer({
  chatId,
  preview,
}: {
  chatId: string
  preview: Extract<Preview, { kind: "device" }>
}) {
  const { platform, id, name } = preview
  const [size, setSize] = useState(PHONE)
  return (
    <Shell
      chatId={chatId}
      label="Floating device preview"
      onOpenInPanel={() => {
        usePreferences.setState({ devicesIn: "panel" })
        useDeviceSelection.getState().select(`${platform}:${id}`)
        useWorkspacePanel.getState().select(chatId, "devices")
      }}
      preview={preview}
      size={size}
      title={name}
    >
      {() => (
        <DeviceScreen
          id={id}
          name={name}
          onSize={(next) => {
            if (next.width !== size.width || next.height !== size.height) {
              setSize(next)
            }
          }}
          platform={platform}
        />
      )}
    </Shell>
  )
}

type Gesture = {
  pointer: number
  x: number
  y: number
  start: Frame
  /** The edge it's resized from. Without one it's dragged. */
  direction?: Direction
}

function Shell({
  chatId,
  preview,
  size,
  title,
  label,
  isRecording = false,
  onOpenInPanel,
  children,
}: {
  chatId: string
  preview: Preview
  size: Size
  title: string
  label: string
  isRecording?: boolean
  onOpenInPanel: () => void
  children: (frame: Frame) => ReactNode
}) {
  const area = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState<Size>()
  const place = usePlayerStore((state) => state.place[preview.kind])
  const gesture = useRef<Gesture | undefined>(undefined)
  const from = useScopeName(chatId)

  useLayoutEffect(() => {
    const node = area.current
    if (!node) return
    const measure = () =>
      setRoom({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const frame = room && placeFrame(place, size, room)

  const handle = (direction?: Direction) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !frame) return
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      gesture.current = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        start: frame,
        direction,
      }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = gesture.current
      if (held?.pointer !== event.pointerId || !room) return
      const by = { x: event.clientX - held.x, y: event.clientY - held.y }
      const { x, y, width } = held.direction
        ? resizeFrame(held.start, held.direction, by, size, room)
        : moveFrame(held.start, by, room)
      placePlayer(preview.kind, { x, y, width })
    },
    onLostPointerCapture: () => {
      gesture.current = undefined
    },
  })
  // A press on a button isn't the start of a drag.
  const keepPress = {
    onPointerDown: (event: PointerEvent<HTMLElement>) =>
      event.stopPropagation(),
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-30" ref={area}>
      {frame && (
        <section
          aria-label={label}
          className="pointer-events-auto absolute animate-appear select-none motion-reduce:animate-none"
          style={{
            left: frame.x,
            top: frame.y,
            width: frame.width,
            height: frame.height,
          }}
        >
          <div className="absolute inset-0 overflow-hidden rounded-xl bg-muted shadow-2xl">
            {children(frame)}
          </div>
          <div className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-border ring-inset" />
          {EDGES.map(({ direction, className }) => (
            <div
              className={cn("absolute touch-none", className)}
              key={direction}
              role="presentation"
              {...handle(direction)}
            />
          ))}
          <div
            className="group absolute top-2 right-2 z-30 size-3 cursor-grab touch-none active:cursor-grabbing"
            {...handle()}
          >
            <span
              className={cn(
                "absolute top-0 right-0 size-2 rounded-full shadow-sm ring-1 ring-background/70 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 motion-reduce:transition-none",
                isRecording
                  ? "bg-destructive motion-safe:animate-pulse"
                  : "bg-foreground/25"
              )}
            >
              {isRecording && <span className="sr-only">Recording</span>}
            </span>
            <div className="pointer-events-none absolute top-0 right-0 flex items-center gap-0.5 rounded-lg border bg-popover/90 p-0.5 opacity-0 shadow-lg backdrop-blur-xl transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 motion-reduce:transition-none">
              <TopbarAction
                className="size-6"
                label="Open beside the chat"
                onClick={() => {
                  closePlayer(chatId)
                  onOpenInPanel()
                }}
                {...keepPress}
              >
                <PanelRight />
              </TopbarAction>
              {isDesktopApp && (
                <TopbarAction
                  className="size-6"
                  label="Keep over other apps"
                  onClick={() => {
                    const { width, height } = frame
                    openPopout(
                      chatId,
                      preview,
                      { title, from },
                      { width, height }
                    ).catch((error: unknown) =>
                      showError(error, "Couldn’t open the small window")
                    )
                  }}
                  {...keepPress}
                >
                  <PictureInPicture2 />
                </TopbarAction>
              )}
              <TopbarAction
                className="size-6"
                label="Close floating preview"
                onClick={() => closePlayer(chatId)}
                {...keepPress}
              >
                <X />
              </TopbarAction>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { toast } from "@repo/ui/components/toast"
import { cn } from "@repo/ui/lib/utils"
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Ellipsis,
  ExternalLink,
  MousePointerClick,
  PictureInPicture2,
  RotateCw,
  RotateCwSquare,
  Square,
  SunMoon,
  TabletSmartphone,
  Video,
  X,
} from "lucide-react"
import { type FormEvent, type RefObject, useState } from "react"

import { TopbarAction } from "@/components/topbar-action"
import { useNow } from "@/hooks/use-now"
import {
  getPage,
  openPage,
  reloadTab,
  setColorScheme,
  setViewport,
  startRecording,
  touch,
  visit,
} from "@/lib/browser/engine"
import type { BrowserPage } from "@/lib/browser/page"
import { attachPicture, attachRecording } from "@/lib/browser/save"
import type { BrowserTab } from "@/lib/browser/store"
import { addressOrSearch, shortAddress } from "@/lib/browser/url"
import {
  describeViewport,
  FILL,
  type ViewportPreset,
  viewportPresetIds,
  viewportPresets,
} from "@/lib/browser/viewport"
import { formatClock } from "@/lib/chat/media"
import { showError } from "@/lib/errors"
import { openLink } from "@/lib/external"

interface Props {
  tab: BrowserTab
  address: RefObject<HTMLInputElement | null>
  isPicking: boolean
  onPick: (isPicking: boolean) => void
  /** Whether it floats over its chat already. */
  isFloating: boolean
  onFloat: () => void
}

/** Goes to what was typed in the address bar, and hands the page the keys. */
export function goToTyped(id: string, typed: string): void {
  const url = addressOrSearch(typed)
  if (!url) return
  // The page itself says when it can't be opened.
  visit(id, url).catch(() => undefined)
}

/** The browser's controls, in one row like T3 Code's. */
export function BrowserToolbar({
  tab,
  address,
  isPicking,
  onPick,
  isFloating,
  onFloat,
}: Props) {
  const { id, chatId, url, page, recording, viewport, colorScheme } = tab
  const [typed, setTyped] = useState<string>()
  const [isBusy, setBusy] = useState(false)
  const now = useNow(recording !== undefined)
  const isBlank = url === "about:blank"

  function act(run: (page: BrowserPage) => Promise<unknown>, title: string) {
    const open = getPage(id)
    if (!open) return
    touch(id)
    run(open).catch((error: unknown) => showError(error, title))
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!typed?.trim()) return
    goToTyped(id, typed)
    address.current?.blur()
  }

  /** Runs one thing at a time, so a second click doesn't repeat it. */
  async function once(run: () => Promise<void>, title: string): Promise<void> {
    if (isBusy) return
    setBusy(true)
    try {
      await run()
    } catch (error) {
      showError(error, title)
    } finally {
      setBusy(false)
    }
  }

  const capture = () =>
    once(async () => {
      const picture = await (await openPage(id)).capture("png")
      attachPicture(chatId, picture, "browser-screenshot.png")
      toast.success("Screenshot added to the chat’s message")
    }, "Couldn’t take the screenshot")

  const record = () =>
    recording
      ? once(async () => {
          await attachRecording(tab)
          toast.success("Recording added to the chat’s message")
        }, "Couldn’t save the recording")
      : once(() => startRecording(id, "person"), "Couldn’t record the page")

  const isLandscape = viewport.mode === "preset" && viewport.isLandscape
  const size = (next: Parameters<typeof setViewport>[1]) => {
    setViewport(id, next).catch((error: unknown) =>
      showError(error, "Couldn’t resize the page")
    )
  }

  return (
    <form
      aria-label="Browser controls"
      className="relative flex h-10 shrink-0 items-center gap-0.5 border-b px-2"
      onSubmit={submit}
    >
      <TopbarAction
        disabled={!page?.canGoBack}
        label="Back"
        onClick={() => act((page) => page.go(-1), "Couldn’t go back")}
        type="button"
      >
        <ArrowLeft />
      </TopbarAction>
      <TopbarAction
        className="@max-md/browser:hidden"
        disabled={!page?.canGoForward}
        label="Forward"
        onClick={() => act((page) => page.go(1), "Couldn’t go forward")}
        type="button"
      >
        <ArrowRight />
      </TopbarAction>
      <TopbarAction
        disabled={isBlank}
        label={page?.isLoading ? "Stop" : "Reload"}
        onClick={() => {
          if (page?.isLoading) {
            act((page) => page.stop(), "Couldn’t stop the page")
            return
          }
          touch(id)
          reloadTab(id).catch((error: unknown) =>
            showError(error, "Couldn’t reload the page")
          )
        }}
        type="button"
      >
        {page?.isLoading ? <X /> : <RotateCw />}
      </TopbarAction>
      <InputGroup className="group/address mx-1 h-7 min-w-0 flex-1 rounded-lg">
        <InputGroupInput
          aria-label="Search or enter an address"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          className="h-7 truncate text-xs"
          onBlur={() => setTyped(undefined)}
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => {
            const field = event.currentTarget
            setTyped(isBlank ? "" : url)
            // Once it shows the whole address.
            queueMicrotask(() => field.select())
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            event.currentTarget.blur()
          }}
          placeholder="Search or enter an address"
          ref={address}
          spellCheck={false}
          value={typed ?? shortAddress(url)}
        />
        {!isBlank && typed === undefined && (
          <InputGroupAddon
            align="inline-end"
            className="opacity-0 transition-opacity group-focus-within/address:opacity-100 group-hover/address:opacity-100 motion-reduce:transition-none"
          >
            <Button
              aria-label="Open in your browser"
              className="size-5 text-muted-foreground"
              onClick={() => openLink(url)}
              size="icon-xs"
              title="Open in your browser"
              type="button"
              variant="ghost"
            >
              <ExternalLink className="size-3" />
            </Button>
          </InputGroupAddon>
        )}
      </InputGroup>
      <TopbarAction
        aria-pressed={isPicking}
        className="aria-pressed:bg-accent aria-pressed:text-primary"
        disabled={!page || isBlank}
        label={isPicking ? "Stop commenting" : "Comment on the page"}
        onClick={() => onPick(!isPicking)}
        shortcut={isPicking ? "Esc" : undefined}
        type="button"
      >
        <MousePointerClick />
      </TopbarAction>
      {recording ? (
        <Button
          className="gap-1.5 px-2 font-mono text-xs text-destructive tabular-nums"
          disabled={isBusy}
          onClick={() => void record()}
          size="sm"
          title={
            recording.by === "agent"
              ? "The agent is recording. Click to stop it."
              : "Stop recording"
          }
          type="button"
          variant="ghost"
        >
          <Square className="size-2.5 fill-current motion-safe:animate-pulse" />
          {formatClock(Math.max(0, now - recording.startedAt) / 1000)}
        </Button>
      ) : (
        <TopbarAction
          disabled={!page || isBlank || isBusy}
          label="Screenshot. Shift-click to record"
          onClick={(event) => void (event.shiftKey ? record() : capture())}
          type="button"
        >
          <Camera />
        </TopbarAction>
      )}
      <TopbarAction
        aria-pressed={isFloating}
        className="aria-pressed:bg-accent aria-pressed:text-primary"
        label={isFloating ? "Close floating preview" : "Float over the chat"}
        onClick={onFloat}
        type="button"
      >
        <PictureInPicture2 />
      </TopbarAction>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="More"
              className="text-muted-foreground hover:text-foreground"
              size="icon-sm"
              title="More"
              type="button"
              variant="ghost"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem
            disabled={!page || isBlank || isBusy}
            onClick={() => void record()}
          >
            {recording ? <Square /> : <Video />}
            {recording ? "Stop recording" : "Record the page"}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={isBlank} onClick={() => openLink(url)}>
            <ExternalLink /> Open in your browser
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <TabletSmartphone />
              <span className="truncate">{describeViewport(viewport)}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-h-80 w-72">
              <DropdownMenuRadioGroup
                onValueChange={(value: string) =>
                  size(
                    value === "fill"
                      ? FILL
                      : {
                          mode: "preset",
                          preset: value as ViewportPreset,
                          isLandscape,
                        }
                  )
                }
                value={
                  viewport.mode === "preset" ? viewport.preset : viewport.mode
                }
              >
                <DropdownMenuRadioItem value="fill">
                  Fill the view
                </DropdownMenuRadioItem>
                {viewportPresetIds.map((preset) => {
                  const { label, width, height } = viewportPresets[preset]
                  return (
                    <DropdownMenuRadioItem key={preset} value={preset}>
                      <span className="min-w-0 truncate">{label}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                        {width} × {height}
                      </span>
                    </DropdownMenuRadioItem>
                  )
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {viewport.mode === "preset" && (
            <DropdownMenuItem
              onClick={() => size({ ...viewport, isLandscape: !isLandscape })}
            >
              <RotateCwSquare /> Turn to{" "}
              {isLandscape ? "portrait" : "landscape"}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex items-center gap-2">
              <SunMoon className="size-3.5" /> Page appearance
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              onValueChange={(value: string) => {
                setColorScheme(id, value as "system" | "light" | "dark").catch(
                  (error: unknown) =>
                    showError(error, "Couldn’t change the page’s appearance")
                )
              }}
              value={colorScheme ?? "system"}
            >
              <DropdownMenuRadioItem value="system">
                System
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 -bottom-px h-0.5 origin-left bg-primary transition-[scale,opacity] ease-out motion-reduce:transition-none",
          page?.isLoading
            ? "scale-x-90 opacity-100 duration-[8s]"
            : "scale-x-100 opacity-0 duration-300"
        )}
      />
    </form>
  )
}

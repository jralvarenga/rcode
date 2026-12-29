import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { type FormEvent, useEffect, useRef } from "react"
import { z } from "zod"
import { saveAttachment } from "@/lib/agents/session"
import { getPage, touch } from "@/lib/browser/engine"
import type { Dialog, PageState } from "@/lib/browser/page"
import type { BrowserTab } from "@/lib/browser/store"
import { shortAddress } from "@/lib/browser/url"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"

interface Props {
  tab: BrowserTab
  dialog: Dialog | undefined
  chooser: PageState["chooser"]
}

/** What a page asks before it goes on: a dialog, or files. */
export function PagePrompt({ tab, dialog, chooser }: Props) {
  const { id, chatId, url } = tab
  const answer = useRef<HTMLInputElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const site = shortAddress(url).split("/")[0] || "This page"

  // Someone typing elsewhere, like in the composer, would answer it by accident.
  useEffect(() => {
    if (!dialog) return
    const { activeElement } = document
    const isFree =
      !activeElement ||
      activeElement === document.body ||
      root.current?.parentElement?.contains(activeElement)
    if (isFree) (answer.current ?? confirm.current)?.focus()
  }, [dialog])

  function reply(accept: boolean): void {
    touch(id)
    getPage(id)
      ?.answerDialog(accept, answer.current?.value)
      .catch((error: unknown) => showError(error, "Couldn’t answer the page"))
  }

  async function upload(chosen: File[]): Promise<void> {
    const page = getPage(id)
    if (!page || chosen.length === 0) return
    // The browser reads them from disk, so the chat keeps a copy.
    const names = await Promise.all(
      chosen.map((file) => saveAttachment(chatId, file))
    )
    const paths = await callDesktop(
      "browser_chat_files",
      { chatId, names },
      z.array(z.string())
    )
    await page.upload(paths, undefined)
  }

  return (
    <div
      className="absolute inset-0 z-20 flex items-start justify-center bg-background/40 p-4"
      ref={root}
    >
      {dialog ? (
        <form
          aria-label={`${site} says`}
          className="flex w-full max-w-sm flex-col gap-3 rounded-xl border bg-popover p-4 text-sm text-popover-foreground shadow-lg"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            reply(true)
          }}
        >
          <p className="text-xs text-muted-foreground">
            {dialog.type === "beforeunload"
              ? "Leave this page?"
              : `${site} says`}
          </p>
          <p className="max-h-40 scroll-fade overflow-y-auto break-words whitespace-pre-wrap">
            {dialog.type === "beforeunload"
              ? "Changes you made may not be saved."
              : dialog.message}
          </p>
          {dialog.type === "prompt" && (
            <Input
              aria-label="Answer"
              defaultValue={dialog.defaultValue}
              ref={answer}
            />
          )}
          <div className="flex justify-end gap-2">
            {dialog.type !== "alert" && (
              <Button
                onClick={() => reply(false)}
                size="sm"
                type="button"
                variant="outline"
              >
                {dialog.type === "beforeunload" ? "Stay" : "Cancel"}
              </Button>
            )}
            <Button ref={confirm} size="sm" type="submit">
              {dialog.type === "beforeunload" ? "Leave" : "OK"}
            </Button>
          </div>
        </form>
      ) : (
        <fieldset className="flex items-center gap-2 rounded-xl border bg-popover py-2 pr-2 pl-4 text-sm text-popover-foreground shadow-lg">
          <span>{site} wants a file</span>
          <input
            className="hidden"
            multiple={chooser?.isMultiple}
            onChange={(event) => {
              const chosen = Array.from(event.currentTarget.files ?? [])
              event.currentTarget.value = ""
              upload(chosen).catch((error: unknown) =>
                showError(error, "Couldn’t give the page your files")
              )
            }}
            ref={files}
            type="file"
          />
          <Button
            onClick={() => getPage(id)?.closeChooser()}
            size="sm"
            variant="ghost"
          >
            Cancel
          </Button>
          <Button onClick={() => files.current?.click()} size="sm">
            Choose…
          </Button>
        </fieldset>
      )}
    </div>
  )
}

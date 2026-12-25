import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { type ReactNode, useRef } from "react"
import { z } from "zod"

import { CommandBlock } from "@/components/terminal/command-block"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { closeTabs, terminalTab } from "@/lib/chat/tabs"
import { callDesktop } from "@/lib/desktop"
import {
  appName,
  commandAgentName,
  terminalName,
} from "@/lib/terminal/describe"
import { refreshTerminals } from "@/lib/terminal/queries"
import {
  askFirst,
  type TerminalRequest,
  useTerminalRequest,
} from "@/lib/terminal/requests"

const failures: Record<TerminalRequest["kind"], string> = {
  stop: "Couldn’t stop it",
  kill: "Couldn’t kill the terminal",
  move: "Couldn’t move it to rcode",
}

/** Asks before ending something in a terminal, here or in another app. */
export function TerminalDialogs() {
  const asking = useTerminalRequest((state) => state.asking)
  // What it says stays while the dialog fades out.
  const last = useRef(asking)
  if (asking) last.current = asking
  const request = asking ?? last.current
  const { openPlan } = useTerminalActions()
  const { close } = useTabActions()

  const { mutate, isPending } = useMutation({
    mutationFn: async (confirmed: TerminalRequest) => {
      const { id } = confirmed.terminal
      const running =
        (confirmed.kind === "stop" ? confirmed.server?.job : undefined) ??
        confirmed.terminal.running
      if (confirmed.kind === "kill") {
        await callDesktop("kill_terminal", { id }, z.null())
      } else if (running !== null) {
        await callDesktop("stop_terminal", { id, running }, z.null())
      }
    },
    onSuccess: async (_, confirmed) => {
      const tab = terminalTab(confirmed.terminal.id)
      if (confirmed.kind === "move") {
        // The new one takes its place on screen.
        openPlan(confirmed.plan)
        closeTabs([tab])
      } else if (confirmed.kind === "kill") await close([tab])
    },
    onSettled: () => {
      askFirst(undefined)
      return refreshTerminals()
    },
    meta: { errorTitle: request ? failures[request.kind] : undefined },
  })
  const text = request && describe(request)

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open && !isPending) askFirst(undefined)
      }}
      open={asking !== undefined}
    >
      {request && text && (
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{text.title}</AlertDialogTitle>
            <AlertDialogDescription className="break-words">
              {text.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {request.kind === "move" && (
            <CommandBlock command={request.plan.command} />
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <Button
              disabled={isPending}
              onClick={() => mutate(request)}
              variant={request.kind === "move" ? "default" : "destructive"}
            >
              {isPending && <Spinner />}
              {text.action}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
}

/** What a request does, in the words of the person. */
function describe(request: TerminalRequest): {
  title: string
  body: ReactNode
  action: string
} {
  const { kind, terminal } = request
  const { command, conversation, hostsApp, servers } = terminal
  const app = appName(terminal)
  const agent = commandAgentName(command)
  const name = terminalName(terminal)
  const what = (
    <span className="font-medium text-foreground">
      {name.length > 80 ? `${name.slice(0, 80)}…` : name}
    </span>
  )
  const busy = conversation?.isWorking
    ? ` ${agent ?? "The agent"} is working right now, and what it’s doing will be cut off.`
    : ""
  const host = hostsApp ? " rcode runs in it, so rcode will quit too." : ""

  if (kind === "move") {
    return request.plan.kind === "resume"
      ? {
          title: "Continue this session here?",
          body: (
            <>
              {what} ends in {app} and goes on in rcode with its whole
              conversation.{busy}
            </>
          ),
          action: "Continue here",
        }
      : {
          title: "Move this command here?",
          body: (
            <>
              {what} stops in {app} and starts again in rcode, in the same
              folder. Variables set by hand over there don’t come along.
            </>
          ),
          action: "Move here",
        }
  }
  if (kind === "stop" && request.server) {
    const { name: serverName, port } = request.server
    return {
      title: `Stop ${serverName}?`,
      body: (
        <>
          Port {port} will stop answering. {what} goes on in {app}.
        </>
      ),
      action: "Stop",
    }
  }
  const ports = servers.map(({ port }) => port)
  const serves =
    ports.length > 0
      ? ` ${ports.length > 1 ? "Ports" : "Port"} ${new Intl.ListFormat("en").format(ports.map(String))} will stop answering.`
      : ""
  if (kind === "stop") {
    return {
      title: agent ? `Stop ${agent}?` : "Stop this command?",
      body: (
        <>
          {what} ends
          {terminal.kind === "agent"
            ? `. ${app} started it.`
            : `, and its terminal stays open in ${app}.`}
          {serves}
          {busy}
          {host}
        </>
      ),
      action: "Stop",
    }
  }
  return {
    title: "Kill this terminal?",
    body: command ? (
      <>
        {what} and everything else in it ends, and it closes in {app}.{serves}
        {busy}
        {host}
      </>
    ) : (
      <>
        It closes in {app}. Nothing runs in it now.{host}
      </>
    ),
    action: "Kill terminal",
  }
}

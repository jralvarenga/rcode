import { useMemo } from "react"
import { z } from "zod"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { openTab, terminalTab } from "@/lib/chat/tabs"
import { insideFolder } from "@/lib/chat/workspaces"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { useProjectStore } from "@/lib/projects/store"
import { appName } from "@/lib/terminal/describe"
import { askFirst } from "@/lib/terminal/requests"
import {
  APP_SCOPE,
  openTerminal,
  projectScope,
  requestClose,
} from "@/lib/terminal/store"
import {
  type ListedTerminal,
  type TakeoverPlan,
  type TerminalServer,
  takeoverPlanSchema,
} from "@/models/terminal"

/** Whose terminals a folder's go with: its project's, or the app's. */
function scopeOf(folder: string | undefined): string {
  const project =
    folder !== undefined &&
    useProjectStore
      .getState()
      .projects.find(({ folders }) =>
        folders.some((one) => one === folder || insideFolder(folder, one))
      )
  return project ? projectScope(project.id) : APP_SCOPE
}

/** What can be done with any terminal, from anywhere. */
export function useTerminalActions() {
  const { goTo } = useTabActions()

  return useMemo(() => {
    /** Shows a terminal in a tab of its own, to keep. */
    function showInTab(id: string): void {
      openTab(terminalTab(id))
      void goTo(terminalTab(id))
    }

    /** Opens a new terminal in a tab, running a command when given. */
    function open(folder?: string, command?: string, scope?: string): void {
      showInTab(openTerminal(scope ?? scopeOf(folder), folder, command))
    }

    function openPlan({ folder, command }: TakeoverPlan): void {
      open(folder ?? undefined, command)
    }

    /** Brings what runs outside into rcode, asking first when it ends there. */
    async function takeOver(terminal: ListedTerminal): Promise<void> {
      try {
        const plan = await callDesktop(
          "plan_takeover",
          { id: terminal.id },
          takeoverPlanSchema
        )
        if (plan.kind === "attach") openPlan(plan)
        else askFirst({ kind: "move", terminal, plan })
      } catch (error) {
        showError(error, "Couldn’t open it in rcode")
      }
    }

    /** Ends the command, or a server of its own when that's what is meant. */
    function stop(terminal: ListedTerminal, server?: TerminalServer): void {
      const isApart = server !== undefined && server.job !== null
      askFirst({ kind: "stop", terminal, server: isApart ? server : undefined })
    }

    /** Ends a terminal. rcode's own close at once when nothing runs. */
    function kill(terminal: ListedTerminal): void {
      if (terminal.kind === "own") void requestClose(terminal.id)
      else askFirst({ kind: "kill", terminal })
    }

    function showApp(terminal: ListedTerminal): void {
      callDesktop("show_terminal_app", { pid: terminal.pid }, z.null()).catch(
        (error: unknown) =>
          showError(error, `Couldn’t show ${appName(terminal)}`)
      )
    }

    return {
      showInTab,
      open,
      openPlan,
      takeOver,
      stop,
      kill,
      showApp,
    }
  }, [goTo])
}

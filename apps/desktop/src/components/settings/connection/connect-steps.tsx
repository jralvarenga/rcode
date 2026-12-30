import { Button } from "@repo/ui/components/button"
import type { ReactNode } from "react"

import { Step } from "@/components/settings/connection/step"

type StepKind = "install" | "signIn"

interface Props {
  name: string
  cli: string
  isInstalled: boolean
  installCommand: string
  /** What signing in involves. */
  signInHint: ReactNode
  signInAction?: ReactNode
  isBusy: boolean
  /** The step that is running or failed, and what to show under it. */
  taskKind: StepKind | "update" | undefined
  task: ReactNode
  onStart: (kind: StepKind) => void
}

/** The way to a first account: install the CLI, then sign in to it. */
export function ConnectSteps({
  name,
  cli,
  isInstalled,
  installCommand,
  signInHint,
  signInAction,
  isBusy,
  taskKind,
  task,
  onStart,
}: Props) {
  return (
    <ol className="flex flex-col">
      <Step
        number={1}
        state={isInstalled ? "done" : "current"}
        title={isInstalled ? `${cli} is installed` : `Install ${cli}`}
        description={
          isInstalled || taskKind === "install" ? null : (
            <code className="font-mono text-xs wrap-anywhere select-text">
              {installCommand}
            </code>
          )
        }
        action={
          isInstalled || isBusy ? null : (
            <Button
              size="sm"
              aria-label={`Install ${cli}`}
              onClick={() => onStart("install")}
            >
              Install
            </Button>
          )
        }
      >
        {taskKind === "install" ? task : null}
      </Step>
      <Step
        number={2}
        state={isInstalled ? "current" : "upcoming"}
        title={`Sign in to ${name}`}
        description={taskKind === "signIn" ? null : signInHint}
        action={
          isInstalled && !isBusy
            ? (signInAction ?? (
                <Button
                  size="sm"
                  aria-label={`Sign in to ${name}`}
                  onClick={() => onStart("signIn")}
                >
                  Sign in
                </Button>
              ))
            : null
        }
      >
        {taskKind === "signIn" ? task : null}
      </Step>
    </ol>
  )
}

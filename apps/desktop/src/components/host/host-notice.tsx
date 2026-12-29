import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { SignInForm } from "@/components/host/sign-in-form"
import { UnpluggedCat } from "@/components/mascot/unplugged-cat"
import { useOpenComputer } from "@/hooks/computers/use-computers"
import { useErrorToast } from "@/hooks/use-error-toast"
import { useHost } from "@/lib/host/host"
import { chooseServer } from "@/lib/host/server"
import { isWeb } from "@/lib/host/web"

/** Starts the page over, which connects again. */
function connectAgain(): void {
  window.location.reload()
}

/**
 * Takes the whole window while it can't show the chats: another window has
 * them, or their server is gone (FR-RM-2). It says how to get them back.
 */
export function HostNotice() {
  const { status, computer, error } = useHost()
  const goBack = useOpenComputer()
  const leaveServer = useMutation({
    mutationFn: () => chooseServer({ isEnabled: false, startsAtLogin: false }),
    meta: { errorTitle: "Couldn’t go on without the server" },
  })
  useErrorToast(
    status === "lost" || status === "signedOut" ? error : undefined,
    status === "signedOut"
      ? "Couldn’t sign in"
      : computer
        ? `Couldn’t reach ${computer.name}`
        : "Couldn’t reach rcode’s server"
  )
  const back = computer && !isWeb && (
    <Button
      disabled={goBack.isPending}
      onClick={() => goBack.mutate([undefined])}
      variant="outline"
    >
      Back to this computer
    </Button>
  )

  if (status === "signedOut") {
    return (
      <Notice actions={<SignInForm />} title="Sign in to rcode">
        On the computer rcode runs on, run{" "}
        <code className="font-mono whitespace-nowrap text-foreground">
          rcode pair --browser
        </code>{" "}
        or choose “Pair a browser” in Settings → Remote access. Then type the
        code here.
      </Notice>
    )
  }
  if (status === "taken") {
    return (
      <Notice
        actions={
          <>
            <Button onClick={connectAgain}>Use here</Button>
            {back}
          </>
        }
        title="Open in another window"
      >
        {computer
          ? `${computer.name}’s chats went to another window. They can be in one at a time.`
          : "Your chats went to another window. They can be in one at a time."}
      </Notice>
    )
  }
  if (status === "lost") {
    return (
      <Notice
        actions={
          <>
            <Button onClick={connectAgain}>Try again</Button>
            {back}
            {!computer && (
              <Button
                disabled={leaveServer.isPending}
                onClick={() => leaveServer.mutate()}
                variant="outline"
              >
                Run without the server
              </Button>
            )}
          </>
        }
        title={
          computer ? `${computer.name} is out of reach` : "The server stopped"
        }
      >
        {computer
          ? "It opens again as soon as it answers. Check that it’s on and rcode runs there as a server."
          : "rcode runs your chats in a server, and it doesn’t answer."}
      </Notice>
    )
  }
  return (
    <Notice
      actions={back}
      isWaiting
      title={`Connecting to ${computer?.name ?? "rcode"}`}
    >
      This can take a moment.
    </Notice>
  )
}

interface NoticeProps {
  title: string
  isWaiting?: boolean
  children: ReactNode
  actions: ReactNode
}

function Notice({ title, isWaiting = false, children, actions }: NoticeProps) {
  return (
    <div className="flex h-svh flex-col bg-background">
      <div className="h-10 shrink-0" data-tauri-drag-region />
      <div className="flex min-h-0 flex-1 scroll-fade flex-col items-center overflow-y-auto p-6">
        <div className="my-auto flex animate-appear flex-col items-center text-center motion-reduce:animate-none">
          {isWaiting ? (
            <Spinner className="size-6" />
          ) : (
            <UnpluggedCat plug="out" />
          )}
          <div className="mt-8 flex flex-col gap-1.5" role="status">
            <h1 className="text-xl font-medium">{title}</h1>
            <p className="max-w-sm text-muted-foreground">{children}</p>
          </div>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {actions}
          </div>
        </div>
      </div>
    </div>
  )
}

import { Avatar, AvatarFallback } from "@repo/ui/components/avatar"
import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { TabsContent } from "@repo/ui/components/tabs"
import { UserRound } from "lucide-react"
import { useState } from "react"

import { ErrorDetails } from "@/components/error-details"
import { LoadFailed } from "@/components/load-failed"
import { SignOutConfirm } from "@/components/settings/accounts/sign-out-confirm"
import { Panel } from "@/components/settings/connection/panel"
import { PanelSkeleton } from "@/components/settings/connection/panel-skeleton"
import { ConnectSignIn } from "@/components/settings/remote/connect-sign-in"
import {
  useConnectSignInWay,
  useConnectStatus,
  useSignInConnect,
  useSignOutConnect,
} from "@/hooks/remote/use-connect"
import { useSettings } from "@/hooks/use-settings"
import type { ConnectStatus } from "@/models/remote"

/** The T3 Code account, which T3 Connect uses (FR-RM-1). */
export function T3Panel() {
  const { data: status, isError, refetch } = useConnectStatus()

  return (
    <TabsContent value="t3">
      {status ? (
        <Panel
          name="T3 Code"
          title={status.account ? "T3 Code account" : "Connect T3 Code"}
          description="Only connects rcode to T3 Code, so its apps can reach your chats once you turn on T3 Connect. rcode itself needs no account, and isn’t affiliated with T3."
          message={null}
          status={status.account ? "Signed in" : "Signed out"}
          step={`${status.account} ${status.phase.kind}`}
        >
          <T3Account status={status} />
        </Panel>
      ) : isError ? (
        <section aria-label="T3 Code">
          <LoadFailed refetch={refetch} title="Couldn’t check T3 Code">
            The T3 Code account isn’t available right now.
          </LoadFailed>
        </section>
      ) : (
        <PanelSkeleton name="T3 Code" />
      )}
    </TabsContent>
  )
}

interface Props {
  status: ConnectStatus
}

function T3Account({ status: { account, isOn, phase } }: Props) {
  const [isConfirming, setIsConfirming] = useState(false)
  const { open } = useSettings()
  const signInWay = useConnectSignInWay()
  const signIn = useSignInConnect()
  const signOut = useSignOutConnect()
  const isBusy = signIn.isPending || signOut.isPending

  if (phase.kind === "signingIn") {
    return <ConnectSignIn code={phase.code} url={phase.url} />
  }

  const problem =
    phase.kind === "stopped" && phase.needsSignIn ? phase.reason : null
  const needsSignIn = !account || problem !== null
  return (
    <div className="flex flex-col">
      <div className="flex min-h-16 items-center gap-4 py-3">
        <Avatar size="lg">
          <AvatarFallback>
            {account ? (
              account.charAt(0).toUpperCase()
            ) : (
              <UserRound className="size-4" />
            )}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm leading-6 font-medium">
            {account ?? "Not signed in"}
          </p>
          {isConfirming ? (
            <p className="text-muted-foreground">
              {isOn
                ? "Sign out? This also turns off T3 Connect."
                : "Sign out of this account on this computer?"}
            </p>
          ) : problem ? (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              Needs attention
              <ErrorDetails
                message={problem}
                title="Couldn’t sign in to T3 Code"
              />
            </p>
          ) : (
            <p className="text-muted-foreground">
              {account
                ? `T3 Connect is ${isOn ? "on" : "off"}`
                : "Opens T3 Code’s sign-in page in your browser."}
            </p>
          )}
        </div>
        {isConfirming ? (
          <SignOutConfirm
            isPending={signOut.isPending}
            isDisabled={isBusy}
            onCancel={() => setIsConfirming(false)}
            onConfirm={() =>
              signOut.mutate(undefined, {
                onSettled: () => setIsConfirming(false),
              })
            }
          />
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            {account && (
              <Button
                disabled={isBusy}
                onClick={() => setIsConfirming(true)}
                size="sm"
                variant="ghost"
              >
                Sign out
              </Button>
            )}
            {needsSignIn ? (
              <Button
                disabled={isBusy}
                onClick={() => signIn.mutate(signInWay)}
                size="sm"
              >
                {signIn.isPending && <Spinner />}
                {account ? "Sign in again" : "Sign in to T3 Code"}
              </Button>
            ) : (
              <Button
                onClick={() => open("remote")}
                size="sm"
                variant={isOn ? "outline" : "default"}
              >
                {isOn ? "Manage T3 Connect" : "Set up T3 Connect"}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

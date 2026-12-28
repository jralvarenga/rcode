import { Button } from "@repo/ui/components/button"

import { OneTimeCode } from "@/components/settings/accounts/one-time-code"
import { T3Mark } from "@/components/settings/accounts/t3-mark"
import {
  useCancelConnectSignIn,
  useSignInConnect,
} from "@/hooks/remote/use-connect"
import { showError } from "@/lib/errors"
import { openLink } from "@/lib/external"

interface Props {
  url: string
  /** What to type there. Without one, this computer's browser comes back. */
  code: string | null
}

/** Waits for the person to sign in to T3 Code, in the row of the account. */
export function ConnectSignIn({ url, code }: Props) {
  const cancel = useCancelConnectSignIn()
  const signIn = useSignInConnect()
  const isBusy = signIn.isPending || cancel.isPending

  async function copyAndOpen(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code)
    } catch (error) {
      showError(error, "Couldn’t copy the code")
    }
    openLink(url)
  }

  return (
    <div className="flex flex-col">
      <div className="flex min-h-16 items-center gap-4 py-3">
        <T3Mark isWaiting />
        <div className="min-w-0 flex-1" role="status">
          <p className="text-sm leading-6 font-medium">
            {code ? "Enter this code in T3 Code" : "Continue in your browser"}
          </p>
          <p className="text-muted-foreground">
            {code
              ? "On its sign-in page, from any device."
              : "Waiting for you to sign in to T3 Code."}
          </p>
        </div>
        <Button
          className="text-muted-foreground"
          disabled={isBusy}
          onClick={() => cancel.mutate()}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
      </div>
      {/* Lines up with the text beside the mark. */}
      <div className="pb-3 pl-14">
        {code ? (
          <div className="flex flex-col items-start gap-4 pt-1">
            <OneTimeCode code={code} />
            <Button
              disabled={isBusy}
              onClick={() => void copyAndOpen(code)}
              size="sm"
            >
              Copy code and open page
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground">
            Nothing opened?{" "}
            <Button
              className="h-auto p-0 font-normal underline decoration-foreground/25 hover:decoration-foreground"
              onClick={() => openLink(url)}
              variant="link"
            >
              Open the page again
            </Button>{" "}
            or{" "}
            <Button
              className="h-auto p-0 font-normal underline decoration-foreground/25 hover:decoration-foreground"
              disabled={isBusy}
              onClick={() => signIn.mutate("code")}
              variant="link"
            >
              use a code
            </Button>
            .
          </p>
        )}
      </div>
    </div>
  )
}

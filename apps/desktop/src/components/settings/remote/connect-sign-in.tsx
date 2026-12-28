import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { Copy, ExternalLink } from "lucide-react"

import { OneTimeCode } from "@/components/settings/accounts/one-time-code"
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

/** Waits for the person to sign in to T3. */
export function ConnectSignIn({ url, code }: Props) {
  const cancel = useCancelConnectSignIn()
  const signIn = useSignInConnect()
  const isBusy = signIn.isPending || cancel.isPending

  async function openPage(): Promise<void> {
    if (code) {
      try {
        await navigator.clipboard.writeText(code)
      } catch (error) {
        showError(error, "Couldn’t copy the code")
      }
    }
    openLink(url)
  }

  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border px-4 py-3.5">
      <p className="flex items-center gap-2 font-medium" role="status">
        <Spinner />
        {code ? "Enter this code to sign in" : "Finish signing in to T3"}
      </p>
      {code && <OneTimeCode code={code} />}
      <p className="text-muted-foreground">
        {code
          ? "Open the page on any device. It may say T3 Code instead of rcode."
          : "The page is open in your browser, and may say T3 Code instead of rcode. rcode goes on once you’re done."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={isBusy}
          onClick={() => void openPage()}
          size="sm"
          variant={code ? "default" : "outline"}
        >
          {code ? <Copy /> : <ExternalLink />}
          {code ? "Copy code and open page" : "Open the page again"}
        </Button>
        {!code && (
          <Button
            disabled={isBusy}
            onClick={() => signIn.mutate("code")}
            size="sm"
            variant="ghost"
          >
            Use a code instead
          </Button>
        )}
        <Button
          disabled={isBusy}
          onClick={() => cancel.mutate()}
          size="sm"
          variant="ghost"
        >
          Cancel
        </Button>
      </div>
    </div>
  )
}

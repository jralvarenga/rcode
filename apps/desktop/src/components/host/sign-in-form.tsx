import { Button } from "@repo/ui/components/button"
import { Input } from "@repo/ui/components/input"
import { Spinner } from "@repo/ui/components/spinner"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"

import { signIn } from "@/lib/host/web"

/** Lets a browser in with a code of this server (FR-RM-4). */
export function SignInForm() {
  const [code, setCode] = useState("")
  const enter = useMutation({
    mutationFn: signIn,
    meta: { errorTitle: "Couldn’t sign in" },
    onSuccess: () => window.location.reload(),
  })
  const isBusy = enter.isPending || enter.isSuccess

  return (
    <form
      className="flex w-full max-w-xs gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        enter.mutate(code)
      }}
    >
      <Input
        aria-label="Pairing code"
        autoCapitalize="characters"
        autoComplete="one-time-code"
        autoCorrect="off"
        autoFocus
        className="font-mono"
        onChange={(event) => setCode(event.target.value)}
        placeholder="ABCDEFGHJKLM"
        spellCheck={false}
        value={code}
      />
      <Button disabled={!code.trim() || isBusy} type="submit">
        {isBusy && <Spinner />}
        Sign in
      </Button>
    </form>
  )
}

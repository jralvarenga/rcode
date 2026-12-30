import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/ui/components/dialog"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import { Spinner } from "@repo/ui/components/spinner"
import { Tabs, TabsList, TabsTrigger } from "@repo/ui/components/tabs"
import { useQuery } from "@tanstack/react-query"
import { Link, Terminal } from "lucide-react"
import { useState } from "react"

import {
  usePairComputer,
  usePairSshComputer,
} from "@/hooks/computers/use-computers"
import { fetchSshAliases } from "@/lib/computers/commands"

interface Props {
  isOpen: boolean
  onClose: () => void
}

/** Pairs with another computer by the link its rcode shows. */
export function AddComputer({ isOpen, onClose }: Props) {
  const [link, setLink] = useState("")
  const [host, setHost] = useState("")
  const [method, setMethod] = useState("link")
  const pair = usePairComputer()
  const ssh = usePairSshComputer()
  const usesSsh = method === "ssh"
  const pending = pair.isPending || ssh.isPending
  const aliases = useQuery({
    queryKey: ["ssh-aliases"],
    queryFn: fetchSshAliases,
    enabled: isOpen && usesSsh,
    meta: { errorTitle: "Couldn’t read SSH aliases" },
    retry: false,
  })

  function close(): void {
    setLink("")
    setHost("")
    onClose()
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !pending) close()
      }}
      open={isOpen}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-md">
        <form
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (pending) return
            if (usesSsh) ssh.mutate(host, { onSuccess: close })
            else pair.mutate(link, { onSuccess: close })
          }}
        >
          <div className="flex flex-col gap-1.5">
            <DialogTitle>Add a computer</DialogTitle>
            <DialogDescription>
              {usesSsh
                ? "Use an SSH host or alias. rcode connects with your key or SSH agent."
                : "Open Settings → Remote access → Pair a computer there, then paste its link. On a server, run rcode pair --computer."}
            </DialogDescription>
          </div>
          <Tabs
            onValueChange={(value) => {
              if (value) setMethod(value)
            }}
            value={method}
          >
            <TabsList aria-label="Connection method">
              <TabsTrigger disabled={pending} value="link">
                Pairing link
              </TabsTrigger>
              <TabsTrigger disabled={pending} value="ssh">
                SSH
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {usesSsh ? (
            <InputGroup>
              <InputGroupAddon>
                <Terminal aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="SSH host or alias"
                autoComplete="off"
                disabled={pending}
                list="rcode-ssh-aliases"
                onChange={(event) => setHost(event.target.value)}
                placeholder="user@example.com"
                spellCheck={false}
                value={host}
              />
              <datalist id="rcode-ssh-aliases">
                {aliases.data?.map((alias) => (
                  <option key={alias} value={alias} />
                ))}
              </datalist>
            </InputGroup>
          ) : (
            <InputGroup>
              <InputGroupAddon>
                <Link aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Pairing link"
                autoComplete="off"
                autoFocus
                disabled={pending}
                onChange={(event) => setLink(event.target.value)}
                placeholder="http://100.64.0.2:3783/pair#token=…"
                spellCheck={false}
                value={link}
              />
            </InputGroup>
          )}
          <div className="flex justify-end gap-2">
            <Button
              disabled={pending}
              onClick={close}
              type="button"
              variant="ghost"
            >
              Cancel
            </Button>
            <Button
              disabled={pending || !(usesSsh ? host : link).trim()}
              type="submit"
            >
              {pending && <Spinner />}
              Add
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

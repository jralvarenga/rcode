import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Spinner } from "@repo/ui/components/spinner"
import { Switch } from "@repo/ui/components/switch"
import { cn } from "@repo/ui/lib/utils"
import { Ellipsis, LogIn, LogOut, Pencil, RotateCw, Trash2 } from "lucide-react"
import { useState } from "react"

import { RemoveServerDialog } from "@/components/settings/mcp/remove-server-dialog"
import { ServerIcon } from "@/components/settings/mcp/server-icon"
import {
  useEnableMcpServer,
  useMcpSignIn,
  useMcpStatus,
} from "@/hooks/mcp/use-mcp-servers"
import { describeCheck, describeServer } from "@/lib/mcp/describe"
import type { OwnServer } from "@/models/mcp"

interface Props {
  own: OwnServer
  onEdit: () => void
}

/** One of rcode's servers: where it is, whether it answers, and its controls. */
export function OwnServerRow({ own, onEdit }: Props) {
  const { name, isEnabled, isSignedIn, server } = own
  const [isRemoving, setRemoving] = useState(false)
  const enable = useEnableMcpServer(name)
  const status = useMcpStatus(name, isEnabled)
  const { isPending: isSigningIn, signIn, cancel, signOut } = useMcpSignIn(name)
  const place = describeServer(server)
  const isChecking = isEnabled && status.isFetching
  const check =
    isEnabled && status.data ? describeCheck(status.data) : undefined
  const needsSignIn = isEnabled && status.data?.type === "needsSignIn"
  const state = isSigningIn
    ? "Waiting for your browser"
    : !isEnabled
      ? "Off"
      : isChecking
        ? "Checking"
        : (check?.text ?? "Not checked")
  const tone = isSigningIn || isChecking ? "quiet" : check?.tone

  return (
    <li className="flex min-h-16 items-center gap-3 py-3">
      <ServerIcon name={name} own={own} server={server} />
      <div className={cn("min-w-0 flex-1", !isEnabled && "opacity-70")}>
        <p className="truncate font-medium">{name}</p>
        <p className="flex min-w-0 gap-1.5 text-muted-foreground">
          <span
            className={cn(
              "shrink-0",
              tone === "good" && "text-success",
              tone === "warning" && "text-warning"
            )}
            role="status"
          >
            {state}
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate font-mono text-xs leading-5" title={place}>
            {place}
          </span>
        </p>
      </div>
      {isSigningIn ? (
        <Button onClick={cancel} size="sm" variant="outline">
          <Spinner />
          Cancel
        </Button>
      ) : (
        needsSignIn &&
        !isChecking && (
          <Button onClick={signIn} size="sm" variant="outline">
            <LogIn />
            Sign in
          </Button>
        )
      )}
      <Switch
        aria-label={`Give ${name} to every agent`}
        checked={isEnabled}
        disabled={enable.isPending}
        onCheckedChange={(checked) => enable.mutate(checked)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Options for ${name}`}
              className="text-muted-foreground"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onClick={onEdit}>
            <Pencil />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!isEnabled || isChecking}
            onClick={() => void status.refetch()}
          >
            <RotateCw />
            Check again
          </DropdownMenuItem>
          {isSignedIn && (
            <DropdownMenuItem onClick={signOut}>
              <LogOut />
              Sign out
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => setRemoving(true)}
            variant="destructive"
          >
            <Trash2 />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RemoveServerDialog
        name={name}
        onOpenChange={setRemoving}
        open={isRemoving}
      />
    </li>
  )
}

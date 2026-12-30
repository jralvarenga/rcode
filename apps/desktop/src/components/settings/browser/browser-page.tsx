import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@repo/ui/components/item"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { ImportWizard } from "@/components/settings/browser/import-wizard"
import {
  useClearSignIns,
  useImportSources,
  useOwnsBrowser,
} from "@/hooks/browser/use-browser-import"
import { blockedText } from "@/lib/browser/import"
import type { ImportSource } from "@/models/browser-import"

/** What a browser's row says under its name. */
function sourceStatus(source: ImportSource): string {
  if (source.unavailable) return blockedText(source.unavailable, source.name)
  const count = source.profiles.length
  if (count === 1) return source.profiles[0]?.name ?? "1 profile"
  return `${count} profiles`
}

/** A browser can't be imported from at all, as opposed to not yet. */
function isUnusable(source: ImportSource): boolean {
  return (
    source.unavailable === "unsupportedPlatform" ||
    source.unavailable === "notInstalled"
  )
}

/** The built-in browser's sign-ins: import them, or clear them. */
export function BrowserPage() {
  const ownsBrowser = useOwnsBrowser()
  const sources = useImportSources()
  const clear = useClearSignIns()
  const [importing, setImporting] = useState<ImportSource>()
  const [isClearing, setIsClearing] = useState(false)

  if (!ownsBrowser) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Sign-ins can only be imported or cleared in this computer’s desktop app,
        with its own chats open and rcode’s server turned off.
      </p>
    )
  }

  const usable = sources.data?.filter((source) => !isUnusable(source)) ?? []

  return (
    <div className="flex max-w-xl flex-col gap-10">
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Import sign-ins</h3>
          <p className="text-muted-foreground">
            Copy your cookies from a browser on this computer, so the sites
            you’re signed in to work in the built-in browser. Agents that use
            the built-in browser will be able to act as you on those sites, and
            so will devices you let operate rcode while its server runs.
          </p>
        </header>
        {sources.isPending ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : sources.isError ? (
          <LoadFailed
            refetch={sources.refetch}
            title="Couldn’t look for browsers"
          >
            The browsers on this computer aren’t available.
          </LoadFailed>
        ) : usable.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-muted-foreground">
            No browser rcode can import from is installed here.
          </p>
        ) : (
          <ItemGroup className="rounded-xl border">
            {usable.map((source) => (
              <Item key={source.id} size="sm">
                <ItemContent>
                  <ItemTitle>{source.name}</ItemTitle>
                  <ItemDescription>{sourceStatus(source)}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button
                    onClick={() => setImporting(source)}
                    size="sm"
                    variant="outline"
                  >
                    Import…
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </section>
      <section className="flex items-center justify-between gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Clear sign-ins</h3>
          <p className="text-muted-foreground">
            Signs the built-in browser out of every site, whether you imported
            the sign-in or signed in there.
          </p>
        </header>
        <Button
          disabled={clear.isPending}
          onClick={() => setIsClearing(true)}
          variant="outline"
        >
          Clear…
        </Button>
      </section>
      {importing && (
        <ImportWizard
          key={importing.id}
          onClose={() => setImporting(undefined)}
          source={importing}
        />
      )}
      <AlertDialog onOpenChange={setIsClearing} open={isClearing}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the browser’s sign-ins?</AlertDialogTitle>
            <AlertDialogDescription>
              The built-in browser closes, and its cookies, site data and cache
              are deleted. Its pages open again signed out. Your other browsers
              stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setIsClearing(false)
                clear.mutate()
              }}
              variant="destructive"
            >
              Clear sign-ins
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

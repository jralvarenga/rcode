import { Button } from "@repo/ui/components/button"
import { Globe, X } from "lucide-react"

import { goToTyped } from "@/components/browser/browser-toolbar"
import { useTerminals } from "@/hooks/terminal/use-terminals"
import { forgetPage, useBrowserStore } from "@/lib/browser/store"
import { shortAddress } from "@/lib/browser/url"
import { serverAddress } from "@/lib/terminal/describe"

/** What a new page offers: the servers on this computer and recent pages. */
export function BrowserStart({ tabId }: { tabId: string }) {
  const { terminals } = useTerminals("servers")
  const recent = useBrowserStore((state) => state.recent)
  const servers = new Map(
    terminals
      .flatMap(({ servers }) => servers)
      .filter(({ isWeb }) => isWeb)
      .map((server) => [server.port, server])
  )
  const row =
    "flex h-9 w-full min-w-0 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"

  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
      <div className="mx-auto flex max-w-md flex-col gap-6 px-4 py-10">
        <header className="flex flex-col items-center gap-2 text-center">
          <Globe aria-hidden="true" className="size-6 text-muted-foreground" />
          <h2 className="font-medium">Open a page</h2>
          <p className="text-sm text-balance text-muted-foreground">
            Type an address, or ask the agent. You both see the same page.
          </p>
        </header>
        {servers.size > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="px-2.5 text-xs text-muted-foreground">
              Running on this computer
            </h3>
            <ul>
              {[...servers.values()].map((server) => {
                const address = serverAddress(server)
                return (
                  <li key={server.port}>
                    <button
                      className={row}
                      onClick={() => goToTyped(tabId, `http://${address}`)}
                      type="button"
                    >
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-success"
                      />
                      <span className="truncate">{server.name}</span>
                      <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground">
                        {address}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {recent.length > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="px-2.5 text-xs text-muted-foreground">Recent</h3>
            <ul>
              {recent.map(({ url, title }) => (
                <li className="group/recent relative" key={url}>
                  <button
                    className={row}
                    onClick={() => goToTyped(tabId, url)}
                    title={url}
                    type="button"
                  >
                    <span className="truncate">{title}</span>
                    <span className="ml-auto max-w-1/2 truncate pr-6 text-xs text-muted-foreground">
                      {shortAddress(url)}
                    </span>
                  </button>
                  <Button
                    aria-label={`Forget ${title}`}
                    className="absolute top-1.5 right-1 text-muted-foreground opacity-0 group-hover/recent:opacity-100 focus-visible:opacity-100"
                    onClick={() => forgetPage(url)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

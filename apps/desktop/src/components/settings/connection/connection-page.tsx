import { Tabs, TabsContent } from "@repo/ui/components/tabs"
import type { UseQueryResult } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { Fragment, type ReactNode, useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { PanelFooter } from "@/components/settings/connection/panel-footer"
import { PanelSkeleton } from "@/components/settings/connection/panel-skeleton"
import { TileList } from "@/components/settings/connection/tile-list"

type Connectable = { id: string; name: string; cli: string; docsUrl: string }

interface Props<Item extends Connectable, Status> {
  label: string
  /** What these are called in a sentence. */
  noun: string
  columns: 4 | 5 | 6
  items: readonly Item[]
  /** The status of each item, in the same order. */
  statuses: readonly UseQueryResult<Status>[]
  isRefreshing: boolean
  onRefresh: () => void
  renderTile: (
    item: Item,
    status: Status | undefined,
    hasError: boolean
  ) => ReactNode
  renderPanel: (item: Item, status: Status) => ReactNode
  /** What identifies an item's CLI on this computer. */
  describeCli: (item: Item, status: Status | undefined) => string
  /** The last tiles, for connections without a CLI. */
  extraTile?: ReactNode
  /** Their `TabsContent`. */
  extraPanel?: ReactNode
}

/** CLIs to connect: a tile for each, and the selected one below. */
export function ConnectionPage<Item extends Connectable, Status>({
  label,
  noun,
  columns,
  items,
  statuses,
  isRefreshing,
  onRefresh,
  renderTile,
  renderPanel,
  describeCli,
  extraTile,
  extraPanel,
}: Props<Item, Status>) {
  const [selected, setSelected] = useState(items[0]?.id)

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Open the rcode desktop app to connect {noun}. A browser can’t run their
        CLIs.
      </p>
    )
  }

  return (
    <Tabs
      value={selected}
      onValueChange={(value) => setSelected(String(value))}
      className="gap-8"
    >
      <TileList label={label} columns={columns}>
        {items.map((item, index) => (
          <Fragment key={item.id}>
            {renderTile(
              item,
              statuses[index]?.data,
              Boolean(statuses[index]?.error)
            )}
          </Fragment>
        ))}
        {extraTile}
      </TileList>
      {items.map((item, index) => {
        const { data, error, refetch } = statuses[index] ?? {}
        return (
          <TabsContent key={item.id} value={item.id}>
            {data ? (
              renderPanel(item, data)
            ) : error && refetch ? (
              <section aria-label={item.name}>
                <LoadFailed
                  refetch={refetch}
                  title={`Couldn’t check ${item.cli}`}
                >
                  {item.cli} isn’t available right now.
                </LoadFailed>
              </section>
            ) : (
              <PanelSkeleton name={item.name} />
            )}
            <PanelFooter
              cli={item.cli}
              detail={describeCli(item, data)}
              docsUrl={item.docsUrl}
              isRefreshing={isRefreshing}
              onRefresh={onRefresh}
            />
          </TabsContent>
        )
      })}
      {extraPanel}
    </Tabs>
  )
}

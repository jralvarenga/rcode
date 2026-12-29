import { Button } from "@repo/ui/components/button"
import { useQuery } from "@tanstack/react-query"
import { ChevronDown } from "lucide-react"

import { TrackerIcon } from "@/components/issues/tracker-icon"
import { LoadFailed } from "@/components/load-failed"
import { MenuPopover } from "@/components/worktrees/menu-popover"
import { SearchList } from "@/components/worktrees/search-list"
import { issuePlacesOptions } from "@/lib/issues/queries"
import { trackerWords } from "@/lib/issues/trackers"
import type { IssueAccount, IssuePlace } from "@/models/issue"

/** A workspace can have hundreds of lists. The search finds the rest. */
const MAX_PLACES = 50

interface Props {
  account: IssueAccount
  place: IssuePlace | undefined
  onChange: (place: IssuePlace) => void
  isDisabled: boolean
}

/** Finds the repository, team, project or list an issue goes in. */
export function PlacePicker({ account, place, onChange, isDisabled }: Props) {
  const { place: noun, name } = trackerWords(account.tracker)
  const { data, isPending, refetch } = useQuery({
    ...issuePlacesOptions(account),
    meta: { errorTitle: `Couldn’t read where to create it on ${name}` },
  })
  return (
    <MenuPopover
      content={(close) =>
        data ? (
          <SearchList
            empty={
              data.length ? "Nothing matches." : `There is no ${noun} yet.`
            }
            getGroups={(query) => [
              {
                items: data
                  .filter((one) => one.name.toLowerCase().includes(query))
                  .slice(0, MAX_PLACES)
                  .map((one) => ({
                    id: one.id,
                    icon: <TrackerIcon tracker={account.tracker} />,
                    label: one.name,
                    isSelected: one.id === place?.id,
                    onSelect: () => onChange(one),
                  })),
              },
            ]}
            onDone={close}
            searchLabel={`Find a ${noun}`}
          />
        ) : isPending ? (
          <p className="p-3 text-sm text-muted-foreground" role="status">
            Reading {name}…
          </p>
        ) : (
          <LoadFailed
            className="p-3"
            refetch={refetch}
            title={`Couldn’t read where to create it on ${name}`}
          >
            Not available right now.
          </LoadFailed>
        )
      }
      trigger={
        <Button
          aria-label={
            place
              ? `Create in ${place.name}`
              : `Choose a ${noun} to create it in`
          }
          className="w-full min-w-0 justify-start font-normal"
          disabled={isDisabled}
          size="sm"
          type="button"
          variant="outline"
        />
      }
    >
      <span className="min-w-0 flex-1 truncate text-left">
        {place?.name ?? `Choose a ${noun}`}
      </span>
      <ChevronDown aria-hidden="true" className="text-muted-foreground" />
    </MenuPopover>
  )
}

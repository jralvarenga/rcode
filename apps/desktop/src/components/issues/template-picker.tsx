import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { useQuery } from "@tanstack/react-query"
import { ArrowUpRight, ChevronDown } from "lucide-react"

import { SideGroup } from "@/components/git/side-group"
import { LoadFailed } from "@/components/load-failed"
import { openLink } from "@/lib/external"
import { issueTemplatesOptions } from "@/lib/issues/queries"
import { trackerName } from "@/lib/issues/trackers"
import type { IssueAccount, IssuePlace, IssueTemplate } from "@/models/issue"

const NONE = ""

interface Props {
  account: IssueAccount
  place: IssuePlace
  template: IssueTemplate | undefined
  onChange: (template: IssueTemplate | undefined) => void
  isDisabled: boolean
}

/** Starts from one of the place's templates. Nothing shows when it has none. */
export function TemplatePicker({
  account,
  place,
  template,
  onChange,
  isDisabled,
}: Props) {
  const { data, isPending, refetch } = useQuery({
    ...issueTemplatesOptions(account, place.id),
    meta: { errorTitle: "Couldn’t read the templates" },
  })
  if (data?.length === 0) return null
  const here = data?.filter(({ url }) => !url) ?? []
  const elsewhere = data?.filter(({ url }) => url) ?? []
  return (
    <SideGroup title="Template">
      {data || isPending ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`Template: ${template?.name ?? "None"}`}
                className="w-full justify-start font-normal"
                disabled={isDisabled || isPending}
                size="sm"
                type="button"
                variant="outline"
              />
            }
          >
            <span className="min-w-0 flex-1 truncate text-left">
              {isPending ? "Reading…" : (template?.name ?? "None")}
            </span>
            <ChevronDown aria-hidden="true" className="text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            <DropdownMenuRadioGroup
              onValueChange={(id: string) =>
                onChange(here.find((one) => one.id === id))
              }
              value={template?.id ?? NONE}
            >
              <DropdownMenuRadioItem value={NONE}>None</DropdownMenuRadioItem>
              {here.map((one) => (
                <DropdownMenuRadioItem key={one.id} value={one.id}>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{one.name}</span>
                    {one.about ? (
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {one.about}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {elsewhere.length ? <DropdownMenuSeparator /> : null}
            {elsewhere.map(({ id, name, url }) => (
              <DropdownMenuItem key={id} onClick={() => url && openLink(url)}>
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  On {trackerName(account.tracker)}
                  <ArrowUpRight aria-hidden="true" className="size-3.5" />
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <LoadFailed refetch={refetch} title="Couldn’t read the templates">
          You can still write it from scratch.
        </LoadFailed>
      )}
    </SideGroup>
  )
}

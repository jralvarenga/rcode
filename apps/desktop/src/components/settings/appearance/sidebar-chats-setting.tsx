import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group"
import { useId } from "react"

import { SettingRow } from "@/components/settings/worktrees/setting-row"
import { usePreferences } from "@/lib/chat/preferences"
import { SIDEBAR_VIEWS } from "@/lib/sidebar-views"

/** Chooses how the sidebar lists the chats. */
export function SidebarChatsSetting() {
  const id = useId()
  const sidebarChats = usePreferences((state) => state.sidebarChats)
  const setSidebarChats = usePreferences((state) => state.setSidebarChats)
  return (
    <SettingRow
      control={
        <ToggleGroup
          aria-describedby={`${id}-detail`}
          aria-labelledby={id}
          className="rounded-lg bg-muted/50 p-1"
          deselectable={false}
          onValueChange={([value]) => {
            const next = SIDEBAR_VIEWS.find((view) => view.value === value)
            if (next) setSidebarChats(next.value)
          }}
          size="sm"
          spacing={1}
          value={[sidebarChats]}
        >
          {SIDEBAR_VIEWS.map(({ value, title, icon: Icon }) => (
            <ToggleGroupItem
              className="font-normal text-muted-foreground hover:bg-foreground/5 aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
              key={value}
              value={value}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {title}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
      detail={SIDEBAR_VIEWS.find(({ value }) => value === sidebarChats)?.detail}
      detailId={`${id}-detail`}
      title={<span id={id}>Chats in the sidebar</span>}
    />
  )
}

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { useId } from "react"

import { EditorIcon } from "@/components/editor-icon"
import { useFolderApps } from "@/hooks/chat/use-folder-apps"
import { usePreferences } from "@/lib/chat/preferences"

/** Chooses the app a chat's folder opens in. */
export function DefaultEditor() {
  const id = useId()
  const { apps, app, isLoading } = useFolderApps()
  const setEditor = usePreferences((state) => state.setEditor)
  const items = apps.map(({ id, name }) => ({ value: id, label: name }))

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-medium" id={id}>
          Default editor
        </h3>
        <p className="text-muted-foreground">
          Where a chat's folder opens. Only the editors on this computer are
          listed.
        </p>
      </header>
      {!isLoading && app && (
        <Select
          items={items}
          onValueChange={(value) => {
            if (value) setEditor(value)
          }}
          value={app.id}
        >
          <SelectTrigger aria-labelledby={id} className="w-56">
            <EditorIcon app={app.id} />
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                <EditorIcon app={value} /> {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </section>
  )
}

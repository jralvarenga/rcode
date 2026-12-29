import { AgentIcon } from "@/components/agent-icon"
import { EditorIcon } from "@/components/editor-icon"
import { findAppIcon } from "@/lib/outside/app-icon"

/**
 * An app's icon, or its initial. Only for apps the person let in: any app can
 * call itself Claude Code, so one that still asks doesn't get the logo.
 */
export function AppMark({ name }: { name: string }) {
  const icon = findAppIcon(name)
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-background font-medium shadow-xs"
    >
      {!icon ? (
        name.trim().slice(0, 1).toUpperCase()
      ) : "agent" in icon ? (
        <AgentIcon agent={icon.agent} className="size-5.5" />
      ) : (
        <EditorIcon app={icon.editor} className="size-5.5" />
      )}
    </span>
  )
}

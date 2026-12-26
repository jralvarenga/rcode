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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import {
  Ellipsis,
  MessageSquare,
  Pause,
  Play,
  RotateCw,
  Trash2,
} from "lucide-react"
import { useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { describeSchedule, formatMoment } from "@/lib/orchestration/schedule"
import {
  deleteSchedule,
  enableSchedule,
  run,
} from "@/lib/orchestration/schedules"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import type { ScheduledTask } from "@/models/orchestration"

interface Props {
  task: ScheduledTask
}

/** A scheduled task: when it runs, who does it, and how the last run went. */
export function ScheduledTaskRow({ task }: Props) {
  const { id, title, prompt, schedule, model, folder, chatId } = task
  const { isEnabled, nextRunAt, lastRunAt, lastChatId, lastError } = task
  const { goTo } = useTabActions()
  const projects = useProjectStore((state) => state.projects)
  const hasLastChat = useChatStore(({ chats, saved }) =>
    Boolean(lastChatId && (chats[lastChatId] ?? saved[lastChatId]))
  )
  const [isDeleting, setDeleting] = useState(false)
  const toggle = useMutation({
    mutationFn: () => enableSchedule(id, !isEnabled),
    meta: { errorTitle: `Couldn’t change “${title}”` },
  })
  const start = useMutation({
    mutationFn: () => run(id),
    meta: { errorTitle: `Couldn’t run “${title}”` },
  })
  const remove = useMutation({
    mutationFn: () => deleteSchedule(id),
    meta: { errorTitle: `Couldn’t delete “${title}”` },
  })
  const isDone = schedule.type === "once" && !isEnabled && Boolean(lastRunAt)
  const next = nextRunAt
    ? `Next ${formatMoment(nextRunAt)}`
    : isDone
      ? "Done"
      : "Paused"
  const last = lastError
    ? "The last run didn’t start"
    : lastRunAt && `Last ran ${formatMoment(lastRunAt)}`

  return (
    <li className="flex items-center gap-4 py-3">
      <div className={cn("min-w-0 flex-1", !isEnabled && "opacity-70")}>
        <p className="truncate leading-6 font-medium" title={prompt}>
          {title}
        </p>
        <p className="truncate text-muted-foreground">
          {describeSchedule(schedule)} ·{" "}
          <span className={cn(isEnabled && "text-foreground")}>{next}</span>
          {last && (
            <span title={lastError}>
              {" · "}
              {last}
            </span>
          )}
        </p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AgentIcon agent={model.agent} />
          <span className="truncate">
            {model.name} ·{" "}
            {folder ? workplaceName(projects, folder) : "No project"} ·{" "}
            {chatId ? "goes on in one chat" : "a new chat each time"}
          </span>
        </p>
      </div>
      <div className="flex shrink-0 gap-1.5">
        {hasLastChat && lastChatId && (
          <Button
            onClick={() => void goTo(lastChatId)}
            size="sm"
            variant="outline"
          >
            <MessageSquare />
            Last run
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`Options for ${title}`}
                className="text-muted-foreground"
                size="icon-sm"
                variant="ghost"
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem
              disabled={start.isPending}
              onClick={() => start.mutate()}
            >
              <RotateCw />
              Run now
            </DropdownMenuItem>
            {!isDone && (
              <DropdownMenuItem
                disabled={toggle.isPending}
                onClick={() => toggle.mutate()}
              >
                {isEnabled ? <Pause /> : <Play />}
                {isEnabled ? "Pause" : "Resume"}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => setDeleting(true)}
              variant="destructive"
            >
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <AlertDialog onOpenChange={setDeleting} open={isDeleting}>
        <AlertDialogContent className="motion-reduce:animate-none">
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle>Delete this scheduled task?</AlertDialogTitle>
            <AlertDialogDescription className="wrap-anywhere">
              “{title}” won’t run again. The chats it started stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDeleting(false)
                remove.mutate()
              }}
              variant="destructive"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}

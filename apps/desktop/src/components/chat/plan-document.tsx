import { Button } from "@repo/ui/components/button"
import { ArrowLeft, ExternalLink, FileText, X } from "lucide-react"
import { Markdown } from "@/components/chat/reply/markdown"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { listPlans, planBody, type WrittenPlan } from "@/lib/chat/plans"
import { useChatStore } from "@/lib/chat/store"
import { planTab } from "@/lib/chat/tabs"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import { folderChatOf } from "@/lib/side-chats/context"
import { workFolder } from "@/lib/worktrees/workspace"

/** Opens a plan beside its conversation, with a shortcut to keep a tab. */
export function PlanCard({
  chatId,
  plan,
}: {
  chatId: string
  plan: WrittenPlan
}) {
  const { goTo, keep } = useTabActions()
  const select = useWorkspacePanel((state) => state.select)
  const tab = planTab(chatId, plan.id)
  return (
    <div className="flex min-w-0 items-center rounded-xl border bg-card px-2 py-1.5">
      <Button
        className="min-w-0 flex-1 justify-start font-normal"
        onClick={() => select(chatId, "plan", plan.id)}
        size="sm"
        variant="ghost"
      >
        <FileText className="text-link" />
        <span className="truncate">{plan.title}</span>
        {plan.isWriting && (
          <span className="shrink-0 text-xs text-muted-foreground">
            Writing…
          </span>
        )}
      </Button>
      <Button
        aria-label="Open plan in a tab"
        title="Open plan in a tab"
        onClick={() => {
          keep(tab)
          void goTo(tab)
        }}
        size="icon-sm"
        variant="ghost"
      >
        <ExternalLink />
      </Button>
    </div>
  )
}

/** Reads the selected plan from the same saved turns as the conversation. */
export function PlanDocument({
  chatId,
  planId,
  onClose,
}: {
  chatId: string
  planId?: string
  onClose?: () => void
}) {
  const chat = useChatStore(({ chats }) => chats[chatId])
  const select = useWorkspacePanel((state) => state.select)
  const plans = chat ? listPlans(chat.turns) : []
  const plan = plans.find(({ id }) => id === planId)
  return (
    <section
      aria-label={plan?.title ?? "Plans"}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        {planId && onClose && (
          <Button
            aria-label="All plans"
            onClick={() => select(chatId, "plan")}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowLeft />
          </Button>
        )}
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          {plan?.title ?? "Plans"}
        </h1>
        {plan && onClose && <PlanTabButton chatId={chatId} id={plan.id} />}
        {onClose && (
          <Button
            aria-label="Close plans"
            onClick={onClose}
            size="icon-sm"
            variant="ghost"
          >
            <X />
          </Button>
        )}
      </header>
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
        {plan ? (
          <article
            className={onClose ? "px-4 py-5" : "mx-auto max-w-3xl px-6 py-8"}
          >
            <WorkspaceProvider
              chatId={chatId}
              folder={chat && workFolder(chat)}
              folderChatId={chat && folderChatOf(chat)}
              projectFolder={chat?.folder}
            >
              <Markdown
                isStreaming={plan.isWriting}
                text={planBody(plan.text) || plan.text}
              />
            </WorkspaceProvider>
          </article>
        ) : planId || !plans.length ? (
          <p className="px-4 py-5 text-sm text-muted-foreground">
            {planId
              ? "This plan is no longer available."
              : "No plans in this chat yet."}
          </p>
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-2 p-3">
            {plans.map((plan) => (
              <PlanCard chatId={chatId} key={plan.id} plan={plan} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

/** Keeps the plan open independently of the workspace panel. */
function PlanTabButton({ chatId, id }: { chatId: string; id: string }) {
  const { goTo, keep } = useTabActions()
  const tab = planTab(chatId, id)
  return (
    <Button
      aria-label="Open plan in a tab"
      title="Open plan in a tab"
      onClick={() => {
        keep(tab)
        void goTo(tab)
      }}
      size="icon-sm"
      variant="ghost"
    >
      <ExternalLink />
    </Button>
  )
}

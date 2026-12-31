import { useMemo } from "react"
import { GuestCard } from "@/components/chat/tray/guest-card"
import { PermissionCard } from "@/components/chat/tray/permission-card"
import { QuestionCard } from "@/components/chat/tray/question-card"
import { QueuedPrompt } from "@/components/chat/tray/queued-prompt"
import { SecretCard } from "@/components/chat/tray/secret-card"
import { SubagentsWorking } from "@/components/chat/tray/subagents-working"
import { TasksWorking } from "@/components/chat/tray/tasks-working"
import { TrayItem } from "@/components/chat/tray/tray-item"
import { WatchTray } from "@/components/chat/tray/watch-tray"
import { useChatShare } from "@/hooks/guests/use-guest-shares"
import { isOver, type TaskRow } from "@/lib/chat/delegates"
import { findRequested } from "@/lib/chat/integrations"
import {
  answer,
  editQueued,
  finishQueued,
  removeQueued,
  steer,
  useChatStore,
} from "@/lib/chat/store"
import { runningSubagents } from "@/lib/chat/subagents"
import { allowWatch, checkNow, stopWatch } from "@/lib/chat/watches/runner"
import { activeWatches } from "@/lib/chat/watches/state"
import { answerSecret } from "@/lib/orchestration/secrets"
import { workFolder } from "@/lib/worktrees/workspace"
import type { SessionAnswer } from "@/models/agents/session"

interface Props {
  chatId: string
  /** What its agent handed to other agents. */
  tasks: readonly TaskRow[]
}

/**
 * What waits above the composer: what the agent watches, subagents
 * and tasks at work,
 * follow-ups, and whatever the agent needs an answer to. It shows one request
 * of each kind at a time, and is always in view.
 */
export function ChatTray({ chatId, tasks }: Props) {
  // It reads the chat itself, so only the tray renders as a reply streams.
  const chat = useChatStore(({ chats }) => chats[chatId])
  const subagents = useMemo(() => (chat ? runningSubagents(chat) : []), [chat])
  const share = useChatShare(chatId)
  if (!chat) return null
  const { queue, requests, turns } = chat
  // A card for a secret can stay open while the agent goes on and asks more.
  const secret = requests.find((request) => request.type === "secret")
  const request = requests.find((request) => request.type !== "secret")
  const last = turns.at(-1)
  const isRunning = last?.status === "running"

  const working = tasks.filter(({ status }) => !isOver(status))
  const watches = activeWatches(chat)

  function respond(reply: SessionAnswer): void {
    if (request) answer(chatId, request.id, reply)
  }

  return (
    <>
      {watches.length > 0 && (
        <TrayItem key="watches">
          <WatchTray
            onAllow={(watchId) => allowWatch(chatId, watchId)}
            onCheckNow={(watchId) => checkNow(chatId, watchId)}
            onStop={(watchId) => stopWatch(chatId, watchId)}
            watches={watches}
          />
        </TrayItem>
      )}
      {subagents.length > 0 && (
        <TrayItem key="subagents">
          <SubagentsWorking chatId={chatId} parts={subagents} />
        </TrayItem>
      )}
      {working.length > 0 && (
        <TrayItem key="tasks">
          <TasksWorking tasks={working} />
        </TrayItem>
      )}
      {queue.map((prompt) => (
        <TrayItem key={prompt.id}>
          <QueuedPrompt
            isRunning={isRunning}
            onEdit={() => editQueued(prompt.id)}
            onFinish={(text) => finishQueued(chatId, prompt.id, text)}
            onRemove={() => removeQueued(chatId, prompt.id)}
            onSend={() => steer(chatId, prompt.id)}
            prompt={prompt}
            switchesModel={prompt.model.id !== last?.model.id}
          />
        </TrayItem>
      ))}
      {share?.messages.map((message) => (
        <TrayItem key={message.id}>
          <GuestCard
            guestName={share.guestName}
            message={message}
            shareId={share.shareId}
          />
        </TrayItem>
      ))}
      {secret && last && (
        <TrayItem key={secret.id}>
          <SecretCard
            agent={last.model.agent}
            onAnswer={(values) => answerSecret(chatId, secret, values)}
            request={secret}
          />
        </TrayItem>
      )}
      {request && last && (
        <TrayItem key={request.id}>
          {request.type === "permission" ? (
            <PermissionCard
              agent={last.model.agent}
              chatId={chat.id}
              folder={workFolder(chat)}
              integration={findRequested(request, last)}
              onAnswer={respond}
              request={request}
            />
          ) : (
            <QuestionCard onAnswer={respond} questions={request.questions} />
          )}
        </TrayItem>
      )}
    </>
  )
}

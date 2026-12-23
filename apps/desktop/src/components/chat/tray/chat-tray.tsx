import { useMemo } from "react"
import { PermissionCard } from "@/components/chat/tray/permission-card"
import { QuestionCard } from "@/components/chat/tray/question-card"
import { QueuedPrompt } from "@/components/chat/tray/queued-prompt"
import { SubagentsWorking } from "@/components/chat/tray/subagents-working"
import { TrayItem } from "@/components/chat/tray/tray-item"

import {
  answer,
  editQueued,
  finishQueued,
  removeQueued,
  steer,
} from "@/lib/chat/store"
import { runningSubagents } from "@/lib/chat/subagents"
import type { SessionAnswer } from "@/models/agents/session"
import type { Conversation } from "@/models/chat"

interface Props {
  chat: Conversation
}

/**
 * What waits above the composer: subagents at work, follow-ups, and whatever
 * the agent needs an answer to. It shows one request at a time, and is always in view.
 */
export function ChatTray({ chat }: Props) {
  const { id: chatId, folder, queue, requests, turns } = chat
  const request = requests[0]
  const last = turns.at(-1)
  const isRunning = last?.status === "running"
  const subagents = useMemo(() => runningSubagents(chat), [chat])

  function respond(reply: SessionAnswer): void {
    if (request) answer(chatId, request.id, reply)
  }

  return (
    <>
      {subagents.length > 0 && (
        <TrayItem key="subagents">
          <SubagentsWorking chatId={chatId} parts={subagents} />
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
      {request && last && (
        <TrayItem key={request.id}>
          {request.type === "permission" ? (
            <PermissionCard
              agent={last.model.agent}
              folder={folder}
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

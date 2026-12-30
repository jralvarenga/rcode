import { z } from "zod"

import { askOnce } from "@/lib/agents/ask-once"
import { usePreferences } from "@/lib/chat/preferences"
import { callDesktop } from "@/lib/desktop"
import { errorMessage, showError } from "@/lib/errors"
import { readModels } from "@/lib/remote/config"
import { normalizeGuide, readChange } from "@/lib/review-guides/normalize"
import { guidePrompt, readAnswerJson } from "@/lib/review-guides/prompt"
import {
  guideKey,
  readGuideRun,
  saveGuide,
  setGuideRun,
} from "@/lib/review-guides/store"
import type { ChatModel } from "@/models/chat"
import { pullRequestDetailSchema } from "@/models/pull-request"
import { guideAnswerSchema } from "@/models/review-guide"

/** Reading a large change and writing the tour takes minutes. */
const TIMEOUT_MS = 10 * 60_000
/** A tour is a few thousand words. Far more means it wandered off. */
const MOST_LETTERS = 200_000
const STOPPED = "The agent couldn’t write the guide."

const controllers = new Map<string, AbortController>()

type Choice = { model: ChatModel; effort: string | undefined }

/** The model and effort new chats start with, as Settings says. */
async function pickModel(): Promise<Choice> {
  const models = await readModels()
  const { newChatDefault, model, effort } = usePreferences.getState()
  const wanted = newChatDefault ?? { model, effort }
  const chosen =
    models.find(
      ({ agent, cliId }) =>
        agent === wanted.model?.agent && cliId === wanted.model?.cliId
    ) ??
    models.find(({ isDefault }) => isDefault) ??
    models[0]
  if (!chosen) {
    throw new Error("No agent is signed in. Connect one in Settings → Agents.")
  }
  return { model: chosen, effort: wanted.effort }
}

/**
 * Has an agent read a pull request and write its guide (FR-PR-5), in a
 * session that can only read. It goes on when the page is left. Asking for
 * one that is being written joins it. Resolves once it's kept, or failed.
 */
export async function writeGuide(url: string): Promise<"started" | "joined"> {
  const key = guideKey(url)
  if (readGuideRun(key)?.status === "writing") return "joined"
  const controller = new AbortController()
  controllers.set(key, controller)
  setGuideRun(key, { status: "writing", startedAt: Date.now() })
  void write(url, controller.signal).then(
    () => finish(key, controller, undefined),
    (error: unknown) =>
      finish(
        key,
        controller,
        controller.signal.aborted
          ? undefined
          : {
              status: "failed",
              failedAt: Date.now(),
              error: errorMessage(error),
            }
      )
  )
  return "started"
}

function finish(
  key: string,
  controller: AbortController,
  run: Parameters<typeof setGuideRun>[1]
): void {
  // A newer run took its place: that one says how it went.
  if (controllers.get(key) !== controller) return
  controllers.delete(key)
  setGuideRun(key, run)
  if (run?.status === "failed") showError(run.error, "Couldn’t write the guide")
}

/** Stops a guide being written. Nothing is kept. */
export function stopGuide(url: string): void {
  const key = guideKey(url)
  controllers.get(key)?.abort()
  controllers.delete(key)
  setGuideRun(key, undefined)
}

async function write(url: string, signal: AbortSignal): Promise<void> {
  const [pr, diff, choice] = await Promise.all([
    callDesktop("pull_request_detail", { url }, pullRequestDetailSchema),
    callDesktop("pull_request_diff", { url }, z.string()),
    pickModel(),
  ])
  if (signal.aborted) return
  const change = readChange(diff)
  if (!change.files.size) throw new Error("This change has no files to tour.")
  const { prompt, leftOut } = guidePrompt({
    pr,
    change,
    instructions: usePreferences.getState().reviewGuideInstructions,
    tag: crypto.randomUUID().slice(0, 8),
  })
  const answer = await askOnce(prompt, {
    ...choice,
    mostLetters: MOST_LETTERS,
    signal,
    stopped: STOPPED,
    timeoutMs: TIMEOUT_MS,
  })
  const read = guideAnswerSchema.safeParse(readAnswerJson(answer))
  const stops = read.success ? normalizeGuide(read.data, change) : []
  if (!stops.some(({ excerpts, summary }) => excerpts.length || summary)) {
    throw new Error("The agent’s guide had nothing that fits this change.")
  }
  if (signal.aborted) return
  await saveGuide({
    url: pr.url,
    headSha: pr.headSha,
    writtenAt: Date.now(),
    model: { agent: choice.model.agent, name: choice.model.name },
    stops,
    leftOut,
  })
}

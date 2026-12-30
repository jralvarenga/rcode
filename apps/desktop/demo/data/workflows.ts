import type { Workflow, WorkflowRun, WorkflowStep } from "@/models/workflow"

import { models } from "./models"
import { ago, now, TUNA_SHOP } from "./projects"

const MINUTE = 60_000

function agent(
  id: string,
  title: string,
  model: (typeof models)[keyof typeof models],
  prompt: string
): WorkflowStep {
  return {
    id,
    title,
    kind: "agent",
    prompt,
    model,
    effort: "high",
    access: "full",
    retries: 1,
  }
}

const release: Workflow = {
  id: "release",
  title: "Release the shop",
  folder: TUNA_SHOP,
  workspace: "worktree",
  isEnabled: true,
  createdAt: ago(20),
  triggers: [],
  steps: [
    agent(
      "notes",
      "Write the release notes",
      models.opus,
      "Write release notes from the pull requests merged since the last tag."
    ),
    agent(
      "review",
      "Look for risks",
      models.codex,
      "Read the changes since the last tag, and say what could break checkout."
    ),
    {
      id: "approve",
      title: "Someone reads both",
      kind: "approval",
      message: "{{steps.review}}",
    },
    agent(
      "tag",
      "Tag and publish",
      models.grok,
      "Tag the release and publish it with these notes: {{steps.notes}}"
    ),
  ],
}

const review: Workflow = {
  id: "review",
  title: "Review each new pull request",
  folder: TUNA_SHOP,
  workspace: "worktree",
  isEnabled: false,
  createdAt: ago(12),
  triggers: [{ type: "pullRequest" }],
  steps: [
    agent(
      "read",
      "Review it",
      models.opus,
      "Review {{input}}. Say what is wrong, and nothing else."
    ),
    agent(
      "second",
      "Check the review",
      models.codex,
      "Check these findings, and drop the ones that aren’t real: {{steps.read}}"
    ),
  ],
}

export const workflows = [release, review]

/** What each step's agent answers, by the start of its prompt. */
export const stepAnswers: readonly [prompt: string, answer: string][] = [
  [
    "Write release notes from",
    "- Shows how many cans are left\n- Finds cans by flavor\n- CI runs on Bun",
  ],
  [
    "Read the changes since the last tag",
    "Nothing in checkout changed. The stock badge reads the count once per page, so a can sold meanwhile still shows.",
  ],
  ["Tag the release", "Tagged v1.9.0 and published it."],
  ["Review http", "Nothing is wrong with it."],
  ["Check these findings", "There are none to drop."],
]

const outputs = [
  "- Shows how many cans are left\n- Finds cans by flavor\n- CI runs on Bun",
  "Nothing in checkout changed. The stock badge reads the count once per page.",
  "Approved",
  "Tagged v1.8.0 and published it.",
]
const startedAt = ago(1, 2)

export const runs: WorkflowRun[] = [
  {
    id: "release-1",
    workflowId: release.id,
    key: "person:release-1",
    title: release.title,
    origin: "person",
    steps: release.steps,
    states: outputs.map((output, index) => ({
      status: "completed",
      attempts: 1,
      startedAt: startedAt + index * 3 * MINUTE,
      endedAt: startedAt + (index + 1) * 3 * MINUTE,
      output,
    })),
    folder: TUNA_SHOP,
    workspace: "worktree",
    branch: "release/1.8.0",
    status: "completed",
    startedAt,
    updatedAt: startedAt + 12 * MINUTE,
    endedAt: Math.min(now, startedAt + 12 * MINUTE),
  },
]

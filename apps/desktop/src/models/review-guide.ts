// Adapted from T3 Code (MIT). See THIRD_PARTY_NOTICES.
import { z } from "zod"

import { agentIdSchema } from "@/models/agents/connection"

/** What a maintainer is asked to judge at a stop (FR-PR-5). */
export const attentionKinds = [
  "tradeoff",
  "contract",
  "product",
  "risk",
  "accessibility",
] as const

const text = z.string().max(4000)
const line = z.number().int().positive()

export const guideAttentionSchema = z.object({
  kind: z.enum(attentionKinds),
  note: text,
})

/** Lines of one hunk worth showing, by their numbers on one side. */
export const guideExcerptSchema = z.object({
  path: z.string().min(1).max(1000),
  side: z.enum(["new", "old"]),
  start: line,
  end: line,
  caption: z.string().max(500),
  /**
   * Those lines as a unified patch with its hunk header, kept so the guide
   * shows them after a push too.
   */
  patch: z.string().max(20_000),
})

/** An explanation anchored on a line of one of the stop's excerpts. */
export const guideNoteSchema = z.object({
  path: z.string().min(1).max(1000),
  /** The line on its excerpt's side. */
  line,
  side: z.enum(["new", "old"]),
  title: z.string().min(1).max(500),
  body: text,
})

export const guideStopSchema = z.object({
  title: z.string().min(1).max(500),
  summary: text,
  attention: guideAttentionSchema.nullable(),
  excerpts: z.array(guideExcerptSchema).max(20),
  /** Changed files the stop owns that no excerpt shows. */
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(1000),
        note: z.string().max(1000).optional(),
      })
    )
    .max(2000),
  notes: z.array(guideNoteSchema).max(10),
  questions: z.array(z.string().min(1).max(1000)).max(5),
})

/** A tour of a pull request's change, written by an agent for one commit. */
export const reviewGuideSchema = z.object({
  url: z.string(),
  /** The head commit it was written for. A push leaves it out of date. */
  headSha: z.string(),
  writtenAt: z.number(),
  model: z.object({ agent: agentIdSchema, name: z.string() }),
  stops: z.array(guideStopSchema).min(1).max(40),
  /** Files whose diff was too long to show the agent, so it only placed them. */
  leftOut: z.array(z.string()).max(2000).default([]),
})

export type GuideAttention = z.infer<typeof guideAttentionSchema>
export type GuideExcerpt = z.infer<typeof guideExcerptSchema>
export type GuideNote = z.infer<typeof guideNoteSchema>
export type GuideStop = z.infer<typeof guideStopSchema>
export type ReviewGuide = z.infer<typeof reviewGuideSchema>

// What the agent answers. Read leniently: anything that doesn't fit is
// dropped, not the whole tour, and the diff decides what stays.
const loose = z.string().catch("")
const looseLine = z.coerce.number().int().catch(0)
const looseList = <T extends z.ZodType>(item: T) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.flatMap((one) => {
        const read = item.safeParse(one)
        return read.success ? [read.data as z.output<T>] : []
      })
    )

export const guideAnswerSchema = z.object({
  stops: looseList(
    z.object({
      title: loose,
      summary: loose,
      attention: z
        .object({ kind: z.enum(attentionKinds), note: loose })
        .nullable()
        .catch(null),
      excerpts: looseList(
        z.object({
          path: z.string(),
          side: z.enum(["new", "old"]).catch("new"),
          start: looseLine,
          end: looseLine,
          caption: loose,
        })
      ),
      files: looseList(z.object({ path: z.string(), note: loose })),
      notes: looseList(
        z.object({
          path: z.string(),
          line: looseLine,
          title: loose,
          body: loose,
        })
      ),
      questions: looseList(z.string()),
    })
  ),
})

export type GuideAnswer = z.infer<typeof guideAnswerSchema>

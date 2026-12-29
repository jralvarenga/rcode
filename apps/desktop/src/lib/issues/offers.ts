import { z } from "zod"

import { usePreferences } from "@/lib/chat/preferences"
import { isOnePasswordReference } from "@/lib/secrets/one-password"
import type { IssueAccount, TrackerId } from "@/models/issue"

const trackerOfferSchema = z.object({
  reference: z.string().refine(isOnePasswordReference),
  /** Jira's site and the account of its key. */
  site: z.string().optional(),
  email: z.string().optional(),
})

/** What another computer needs to connect a tracker, without its key. */
export type TrackerOffer = z.infer<typeof trackerOfferSchema>

/** A tracker's offer in the synced settings, when it can be read. */
export function offeredTracker(
  trackers: Record<string, unknown>,
  id: TrackerId
): TrackerOffer | undefined {
  return trackerOfferSchema.safeParse(trackers[id]).data
}

/** What an account offers, or nothing when its key was typed. */
export function offerOf({
  tracker,
  host,
  email,
  reference,
}: IssueAccount): TrackerOffer | undefined {
  if (!reference) return undefined
  return {
    reference: reference.reference,
    ...(tracker === "jira" && { site: host, email: email ?? "" }),
  }
}

/** Offers a tracker to the person's other computers, or takes that back. */
export function setTrackerOffer(
  id: TrackerId,
  offer: TrackerOffer | undefined
): void {
  usePreferences.setState(({ trackers: { [id]: _, ...others } }) => ({
    trackers: offer ? { ...others, [id]: offer } : others,
  }))
}

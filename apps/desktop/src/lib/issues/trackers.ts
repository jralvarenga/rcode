import { readIssueUrl } from "@/lib/issues/links"
import type { TrackerId } from "@/models/issue"

/** What each tracker calls things, in one place so every text says the right ones. */
type TrackerWords = {
  name: string
  /** `task` on ClickUp, `work item` on Azure DevOps, `issue` elsewhere. */
  term: "issue" | "task" | "work item"
  /** Where an issue lives: a repository, a team, a list. */
  place: string
  /** What goes before its keys, when they are only a number. */
  mark: "#" | ""
  /** What rcode can give a new one, besides its text. */
  takes: readonly ("priority" | "start" | "due" | "estimate" | "templates")[]
}

const words: Record<TrackerId, TrackerWords> = {
  github: {
    name: "GitHub",
    term: "issue",
    place: "repository",
    mark: "#",
    takes: ["templates"],
  },
  gitlab: {
    name: "GitLab",
    term: "issue",
    place: "project",
    mark: "#",
    takes: ["templates"],
  },
  linear: {
    name: "Linear",
    term: "issue",
    place: "team",
    mark: "",
    takes: ["priority", "due", "templates"],
  },
  jira: {
    name: "Jira",
    term: "issue",
    place: "project",
    mark: "",
    takes: ["start", "due"],
  },
  clickup: {
    name: "ClickUp",
    term: "task",
    place: "list",
    mark: "",
    takes: ["priority", "start", "due", "estimate"],
  },
  azure: {
    name: "Azure DevOps",
    term: "work item",
    place: "project",
    mark: "#",
    takes: ["priority"],
  },
}

export function trackerWords(tracker: TrackerId): TrackerWords {
  return words[tracker]
}

/** The tracker's name, as people write it: `ClickUp`. */
export function trackerName(tracker: TrackerId): string {
  return words[tracker].name
}

/** An issue's key as its tracker writes it: `#12`, `ENG-12`. */
export function formatKey(issue: { tracker: TrackerId; key: string }): string {
  return `${words[issue.tracker].mark}${issue.key}`
}

/** A short name for an issue until its title is read: `app #12`. */
export function shortIssueName(url: string): string {
  const address = readIssueUrl(url)
  if (!address) return "Issue"
  const isNumbered = words[address.tracker].mark !== ""
  const name = isNumbered ? address.place.split("/").at(-1) : undefined
  return [name, formatKey(address)].filter(Boolean).join(" ")
}

/** 1 is urgent and 4 is low, as Linear, Jira, ClickUp and Azure DevOps are read. */
export const priorities = [
  { level: 1, name: "Urgent" },
  { level: 2, name: "High" },
  { level: 3, name: "Medium" },
  { level: 4, name: "Low" },
] as const

/** A priority in the tracker's words: ClickUp calls the middle one Normal. */
export function priorityName(level: number, tracker: TrackerId): string {
  if (level === 3 && tracker === "clickup") return "Normal"
  return priorities.find((one) => one.level === level)?.name ?? "None"
}

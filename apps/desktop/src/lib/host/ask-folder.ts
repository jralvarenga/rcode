import { open } from "@tauri-apps/plugin-dialog"
import { z } from "zod"
import { create } from "zustand"

import { callDesktop } from "@/lib/desktop"
import { useHost } from "@/lib/host/host"

interface Question {
  title: string
  answer: (folder: string | undefined) => void
}

/** The folder being asked for by its path, if any. */
export const useFolderQuestion = create<{ question?: Question }>()(() => ({}))

/** Closes the dialog with a folder, or without one. */
export function answerFolder(folder?: string): void {
  useFolderQuestion.getState().question?.answer(folder)
  useFolderQuestion.setState({ question: undefined })
}

/** Finds a folder someone typed, and returns its whole path. */
export function checkFolder(path: string): Promise<string> {
  return callDesktop("check_folder", { path }, z.string())
}

/**
 * Asks for folders of the chats' computer: with the system's own dialog, or by
 * their path when that computer isn't this one.
 */
export async function askFolders(
  title: string,
  multiple = false
): Promise<string[]> {
  if (!useHost.getState().computer) {
    const picked = await open({ directory: true, multiple, title })
    return picked === null ? [] : [picked].flat()
  }
  answerFolder()
  const folder = await new Promise<string | undefined>((answer) => {
    useFolderQuestion.setState({ question: { title, answer } })
  })
  return folder ? [folder] : []
}

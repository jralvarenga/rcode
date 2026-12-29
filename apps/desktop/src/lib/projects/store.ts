import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"

import { callDesktop } from "@/lib/desktop"
import type { Project } from "@/models/project"

type ProjectStore = {
  /** In the order they were added. */
  projects: Project[]
  /** Whether the saved ones are here, so a missing one is really gone. */
  isLoaded: boolean
}

export const useProjectStore = create<ProjectStore>()(() => ({
  projects: [],
  isLoaded: false,
}))

/** Adds a project or changes one, once it's saved on this computer. */
export async function saveProject(project: Project): Promise<void> {
  const { id } = project
  if (isTauri()) {
    const data = JSON.stringify(project)
    await callDesktop("save_project", { project: { id, data } }, z.null())
  }
  useProjectStore.setState(({ projects }) => ({
    projects: projects.some((other) => other.id === id)
      ? projects.map((other) => (other.id === id ? project : other))
      : [...projects, project],
  }))
}

/** Forgets a project. Its folders stay where they are. */
export async function forgetProject(id: string): Promise<void> {
  if (isTauri()) await callDesktop("delete_project", { id }, z.null())
  useProjectStore.setState(({ projects }) => ({
    projects: projects.filter((project) => project.id !== id),
  }))
}

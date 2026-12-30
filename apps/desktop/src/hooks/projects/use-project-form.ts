import { useQueries, useQuery } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { usePreferences } from "@/lib/chat/preferences"
import { folderName, insideFolder, pickFolder } from "@/lib/chat/workspaces"
import { showError } from "@/lib/errors"
import { applyEdit } from "@/lib/projects/edit"
import {
  cancelClone,
  cloneRepository,
  createFolder,
  defaultParent,
  type FoundIcon,
  findIcons,
  pickFolders,
} from "@/lib/projects/folders"
import { suggestIcon } from "@/lib/projects/icons"
import { readFileIcon } from "@/lib/projects/project-file"
import { findProject, toFolderName } from "@/lib/projects/projects"
import { isRepositoryLink, parseRepository } from "@/lib/projects/repository"
import { saveProject, useProjectStore } from "@/lib/projects/store"
import type { ListedProject, Project, ProjectIcon } from "@/models/project"

export type ProjectSourceKind = "new" | "folders" | "clone"

export type ProjectForm = ReturnType<typeof useProjectForm>

/** Everything the project dialog holds, for a new project or a saved one. */
export function useProjectForm(
  project: ListedProject | undefined,
  onSaved: (project: Project) => void
) {
  /** Missing until something is typed, so the folder's name shows. */
  const [typed, setName] = useState(project?.name)
  /** Missing until one is chosen, so a favicon can take its place. */
  const [picked, setPicked] = useState<ProjectIcon | undefined>(
    project?.isSaved ? project.icon : undefined
  )
  const [source, setSource] = useState<ProjectSourceKind>("folders")
  const [folders, setFolders] = useState<string[]>(project?.folders ?? [])
  const [repository, setRepository] = useState("")
  const [isSynced, setSynced] = useState(project?.isSynced !== false)
  /** Git's latest line while it clones, and empty while anything else runs. */
  const [progress, setProgress] = useState<string>()
  const cloneId = useRef<string>(undefined)

  const { projectsFolder, chooseProjectsFolder } = usePreferences()
  const home = useQuery({
    queryKey: ["projects-folder"],
    queryFn: defaultParent,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const parent = projectsFolder ?? home.data ?? ""

  const shown = source === "folders" ? folders : []
  const found = useQueries({
    queries: shown.map((folder) => ({
      queryKey: ["project-icons", folder],
      queryFn: () => findIcons(folder),
    })),
    combine: (results) => results.flatMap(({ data }) => data ?? []),
  })

  // The icon a repository's rcode.json chose, before the ones it has.
  const chosenInFile = useQuery({
    queryKey: ["project-file-icon", shown[0]],
    queryFn: () => readFileIcon(shown[0] ?? ""),
    enabled: Boolean(shown[0]),
  }).data

  const parsed = parseRepository(repository)
  const suggestedName =
    (source === "folders" && folders[0] && folderName(folders[0])) ||
    (source === "clone" && parsed?.name) ||
    ""
  const name = typed ?? suggestedName
  const finalName = name.trim() || suggestedName
  const icon =
    picked ?? chosenInFile ?? toImage(found) ?? suggestIcon(suggestedName)
  const newFolder =
    source === "clone" ? (parsed?.name ?? "") : toFolderName(name)
  const isBusy = progress !== undefined
  const canSubmit =
    !isBusy &&
    Boolean(finalName) &&
    (source === "folders" ? folders.length > 0 : Boolean(newFolder && parent))

  async function addFolders(): Promise<void> {
    try {
      const picked = await pickFolders()
      setFolders((folders) => [...new Set([...folders, ...picked])])
    } catch (error) {
      showError(error)
    }
  }

  function changeSource(next: ProjectSourceKind): void {
    setSource(next)
    if (next === "folders" && !folders.length) void addFolders()
  }

  function changeRepository(text: string): void {
    setRepository(text)
  }

  /** Creates or clones the folder of a new project, or returns the chosen. */
  async function prepareFolders(): Promise<string[]> {
    if (source === "folders") return folders
    if (source === "new") return [await createFolder(parent, newFolder)]
    if (!parsed) return []
    const id = crypto.randomUUID()
    cloneId.current = id
    const options = { id, url: parsed.url, parent, name: newFolder }
    try {
      return [await cloneRepository({ ...options, onProgress: setProgress })]
    } finally {
      cloneId.current = undefined
    }
  }

  async function submit(): Promise<void> {
    if (!canSubmit) return
    const others = useProjectStore
      .getState()
      .projects.filter(({ id }) => id !== project?.id)
    for (const folder of source === "folders" ? folders : []) {
      const owner = findProject(others, folder)
      if (!owner) continue
      showError(
        `The folder “${folderName(folder)}” already belongs to the project “${owner.name}”.`
      )
      return
    }
    setProgress("")
    try {
      const ready = await prepareFolders()
      // If saving fails, trying again must not create the folder again.
      setName(finalName)
      setFolders(ready)
      setSource("folders")
      const [first] = ready
      const cloned =
        source === "clone" && !picked && first
          ? toImage(await findIcons(first).catch(() => []))
          : undefined
      const filled = {
        name: finalName,
        icon: cloned ?? icon,
        folders: ready,
        isSynced: isSynced ? undefined : false,
      }
      const current = useProjectStore
        .getState()
        .projects.find(({ id }) => id === project?.id)
      const edited =
        project && current ? applyEdit(project, filled, current) : filled
      const saved: Project = {
        id: project?.isSaved ? project.id : crypto.randomUUID(),
        ...edited,
        // It stays only while its folder does.
        description: edited.folders.some((folder) =>
          insideFolder(project?.description ?? "", folder)
        )
          ? project?.description
          : undefined,
        scripts: current?.scripts ?? project?.scripts,
        createdAt: project?.isSaved ? project.createdAt : Date.now(),
      }
      await saveProject(saved)
      onSaved(saved)
    } catch (error) {
      showError(error)
    }
    setProgress(undefined)
  }

  return {
    name,
    suggestedName,
    icon,
    found,
    source,
    folders,
    repository,
    isSynced,
    destination: `${parent}/${newFolder || "…"}`,
    progress,
    isBusy,
    canSubmit,
    changeName: (next: string) => {
      // A pasted link can only mean the repository.
      if (!project && isRepositoryLink(next)) {
        setSource("clone")
        setRepository(next.trim())
        setName(undefined)
      } else setName(next)
    },
    changeIcon: setPicked,
    changeSynced: setSynced,
    changeSource,
    changeRepository,
    changeParent: async () => {
      const next = await pickFolder()
      if (next) chooseProjectsFolder(next)
    },
    addFolders,
    removeFolder: (folder: string) => {
      setFolders((folders) => folders.filter((other) => other !== folder))
    },
    submit,
    /** Stops a clone, which then says so in a toast. */
    cancel: () => {
      if (cloneId.current) void cancelClone(cloneId.current)
    },
  }
}

function toImage(found: readonly FoundIcon[]): ProjectIcon | undefined {
  return found[0] && { kind: "image", url: found[0].url }
}

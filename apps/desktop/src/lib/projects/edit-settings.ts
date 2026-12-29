import { saveProject, useProjectStore } from "@/lib/projects/store"
import {
  type ProjectSettingKey,
  type ProjectSettings,
  projectSettingsSchema,
} from "@/models/project-settings"

interface SettingChange {
  projectId: string
  key: ProjectSettingKey
  /** `undefined` goes back to inheriting. */
  value: ProjectSettings[ProjectSettingKey] | undefined
}

/** Sets one of a project's settings, or lets it inherit again. */
export async function setProjectSetting({
  projectId,
  key,
  value,
}: SettingChange): Promise<void> {
  const project = useProjectStore
    .getState()
    .projects.find(({ id }) => id === projectId)
  if (!project) throw new Error("This project was removed.")
  const settings: ProjectSettings = { ...project.settings }
  const parsed = projectSettingsSchema.shape[key].parse(value)
  if (value !== undefined && parsed === undefined) {
    throw new Error("That value can’t be used for this setting.")
  }
  if (parsed === undefined) delete settings[key]
  else Object.assign(settings, { [key]: parsed })
  await saveProject({
    ...project,
    settings: Object.keys(settings).length ? settings : undefined,
  })
}

/** Lets every setting of a project inherit again. */
export async function resetProjectSettings(projectId: string): Promise<void> {
  const project = useProjectStore
    .getState()
    .projects.find(({ id }) => id === projectId)
  if (!project) throw new Error("This project was removed.")
  await saveProject({ ...project, settings: undefined })
}

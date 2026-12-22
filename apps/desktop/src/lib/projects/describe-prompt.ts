import type { ReplyPart } from "@/models/chat"

const TAG = "project_description"

interface Options {
  name: string
  folders: readonly string[]
  /** The description it has already, to bring up to date. */
  current: string | null
}

/** Asks an agent to read a project and write what it is. */
export function describePrompt({ name, folders, current }: Options): string {
  const places = folders.map((folder) => `- ${folder}`).join("\n")
  const task = current
    ? `Bring the description of the project "${name}" up to date. Keep what is still right, including its structure, its wording and anything a person decided that the code can't show. Fix what is wrong and add what is missing.`
    : `Write the description of the project "${name}": the one document a new developer or a coding agent reads first to understand it.`
  return `${task}

The project is in ${folders.length === 1 ? "this folder" : "these folders, and all of them matter"}:
${places}

Read before you write. Start with the READMEs, agent files (AGENTS.md, CLAUDE.md), docs and manifests of every folder, then follow the entry points, the main modules, the data model, the configuration and the tests until you can explain how it works. Skip dependencies, build output and lock files.

List the files of each folder before you open any, and never guess a file's name. Use your own search and read tools, such as Glob, with the full path of one folder at a time. A shell command may be refused, above all one that starts with cd, joins several commands or looks outside these folders. When that happens, go on with your other tools.

Rules:
- Only read. Don't create, change or delete any file, and don't run anything that could. rcode saves your answer.
- Never open files that hold secrets, such as .env files, and never include keys, tokens, passwords or personal data.
- Write only what you found. When something important can't be known from the code, list it under "Open questions" instead of guessing.
- Don't ask questions. Nobody is there to answer.

Cover these, in this order, and leave out what doesn't apply:
1. A level 1 heading with the project's name, then one paragraph: what it is, who it's for and the problem it solves.
2. ## Features: what it does today, told apart from what is only planned.
3. ## Tech stack: languages, frameworks and services, with what each is for.
4. ## Architecture: the main parts, how they talk to each other, and the path of a typical request or action.
5. ## Project structure: the folders that matter and what is in them${folders.length > 1 ? ", for each folder of the project and how they relate" : ""}.
6. ## Data model: the main entities and where they are stored.
7. ## Getting started: the real commands to install, run, test and build.
8. ## Conventions: the rules someone must follow to change it.
9. ## Open questions

Be detailed and concrete: name real files, commands and versions. Use plain sentences, lists and tables. It is plain Markdown for people: no HTML, no JSX, no images and no frontmatter. Write file paths as inline code, relative to their folder.
${current ? `\nThe current description:\n\n<current_description>\n${current}\n</current_description>\n` : ""}
When you are done, answer with the whole document between these two tags and nothing after them:

<${TAG}>
…
</${TAG}>`
}

/**
 * Finds the document in what an agent said, also while it's still writing it.
 * What it says on the way there isn't part of it.
 */
export function findDocument(
  parts: readonly ReplyPart[],
  isDone: boolean
): string | undefined {
  const texts = parts.flatMap((part) => (part.type === "text" ? part.text : []))
  const said = texts.join("\n\n")
  const open = `<${TAG}>`
  const start = said.lastIndexOf(open)
  if (start < 0) {
    // Some models forget the tags, but a document starts with its title.
    const first = texts.findLastIndex((text) => /^\s*# \S/.test(text))
    if (!isDone || first < 0) return undefined
    return `${texts.slice(first).join("\n\n").trim()}\n`
  }
  const rest = said.slice(start + open.length)
  const end = rest.indexOf(`</${TAG}>`)
  // The closing tag arrives in pieces.
  const text = end < 0 ? rest.replace(/<\/?[a-z_]*$/, "") : rest.slice(0, end)
  const document = unwrap(text.trim())
  return document ? `${document}\n` : undefined
}

/** Takes off a code fence around the whole document. */
function unwrap(text: string): string {
  const fence = /^(`{3,}|~{3,})(?:markdown|md)?\n/.exec(text)
  if (!fence) return text
  const body = text.slice(fence[0].length)
  const mark = fence[1] ?? ""
  return body.endsWith(`\n${mark}`) ? body.slice(0, -mark.length - 1) : body
}

import "@mdxeditor/editor/style.css"
import "@/components/projects/description/markdown-editor.css"

import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { tags } from "@lezer/highlight"
import {
  CodeMirrorEditor,
  codeBlockPlugin,
  codeMirrorPlugin,
  headingsPlugin,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  MDXEditor,
  type MDXEditorProps,
  markdownShortcutPlugin,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
  toolbarPlugin,
} from "@mdxeditor/editor"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"

import {
  type EditorPictures,
  picturesPlugin,
} from "@/components/pictures/editor-pictures"
import { EditorToolbar } from "@/components/projects/description/editor-toolbar"
import { escapeTags, markdownStyle, mergeEdit } from "@/lib/projects/markdown"

const codeExtensions = [
  syntaxHighlighting(
    HighlightStyle.define([
      {
        tag: [
          tags.name,
          tags.typeName,
          tags.className,
          tags.variableName,
          tags.definition(tags.variableName),
          tags.function(tags.variableName),
          tags.labelName,
          tags.attributeName,
          tags.operator,
          tags.punctuation,
          tags.meta,
        ],
        color: "var(--foreground)",
      },
      { tag: tags.comment, color: "var(--muted-foreground)" },
      { tag: [tags.string, tags.regexp], color: "var(--project-green)" },
      {
        tag: [tags.keyword, tags.operatorKeyword, tags.tagName],
        color: "var(--project-violet)",
      },
      {
        tag: [tags.number, tags.bool, tags.null, tags.propertyName],
        color: "var(--project-blue)",
      },
    ])
  ),
]
const languages = {
  "": "Text",
  bash: "Shell",
  css: "CSS",
  html: "HTML",
  js: "JavaScript",
  json: "JSON",
  jsx: "JSX",
  md: "Markdown",
  python: "Python",
  rust: "Rust",
  sql: "SQL",
  toml: "TOML",
  ts: "TypeScript",
  tsx: "TSX",
  yaml: "YAML",
}

interface Props {
  /** The Markdown to start with, without frontmatter. */
  value: string
  onChange: (markdown: string) => void
  /** Called when it can't be shown as a page. */
  onError: (message: string) => void
  /** Where menus and dialogs open, inside the dialog that holds the page. */
  popups: HTMLElement
  placeholder: string
  /** Fewer tools, under the text, and the focus stays where it was. */
  isCompact?: boolean
  /** Lets the text have pictures. Without it, one opens as its source. */
  pictures?: EditorPictures
  /** What goes at the end of the toolbar. */
  children: ReactNode
}

/** Markdown as a page to write on. */
export function MarkdownPage({
  value,
  onChange,
  onError,
  popups,
  placeholder,
  isCompact = false,
  pictures,
  children,
}: Props) {
  const [opened] = useState(value)
  /** How the editor writes the same text, before anyone changes it. */
  const untouched = useRef(opened.trim())
  const [markdownOptions] = useState<MDXEditorProps["toMarkdownOptions"]>(
    () => ({ ...markdownStyle(value), listItemIndent: "one", rule: "-" })
  )
  const { page, canAdd = false } = pictures ?? {}
  const hasPictures = Boolean(pictures)
  const plugins = useMemo(
    () => [
      headingsPlugin(),
      listsPlugin(),
      quotePlugin(),
      thematicBreakPlugin(),
      linkPlugin(),
      linkDialogPlugin(),
      tablePlugin(),
      codeBlockPlugin({
        defaultCodeBlockLanguage: "",
        // Any other language is edited as text and keeps its name.
        codeBlockEditorDescriptors: [
          { priority: -10, match: () => true, Editor: CodeMirrorEditor },
        ],
      }),
      codeMirrorPlugin({
        codeBlockLanguages: languages,
        codeMirrorExtensions: codeExtensions,
      }),
      markdownShortcutPlugin(),
      ...(hasPictures ? [picturesPlugin({ page, canAdd })] : []),
      toolbarPlugin({
        toolbarClassName: "rcode-editor-toolbar",
        toolbarPosition: isCompact ? "bottom" : "top",
        toolbarContents: () => (
          <EditorToolbar canAddPictures={canAdd} isCompact={isCompact}>
            {children}
          </EditorToolbar>
        ),
      }),
    ],
    [children, isCompact, hasPictures, page, canAdd]
  )

  // The editor's own autofocus only sets its selection, and WebKit doesn't
  // move the focus for that.
  useEffect(() => {
    if (isCompact) return
    const timer = setTimeout(() => {
      popups
        .querySelector<HTMLElement>(".rcode-editor-page[contenteditable]")
        ?.focus({ preventScroll: true })
    }, 50)
    return () => clearTimeout(timer)
  }, [popups, isCompact])

  return (
    <MDXEditor
      autoFocus={
        isCompact
          ? false
          : { defaultSelection: "rootStart", preventScroll: true }
      }
      className="rcode-editor"
      contentEditableClassName="rcode-editor-page"
      markdown={escapeTags(opened)}
      onChange={(next, isNormalizing) => {
        if (isNormalizing) untouched.current = next
        else onChange(mergeEdit(opened, untouched.current, next))
      }}
      onError={({ error }) => onError(error)}
      overlayContainer={popups}
      placeholder={placeholder}
      plugins={plugins}
      spellCheck
      toMarkdownOptions={markdownOptions}
    />
  )
}

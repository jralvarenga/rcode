import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@repo/ui/components/questionnaire"
import { type FormEvent, useMemo } from "react"

import type { AgentQuestion, SessionAnswer } from "@/models/agents/session"

interface Props {
  questions: AgentQuestion[]
  onAnswer: (answer: SessionAnswer) => void
}

/** Lets the agent ask something, one question at a time. */
export function QuestionCard({ questions, onAnswer }: Props) {
  const items = useMemo(
    () =>
      questions.map(({ options }, index) => ({
        name: String(index),
        required: false,
        choices: options.map(({ label }) => ({ value: label })),
      })),
    [questions]
  )

  /** Sends the chosen labels and typed text under each question's id. */
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const answers = Object.fromEntries(
      questions.map(({ id }, index) => [
        id,
        data.getAll(String(index)).map(String).filter(Boolean),
      ])
    )
    onAnswer({ type: "answers", answers })
  }

  return (
    <Questionnaire
      className="gap-4 rounded-2xl border bg-card p-4 shadow-sm"
      items={items}
      onSubmit={submit}
    >
      {questions.length > 1 && <QuestionnaireProgress />}
      {questions.map(({ id, text, options, multiple }, index) => (
        <QuestionnaireItem
          className="gap-3"
          key={id}
          multiple={multiple}
          name={String(index)}
        >
          <QuestionnaireTitle className="font-medium">
            {text}
          </QuestionnaireTitle>
          <QuestionnaireChoices className="max-h-[36svh] scroll-fade gap-1.5 overflow-y-auto p-1">
            {options.map(({ label, description }) => (
              <QuestionnaireChoice
                className="min-h-9 rounded-lg px-3 py-2 shadow-none"
                key={label}
                value={label}
              >
                <span>{label}</span>
                {description && (
                  <QuestionnaireChoiceDescription>
                    {description}
                  </QuestionnaireChoiceDescription>
                )}
              </QuestionnaireChoice>
            ))}
            <QuestionnaireInput
              aria-label="Another answer"
              placeholder="Something else…"
            />
          </QuestionnaireChoices>
        </QuestionnaireItem>
      ))}
      <QuestionnaireActions>
        <QuestionnairePrevious size="sm" />
        <QuestionnaireSkip size="sm" variant="ghost" />
        <QuestionnaireNext size="sm" />
        <QuestionnaireSubmit size="sm">Answer</QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
  )
}

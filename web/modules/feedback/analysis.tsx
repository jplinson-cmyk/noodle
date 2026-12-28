import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ActivityPage } from '../../app/activity.tsx'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Card, EmptyState, Markdown, Select, useList } from '../../ui/index.ts'
import { closedText, Export, Facts } from './parts.tsx'

type Asked = Answer['feedback']['analysis']['questions'][number]

/** What everybody answered, together. */
export default function Analysis() {
  const activityId = useNumber('activity')
  const [{ group }, setList] = useList({ group: 0 })
  const analysis = useQuery(trpc.feedback.analysis.queryOptions({ activityId, group: group || null }, { placeholderData: keepPreviousData }))
  return (
    <ActivityPage activityId={activityId} query={analysis} heading="Analysis">
      {({ staff, closed, numbered, groups, count, questions }) => (
        <>
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <Facts facts={{ 'Submitted answers': count, Questions: questions.length }} />
            <div className="flex flex-wrap items-end gap-2">
              {groups.length > 0 && (
                <Select
                  label="Group"
                  empty="Everyone"
                  options={groups.map(({ id, name }) => ({ value: id, label: name }))}
                  value={group || null}
                  onChange={(group: number | null) => setList({ group: group ?? 0 })}
                />
              )}
              {staff && count > 0 && <Export activityId={activityId} />}
            </div>
          </div>
          {count === 0 ? (
            <EmptyState icon="chart-bar" title={closed ? closedText : 'No answers yet'} />
          ) : (
            <ol className="space-y-4">
              {questions.map((question, i) => (
                <li key={question.id}>
                  <Card>
                    <div className="flex gap-2 font-bold">
                      {numbered && <span>{i + 1}.</span>}
                      <Markdown text={question.prompt} className="min-w-0" />
                    </div>
                    <Result {...question} />
                  </Card>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </ActivityPage>
  )
}

const Result = ({ several, answered, average, choices, texts }: Asked) => (
  <>
    <p className="mt-1 text-sm text-muted">
      {answered} {answered === 1 ? 'answer' : 'answers'}
      {average !== null && `, average ${average.toFixed(2)}`}
      {several && '. People could pick more than one, so this can add up to more than 100%.'}
    </p>
    {choices.length > 0 && (
      <ul className="mt-4 space-y-3">
        {choices.map(({ id, text, count, percent }) => (
          <li key={id}>
            <div className="flex justify-between gap-4 text-sm">
              <span className="min-w-0 wrap-anywhere">{text}</span>
              <span className="shrink-0 tabular-nums">
                {count} ({Math.round(percent)}%)
              </span>
            </div>
            <div className="mt-1 h-3 overflow-hidden rounded-sm bg-sunk-strong" aria-hidden="true">
              <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
            </div>
          </li>
        ))}
      </ul>
    )}
    {texts.length > 0 && (
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard has to reach what scrolls
      <ul tabIndex={0} aria-label="Answers" className="mt-4 max-h-96 divide-y divide-line overflow-y-auto rounded-md border border-line">
        {texts.map((text, i) => (
          // Two people can write the same, and the order never changes.
          <li key={`${i} ${text}`} className="px-4 py-2 wrap-anywhere whitespace-pre-line">
            {text}
          </li>
        ))}
      </ul>
    )}
  </>
)

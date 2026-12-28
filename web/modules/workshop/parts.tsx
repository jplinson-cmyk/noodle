import type { Strategy } from '../../../shared/workshop.ts'
import type { Answer } from '../../app/api.ts'
import { Badge, FileList, Markdown, Time } from '../../ui/index.ts'

export const LateBadge = () => <Badge tone="warning">Late</Badge>

export const pointsText = (points: number): string => `${points} ${points === 1 ? 'point' : 'points'}`

/** One piece of work to read. untitled: the page around it has its title already. */
export function Work({ work, untitled }: { work: Answer['workshop']['submission']['work']; untitled?: boolean }) {
  return (
    <article className="space-y-4" aria-label={work.title}>
      <div>
        {!untitled && <h3 className="text-lg font-bold wrap-anywhere text-ink">{work.title}</h3>}
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {work.example ? (
            <Badge>Example</Badge>
          ) : (
            <>
              <span>by {work.author}</span>
              <span>
                handed in <Time value={work.submitted_at} />
              </span>
              {work.late && <LateBadge />}
            </>
          )}
        </p>
      </div>
      {work.body && <Markdown text={work.body} className="wrap-anywhere" />}
      <FileList files={work.files} />
    </article>
  )
}

type Submission = Answer['workshop']['submission']
export type Criterion = Submission['criteria'][number]
type Filled = Pick<Submission['assessments'][number], 'answers' | 'feedback'>

/** One filled-in assessment form to read. */
export const FilledForm = ({ strategy, criteria, filled }: { strategy: Strategy; criteria: Criterion[]; filled: Filled }) => (
  <dl className="divide-y divide-line rounded-md border border-line">
    {criteria.map((criterion) => {
      const answer = filled.answers[criterion.id]
      return (
        <div key={criterion.id} className="space-y-2 px-4 py-3">
          <dt className="font-semibold text-ink">
            <Markdown text={criterion.description} />
          </dt>
          <dd className="space-y-2">
            {answer && <Given strategy={strategy} criterion={criterion} points={answer.points ?? 0} level={answer.level} />}
            {answer?.comment && <Markdown text={answer.comment} className="wrap-anywhere" />}
          </dd>
        </div>
      )
    })}
    {filled.feedback && (
      <div className="space-y-2 px-4 py-3">
        <dt className="font-semibold text-ink">Overall feedback</dt>
        <dd>
          <Markdown text={filled.feedback} className="wrap-anywhere" />
        </dd>
      </div>
    )}
  </dl>
)

function Given({ strategy, criterion, points, level }: { strategy: Strategy; criterion: Criterion; points: number; level: number | null }) {
  if (strategy === 'comments') return null
  if (strategy === 'errors') return <p>{points > 0 ? criterion.yes_label : criterion.no_label}</p>
  if (strategy === 'rubric') {
    return (
      <p>
        {criterion.levels.find((one) => one.id === level)?.definition} <span className="text-muted">({pointsText(points)})</span>
      </p>
    )
  }
  return (
    <p>
      Grade: {points} of {criterion.max_points} {criterion.weight > 1 && <span className="text-muted">(weight {criterion.weight})</span>}
    </p>
  )
}

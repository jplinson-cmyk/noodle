import { useQuery } from '@tanstack/react-query'
import { points, type StatisticsSet, statisticsSets } from '../../../shared/quizzes.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Badge, EmptyState, Heading, Help, Load, Select, Table, useList } from '../../ui/index.ts'
import { Bars, Download, type Frame, ReportPage } from './report-parts.tsx'

export default function StatisticsPage() {
  return <ReportPage report="/statistics">{(page) => <Statistics {...page} />}</ReportPage>
}

type Statistics = Answer['quizzes']['statistics']

const none = '\u2013'
const percent = (value: number | null) => (value === null ? none : `${points(value, 2)}%`)
const plain = (value: number | null) => (value === null ? none : points(value, 4))

function Statistics({ activityId, frame, group }: { activityId: number; frame: Frame; group: number | null }) {
  const [list, setList] = useList({ from: 'highest' })
  const from = (list.from in statisticsSets ? list.from : 'highest') as StatisticsSet
  const query = useQuery(trpc.quizzes.statistics.queryOptions({ activityId, group, from }))
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Select label="Calculate statistics from" className="w-full max-w-xs" options={statisticsSets} value={from} onChange={(from: string) => setList({ from })} />
        {query.data && query.data.used > 0 && (
          <Download address={`/activities/${activityId}/reports/download?report=statistics&from=${from}${group === null ? '' : `&group=${group}`}`} />
        )}
      </div>
      <Load query={query}>
        {(statistics) =>
          statistics.used === 0 ? (
            <EmptyState icon="chart-bar" title="No statistics yet">
              They appear when at least one attempt is finished and fully marked.
            </EmptyState>
          ) : (
            <>
              <QuizFacts title={frame.title} statistics={statistics} />
              <Structure rows={statistics.rows} />
            </>
          )
        }
      </Load>
    </div>
  )
}

function QuizFacts({ title, statistics: { counts, averages, spread } }: { title: string; statistics: Statistics }) {
  const facts: [string, string | number, string?][] = [
    ['Quiz name', title],
    ['Number of graded first attempts', counts.first],
    ['Total number of graded attempts', counts.all],
    ['Average grade of first attempts', percent(averages.first)],
    ['Average grade of all attempts', percent(averages.all)],
    ['Average grade of last attempts', percent(averages.last)],
    ['Average grade of highest graded attempts', percent(averages.highest)],
    ['Median grade', percent(spread.median), 'Half of the attempts chosen above scored less, half scored more.'],
    ['Standard deviation', percent(spread.deviation), 'How far grades lie from the average. Between 12% and 18% is usual.'],
    ['Score distribution skewness', plain(spread.skewness), 'Below 0: a long tail of low grades. Above 0: a long tail of high grades.'],
    ['Score distribution kurtosis', plain(spread.kurtosis), 'Above 1 means the quiz does not tell average students apart well.'],
    ['Coefficient of internal consistency', percent(spread.consistency), 'Whether the questions measure the same thing. Higher is better; above 75% is good.'],
    ['Error ratio', percent(spread.error_ratio), 'How much of the spread in grades is chance. Lower is better.'],
    ['Standard error', percent(spread.standard_error), 'How far a grade may be off by luck, up or down.'],
  ]
  return (
    <section>
      <Heading level={3} className="mb-3">
        Quiz information
      </Heading>
      <Table label="Quiz information">
        {facts.map(([label, value, help], index) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td className={index === 0 ? 'wrap-anywhere' : 'whitespace-nowrap'}>{value}</td>
            <td className="text-sm text-muted">{help}</td>
          </tr>
        ))}
      </Table>
    </section>
  )
}

const helps = {
  'Facility index': 'The average mark as a percentage. Higher means easier.',
  'Standard deviation': 'How much the marks for this question differ.',
  'Random guess score': 'What a blind guess earns on average.',
  'Intended weight': 'The share of the quiz marks you gave this question.',
  'Effective weight': 'The share this question really had in the differences between grades.',
  'Discrimination index': 'Whether students who do well in the rest of the quiz also do well here. Higher is better.',
  'Discriminative efficiency': 'The discrimination index compared with the best possible for a question this easy or hard.',
}

function Rating({ value }: { value: number }) {
  if (value >= 50) return <Badge tone="success">Very good</Badge>
  if (value >= 30) return <Badge tone="success">Adequate</Badge>
  if (value >= 20) return <Badge tone="warning">Weak</Badge>
  if (value >= 5) return <Badge tone="warning">Very weak</Badge>
  return <Badge tone="danger">Check this question</Badge>
}

const Structure = ({ rows }: { rows: Statistics['rows'] }) => (
  <section>
    <Heading level={3} className="mb-3">
      Quiz structure analysis
    </Heading>
    <Table
      label="Quiz structure analysis"
      head={
        <>
          <th scope="col">
            <abbr title="Question number" className="no-underline">
              Q#
            </abbr>
          </th>
          <th scope="col">Question name</th>
          <th scope="col">Attempts</th>
          {Object.entries(helps).map(([label, help]) => (
            <th key={label} scope="col">
              <span className="flex items-start gap-1">
                {label} <Help label={`Help with ${label}`}>{help}</Help>
              </span>
            </th>
          ))}
        </>
      }
    >
      {rows.map((row) => (
        <tr key={row.number}>
          <td>{row.number}</td>
          <th scope="row">
            <span className="block">{row.name}</span>
            <span className="text-sm font-normal text-muted">{row.type}</span>
          </th>
          <td>{row.attempts}</td>
          <td>{percent(row.facility)}</td>
          <td>{percent(row.deviation)}</td>
          <td>{percent(row.guess)}</td>
          <td>{percent(row.intended)}</td>
          <td>{percent(row.effective)}</td>
          <td>
            {percent(row.discrimination)} {row.discrimination !== null && <Rating value={row.discrimination} />}
          </td>
          <td>{percent(row.efficiency)}</td>
        </tr>
      ))}
    </Table>
    <Bars
      heading="How easy each question was (facility index)"
      rows={rows.map(({ number, name, facility }) => ({ label: `Q. ${number} ${name}`, value: facility === null ? none : `${Math.round(facility)}%`, length: facility ?? 0 }))}
    />
  </section>
)

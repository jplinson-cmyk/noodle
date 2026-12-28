import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { type ImportResult, importForm, importOptions } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, Checkbox, EmptyState, ErrorText, FieldGroup, Form, Load, SearchField, StickyFooter, Submit, Table, useForm, useList } from '../../ui/index.ts'
import { CoursePage } from './parts.tsx'

const steps = ['Course', 'Include', 'Sections and activities', 'Confirmation']
type Option = keyof typeof importOptions
const options = Object.keys(importOptions) as Option[]
const help: Partial<Record<Option, string>> = {
  groups: 'Without the people in them. A group with the same name is used as it is.',
  gradebook: 'Without any marks. One with the same name is used as it is.',
}
/** For the last look. */
const short: Record<Option, string> = {
  activities: 'activities',
  names: 'section names',
  visibility: 'hidden sections',
  groups: 'groups',
  gradebook: 'grade categories and items',
}

/** Four steps: choose a course, what to include, which sections and activities, and a last look. The number of the import stands in the address, so its result can be found again. */
export default function ImportCourse() {
  const courseId = useNumber('course')
  const [{ run }, setList] = useList({ run: 0 })
  const [search, setSearch] = useState('')
  const [sourceId, setSourceId] = useState<number | null>(null)
  const [isChosen, setIsChosen] = useState(false)
  const sources = useQuery(trpc.courses.importSources.queryOptions({ courseId, search }, { placeholderData: keepPreviousData }))
  const result = useQuery(
    trpc.courses.importResult.queryOptions(
      { courseId, importId: run },
      { enabled: run > 0, refetchInterval: ({ state: { data } }) => (data?.status === 'queued' || data?.status === 'running' ? 3000 : false) },
    ),
  )

  return (
    <CoursePage title="Import" about="Adds sections and activities of another course to the end of this one. Nothing here is replaced." query={sources}>
      {(sources) =>
        run > 0 && result.data?.status !== 'failed' ? (
          <Load query={result}>{({ result }) => (result ? <Done courseId={courseId} {...result} /> : <Running />)}</Load>
        ) : (
          <>
            {run > 0 && (
              <Alert tone="danger" role="alert" className="mb-4">
                The import did not work, and nothing was added. Try again, or choose fewer activities.
              </Alert>
            )}
            {isChosen && sourceId !== null ? (
              <Source
                courseId={courseId}
                sourceId={sourceId}
                to={`${sources.title} (${sources.code})`}
                onBack={() => setIsChosen(false)}
                onStart={(id) => {
                  setIsChosen(false)
                  setList({ run: id })
                }}
              />
            ) : (
              <Choose {...sources} courseId={courseId} search={search} onSearch={setSearch} sourceId={sourceId} onChoose={setSourceId} onNext={() => setIsChosen(true)} />
            )}
          </>
        )
      }
    </CoursePage>
  )
}

const Running = () => <Alert>The import is running. The result appears here. You can also leave this page: the new sections appear in the course when it is done.</Alert>

const Done = ({ courseId, sections, activities, skipped }: { courseId: number } & ImportResult) => (
  <>
    <Alert tone="success" className="mb-4">
      Import finished: {sections} sections and {activities} activities were added.
    </Alert>
    {skipped.length > 0 && (
      <Alert tone="warning" className="mb-4">
        These could not be copied, because their settings are no longer allowed or their add-on is not here: {skipped.join(', ')}
      </Alert>
    )}
    <ul className="mb-4 list-disc space-y-1 ps-5">
      <li>Dates were kept, so check when each activity opens and is due.</li>
      <li>An access rule about something you did not import keeps students out until you change it.</li>
    </ul>
    <Button variant="primary" to={`/courses/${courseId}`}>
      Continue
    </Button>
  </>
)

const Steps = ({ step }: { step: number }) => (
  <ol className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
    {steps.map((name, index) => (
      <li key={name} aria-current={step === index + 1 ? 'step' : undefined} className={step === index + 1 ? 'font-semibold' : 'text-muted'}>
        {index + 1}. {name}
      </li>
    ))}
  </ol>
)

/** Says so at once to a screen reader. */
const Problem = ({ children }: { children: string | false }) => (
  <div role="alert" className="my-2">
    <ErrorText>{children || undefined}</ErrorText>
  </div>
)

function Choose({
  courseId,
  courses,
  most,
  search,
  onSearch,
  sourceId,
  onChoose,
  onNext,
}: Pick<Answer['courses']['importSources'], 'courses' | 'most'> & {
  courseId: number
  search: string
  onSearch: (search: string) => void
  sourceId: number | null
  onChoose: (id: number) => void
  onNext: () => void
}) {
  const [asks, setAsks] = useState(false)
  // One that the search has taken off the list is no choice any more, because nobody would see it.
  const isChosen = courses.some((course) => course.id === sourceId)
  const next = (event: FormEvent) => {
    event.preventDefault()
    if (isChosen) onNext()
    else setAsks(true)
  }
  return (
    <>
      <Steps step={1} />
      <form onSubmit={next}>
        <FieldGroup label="Search courses" className="mb-4 max-w-md">
          <SearchField label="Search courses" value={search} onChange={onSearch} className="w-full" />
        </FieldGroup>
        {courses.length === 0 ? (
          <EmptyState icon="academic-cap" title="No courses found">
            {search ? 'Try another name.' : 'You can import from courses you teach.'}
          </EmptyState>
        ) : (
          <Table
            label="Courses to import from"
            head={
              <>
                <th scope="col">Short name</th>
                <th scope="col">Full name</th>
              </>
            }
          >
            {courses.map(({ id, code, title }) => (
              <tr key={id}>
                <td>
                  <label className="flex min-h-8 items-center gap-2">
                    <input type="radio" name="source" className="choice" checked={sourceId === id} onChange={() => onChoose(id)} />
                    {code}
                  </label>
                </td>
                <td>{title}</td>
              </tr>
            ))}
          </Table>
        )}
        {courses.length === most && <p className="mt-2 text-sm text-muted">Only the first {most} are shown. Search to find another.</p>}
        <Problem>{asks && !isChosen && 'Choose a course to import from.'}</Problem>
        <StickyFooter>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary">
              Next
            </Button>
            <Button to={`/courses/${courseId}`}>Cancel</Button>
          </div>
        </StickyFooter>
      </form>
    </>
  )
}

type Going = { courseId: number; to: string; onBack: () => void; onStart: (id: number) => void }

function Source({ sourceId, ...going }: Going & { sourceId: number }) {
  const source = useQuery(trpc.courses.importSource.queryOptions({ courseId: going.courseId, sourceId }))
  return <Load query={source}>{(source) => <Rest source={source} {...going} />}</Load>
}

/** Steps 2 to 4. */
function Rest({ source, courseId, to, onBack, onStart }: Going & { source: Answer['courses']['importSource'] }) {
  const [step, setStep] = useState(2)
  const [asks, setAsks] = useState(false)
  const everything = {
    sectionIds: source.sections.map((section) => section.value),
    activityIds: source.sections.flatMap((section) => section.activities.map((activity) => activity.value)),
  }
  const form = useForm(importForm, trpc.courses.import.mutationOptions(), {
    values: { sourceId: source.id, activities: true, names: true, visibility: true, groups: false, gradebook: false, ...everything },
    input: (values) => ({ courseId, ...values }),
    done: ({ id }) => onStart(id),
  })
  const { sectionIds, activityIds, activities } = form.values
  const select = (chosen: typeof everything) => {
    form.set('sectionIds', chosen.sectionIds)
    form.set('activityIds', chosen.activityIds)
  }
  const tick = (name: 'sectionIds' | 'activityIds', id: number) => ({
    value: form.values[name].includes(id),
    onChange: (on: boolean) => form.set(name, on ? [...form.values[name], id] : form.values[name].filter((one) => one !== id)),
  })
  const next = async (): Promise<false> => {
    const isEmpty = step === 3 && sectionIds.length === 0
    setAsks(isEmpty)
    if (!isEmpty) setStep(step + 1)
    return false
  }

  return (
    <>
      <Steps step={step} />
      {/* Enter goes on like the button, and only the last step sends anything. */}
      <Form form={step === 4 ? form : { ...form, submit: next }} className="">
        {step === 2 && (
          <div className="space-y-3">
            {options.map((name) => (
              <Checkbox key={name} label={importOptions[name]} description={help[name]} {...form.field(name)} />
            ))}
          </div>
        )}
        {step === 3 && (
          <>
            <div className="mb-4 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => select(everything)}>
                Select all
              </Button>
              <Button size="sm" onClick={() => select({ sectionIds: [], activityIds: [] })}>
                Select none
              </Button>
            </div>
            <Problem>{asks && sectionIds.length === 0 && 'Choose at least one section.'}</Problem>
            <div className="space-y-4">
              {source.sections.map((section) => (
                <Card key={section.value}>
                  <Checkbox label={section.label} {...tick('sectionIds', section.value)} />
                  {activities && (
                    <div className="mt-3 space-y-2 border-s border-line ps-4">
                      {section.activities.length === 0 && <p className="text-sm text-muted">No activities</p>}
                      {section.activities.map((activity) => (
                        <Checkbox key={activity.value} label={activity.label} disabled={!sectionIds.includes(section.value)} {...tick('activityIds', activity.value)} />
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
            <p className="mt-3 text-sm text-muted">An activity is only added together with its section. What is in General goes to General here.</p>
          </>
        )}
        {step === 4 && (
          <>
            <Card>
              <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                <dt className="font-medium">From</dt>
                <dd>
                  {source.title} ({source.code})
                </dd>
                <dt className="font-medium">To</dt>
                <dd>{to}</dd>
                <dt className="font-medium">Include</dt>
                <dd>
                  {options
                    .filter((name) => form.values[name])
                    .map((name) => short[name])
                    .join(', ') || 'Nothing extra'}
                </dd>
              </dl>
              <ul className="mt-4 space-y-2">
                {source.sections
                  .filter((section) => sectionIds.includes(section.value))
                  .map((section) => (
                    <li key={section.value}>
                      <span className="font-medium">{section.label}</span>{' '}
                      {activities && (
                        <span className="text-sm text-muted">
                          {section.activities
                            .filter((activity) => activityIds.includes(activity.value))
                            .map((activity) => activity.label)
                            .join(', ')}
                        </span>
                      )}
                    </li>
                  ))}
              </ul>
            </Card>
            <p className="mt-3 text-sm text-muted">Student work, marks and posts are never copied.</p>
          </>
        )}
        <StickyFooter>
          <div className="flex flex-wrap gap-2">
            <Button disabled={form.busy} onClick={() => (step === 2 ? onBack() : setStep(step - 1))}>
              Previous
            </Button>
            {/* The second click of a double click on Next would go past a step, or start the import. */}
            <Submit onClick={(event) => event.detail > 1 && event.preventDefault()}>{step === 4 ? 'Perform import' : 'Next'}</Submit>
            <Button to={`/courses/${courseId}`}>Cancel</Button>
          </div>
        </StickyFooter>
      </Form>
    </>
  )
}

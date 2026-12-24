import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { z } from 'zod'
import { showPercent } from '../../../shared/lesson.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Alert, Button, Card, EmptyState, ErrorText, Form, Input, Load, Submit, Table, TextLink, Time, useForm } from '../../ui/index.ts'
import { count, Facts } from './parts.tsx'

type Home = Answer['lesson']['home']

/** What stands on the page of the activity. */
export default function LessonHome({ activityId }: { activityId: number }) {
  const home = useQuery(trpc.lesson.home.queryOptions({ activityId }))
  return (
    <Load query={home}>
      {(home) => (
        <section className="space-y-6" aria-label="Lesson">
          {home.staff && <Facts facts={{ Pages: home.pages, 'Finished attempts': home.staff.finished }} />}
          {home.staff && home.staff.waiting > 0 && (
            <Alert>
              {count(home.staff.waiting, 'essay is', 'essays are')} waiting for a mark.{' '}
              <TextLink to={`/activities/${activityId}/lesson/essays`} className="font-medium underline">
                Mark essays
              </TextLink>
            </Alert>
          )}
          {home.minutes && <p>You have {count(home.minutes, 'minute')} from the moment you start.</p>}
          <Begin activityId={activityId} home={home} />
          {home.attempts.length > 0 && <Attempts activityId={activityId} home={home} />}
        </section>
      )}
    </Load>
  )
}

function Begin({ activityId, home }: { activityId: number; home: Home }) {
  const play = `/activities/${activityId}/lesson/play`
  const pages = `/activities/${activityId}/lesson/pages`

  if (home.inProgress) return <GoOn activityId={activityId} play={play} />
  if (home.mayStart) return <Start activityId={activityId} play={play} pages={pages} home={home} />
  if (home.pages === 0) {
    return (
      <EmptyState
        icon="map"
        title="This lesson has no pages yet"
        actions={
          home.mayEdit && (
            <Button variant="primary" to={pages}>
              Add pages
            </Button>
          )
        }
      />
    )
  }
  return home.takenOnce && <Alert>You have finished this lesson. It can be taken once.</Alert>
}

function GoOn({ activityId, play }: { activityId: number; play: string }) {
  const navigate = useNavigate()
  const restart = useMutation(trpc.lesson.restart.mutationOptions({ onSuccess: () => navigate(play) }))
  return (
    <Card className="space-y-4">
      <p>You are in the middle of this lesson. Go on where you stopped?</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" to={play}>
          Yes, go on
        </Button>
        <Button busy={restart.isPending} onClick={() => restart.mutate({ activityId })}>
          No, go to the first page
        </Button>
      </div>
      <ErrorText>{restart.error?.message}</ErrorText>
    </Card>
  )
}

function Start({ activityId, play, pages, home }: { activityId: number; play: string; pages: string; home: Home }) {
  const navigate = useNavigate()
  const form = useForm(z.object({ password: z.string() }), trpc.lesson.start.mutationOptions(), {
    values: { password: '' },
    input: ({ password }) => ({ activityId, password }),
    done: () => navigate(play),
  })
  return (
    <Form form={form} className="max-w-md space-y-4">
      {home.needsPassword && <Input type="password" autoComplete="off" maxLength={100} label="This lesson needs a password" {...form.field('password')} />}
      <div className="flex flex-wrap gap-2">
        <Submit>{home.preview ? 'Preview' : home.attempts.length === 0 ? 'Start the lesson' : 'Take the lesson again'}</Submit>
        {home.mayEdit && <Button to={pages}>Edit pages</Button>}
      </div>
    </Form>
  )
}

const Attempts = ({ activityId, home }: { activityId: number; home: Home }) => (
  <Table
    label="Your attempts"
    head={
      <>
        <th scope="col">Attempt</th>
        <th scope="col">Finished</th>
        <th scope="col">Score</th>
        {home.mayLookBack && (
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        )}
      </>
    }
  >
    {home.attempts.map(({ id, finished_at, percent }, i) => (
      <tr key={id}>
        <th scope="row">{i + 1}</th>
        <td>
          <Time value={finished_at} />
        </td>
        <td>{home.released ? showPercent(percent) : 'Not released yet'}</td>
        {home.mayLookBack && (
          <td>
            <TextLink to={`/activities/${activityId}/lesson/attempts/${id}`}>
              Look back<span className="sr-only"> at attempt {i + 1}</span>
            </TextLink>
          </td>
        )}
      </tr>
    ))}
  </Table>
)

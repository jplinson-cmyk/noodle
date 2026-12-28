import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { joinForm, visitForm } from '../../../shared/courses.ts'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { Card, Form, Heading, Input, Load, Markdown, PageHeader, Submit, Time, toast, useForm } from '../../ui/index.ts'

type Offer = Extract<Answer['courses']['joining'], { enter: null }>

export default function JoinCourse() {
  const courseId = useNumber('course')
  const joining = useQuery(trpc.courses.joining.queryOptions({ courseId }))
  return (
    <Load query={joining} whole>
      {(offer) => (offer.enter === null ? <Options courseId={courseId} offer={offer} /> : <Navigate to={offer.enter} replace />)}
    </Load>
  )
}

function Options({ courseId, offer: { title, summary, closedToMe, self, guests } }: { courseId: number; offer: Offer }) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} tabTitle="Enrolment options" breadcrumbs={[{ label: 'Courses', to: '/courses' }, { label: title }]} />
      {summary && (
        <Card className="max-w-3xl">
          <Markdown text={summary} />
        </Card>
      )}
      <h2 className="text-2xl font-bold">Enrolment options</h2>
      {closedToMe && (
        <Card className="max-w-3xl">
          <p>{closedToMe} Ask your teacher if this is not right.</p>
        </Card>
      )}
      {self && (
        <Option title={self.name}>
          {self.closed ? (
            <p className="text-muted">
              {self.closed === 'early' && (
                <>
                  You can join from <Time value={self.opensAt} />.
                </>
              )}
              {self.closed === 'late' && 'The time to join this course has passed.'}
              {self.closed === 'full' && 'This course is full.'}
            </p>
          ) : (
            <SelfEnrolment courseId={courseId} title={title} self={self} />
          )}
        </Option>
      )}
      {guests && (
        <Option title={guests.name}>
          <p className="text-muted">Guests read the course. They cannot hand in work, take quizzes or post.</p>
          <GuestAccess courseId={courseId} needsPassword={guests.needsPassword} />
        </Option>
      )}
    </div>
  )
}

const Option = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card className="max-w-3xl space-y-4">
    <Heading level={3}>{title}</Heading>
    {children}
  </Card>
)

function SelfEnrolment({ courseId, title, self }: { courseId: number; title: string; self: NonNullable<Offer['self']> }) {
  const navigate = useNavigate()
  const form = useForm(joinForm, trpc.courses.join.mutationOptions(), {
    values: { key: '' },
    input: (values) => ({ courseId, ...values }),
    done: ({ enter, joined }) => {
      if (joined) toast(`You have joined ${title}.`, 'success')
      navigate(enter)
    },
  })
  return (
    <Form form={form}>
      {self.takesKey ? (
        <Input
          type="password"
          label={self.needsKey ? 'Enrolment key' : 'Enrolment key (if you have one)'}
          description="Your teacher gives you this."
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={100}
          required={self.needsKey}
          {...form.field('key')}
        />
      ) : (
        <p className="text-muted">No enrolment key needed.</p>
      )}
      <div>
        <Submit>Enrol me</Submit>
      </div>
    </Form>
  )
}

function GuestAccess({ courseId, needsPassword }: { courseId: number; needsPassword: boolean }) {
  const navigate = useNavigate()
  const form = useForm(visitForm, trpc.courses.visit.mutationOptions(), {
    values: { password: '' },
    input: (values) => ({ courseId, ...values }),
    done: () => navigate(`/courses/${courseId}`),
  })
  return (
    <Form form={form}>
      {needsPassword && <Input type="password" label="Password" autoComplete="off" maxLength={100} required {...form.field('password')} />}
      <div>
        <Submit variant="default">Continue as a guest</Submit>
      </div>
    </Form>
  )
}

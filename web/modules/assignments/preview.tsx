// TEMPORARY, for looking at two parts whose page belongs to another module. Goes away before the end.
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { z } from 'zod'
import { assignmentDefaults, assignmentSettings } from '../../../shared/assignments.ts'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Card, Form, Load, PageHeader, StickyFooter, Submit, useForm } from '../../ui/index.ts'
import Home from './home.tsx'
import { useNumber } from './parts.tsx'
import Settings from './settings.tsx'

export default function Preview() {
  const activityId = useNumber('activity')
  const { what } = useParams()
  const course = useQuery(trpc.core.course.queryOptions({ courseId: 1 }))
  useFrame({ courseId: 1, activityId })
  return (
    <Load query={course}>
      {() => (
        <>
          <PageHeader title="Preview" />
          {what === 'settings' ? <Fields activityId={activityId} /> : <Home activityId={activityId} />}
        </>
      )}
    </Load>
  )
}

function Fields({ activityId }: { activityId: number }) {
  const form = useForm(z.object({ settings: assignmentSettings }), trpc.core.course.queryOptions as never, {
    values: { settings: { ...assignmentDefaults, accepts_text: true, workflow: true, team_submission: true } },
  })
  return (
    <Form form={form}>
      <Card>
        <Settings form={form.part('settings')} courseId={1} activityId={activityId} />
      </Card>
      <StickyFooter>
        <Submit>Save</Submit>
      </StickyFooter>
    </Form>
  )
}

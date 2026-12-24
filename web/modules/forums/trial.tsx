import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { forumSettings, newForum } from '../../../shared/forums.ts'
import { trpc } from '../../app/api.ts'
import { useFrame } from '../../app/frame.tsx'
import { Form, PageHeader, Submit, Tabs, useForm } from '../../ui/index.ts'
import Board from './board.tsx'
import { useNumber } from './parts.tsx'
import Settings from './settings.tsx'

// TEMPORARY: stands in for the page of the module content while that is not there.
export default function Trial() {
  const activityId = useNumber('activity')
  const top = useQuery(trpc.forums.search.queryOptions({ activityId, words: '' })).data?.top
  useFrame({ courseId: top?.course.id, activityId })
  if (location.pathname.endsWith('/edit')) return <Edit />
  return (
    <>
      <PageHeader title={top?.title ?? ''} breadcrumbs={[{ label: 'Trial' }]} />
      <Tabs items={top?.links ?? []} />
      <Board activityId={activityId} />
    </>
  )
}

function Edit() {
  const form = useForm(z.object({ settings: forumSettings }), { mutationFn: async () => 1 } as never, { values: { settings: newForum }, saved: 'Saved.' })
  return (
    <Form form={form as never} className="">
      <PageHeader title="Settings" />
      <Settings form={form.part('settings') as never} courseId={1} />
      <Submit />
    </Form>
  )
}

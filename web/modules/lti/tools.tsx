import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { type Answer, trpc } from '../../app/api.ts'
import { CourseNav, useCourse } from '../../app/course.tsx'
import { told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Badge, Button, Card, EmptyState, Heading, Load, PageHeader, toast } from '../../ui/index.ts'
import { ToolForm } from './tool-form.tsx'

type Tools = Answer['lti']['tools']

const title = 'External tools'

/** The tools of the course in the address, or those of the whole site. */
export default function ToolsPage() {
  const inAddress = useNumber('course')
  const courseId = useParams().course === undefined ? null : inAddress
  const tools = useQuery(trpc.lti.tools.queryOptions({ courseId }))
  const course = useCourse(courseId ?? undefined)
  useFrame({ courseId: course.data?.id })
  /** The tool in the form. Without an id it is a new one. */
  const [edited, setEdited] = useState<{ id: number | null } | null>(null)
  const close = () => {
    setEdited(null)
    // The button that had the focus goes away with the form.
    document.getElementById('main')?.focus({ preventScroll: true })
  }

  const way =
    courseId === null
      ? [
          { label: 'Site administration', to: '/admin' },
          { label: 'Plugins', to: '/admin?tab=plugins' },
        ]
      : [
          { label: 'My courses', to: '/my/courses' },
          { label: course.data?.code ?? '', to: `/courses/${courseId}` },
        ]
  return (
    <Load query={tools} whole>
      {({ tools, shared, platform }) => (
        <>
          <PageHeader
            title={title}
            breadcrumbs={[...way, { label: title }]}
            actions={
              !edited && (
                <Button variant="primary" onClick={() => setEdited({ id: null })}>
                  Add tool
                </Button>
              )
            }
          />
          {courseId !== null && <CourseNav courseId={courseId} />}
          <p className="mb-6 text-muted">{courseId === null ? 'Tools you add here can be used in every course.' : 'Tools you add here can only be used in this course.'}</p>
          {edited && <ToolForm key={edited.id} courseId={courseId} toolId={edited.id} close={close} />}
          {tools.length === 0 && !edited && <EmptyState icon="puzzle-piece" title="No tools yet" />}
          <ul className="space-y-4">
            {tools.map((tool) => (
              <li key={tool.id}>
                <ToolCard tool={tool} platform={platform} courseId={courseId} edit={() => setEdited({ id: tool.id })} gone={() => edited?.id === tool.id && setEdited(null)} />
              </li>
            ))}
          </ul>
          {shared.length > 0 && (
            <>
              <h2 className="mt-8 mb-3 text-2xl/7 font-bold">Tools for every course</h2>
              <ul className="list-disc space-y-1 ps-5">
                {shared.map((tool) => (
                  <li key={tool.id} className="wrap-anywhere">
                    {tool.name}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Load>
  )
}

function ToolCard({
  tool,
  platform,
  courseId,
  edit,
  gone,
}: {
  tool: Tools['tools'][number]
  platform: Tools['platform']
  courseId: number | null
  edit: () => void
  gone: () => void
}) {
  const remove = useMutation(
    trpc.lti.deleteTool.mutationOptions({
      ...told,
      onSuccess: () => {
        toast('Tool deleted.', 'success')
        gone()
      },
    }),
  )
  const uses = tool.uses === 1 ? '1 activity' : `${tool.uses} activities`
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <Heading>{tool.name}</Heading>
          <p className="mt-1 text-sm text-muted wrap-anywhere">{tool.url}</p>
          {tool.description && <p className="mt-2 wrap-anywhere whitespace-pre-line">{tool.description}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge>LTI {tool.version}</Badge>
            {!tool.is_enabled && <Badge tone="warning">Switched off</Badge>}
            <span className="text-sm text-muted">Used by {uses}</span>
          </div>
        </div>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" icon="pencil" aria-label={`Edit ${tool.name}`} onClick={edit} />
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            busy={remove.isPending}
            aria-label={`Delete ${tool.name}`}
            confirm={tool.uses === 0 ? 'Delete this tool?' : `Delete this tool? ${uses} will stop working.`}
            onClick={() => remove.mutate({ courseId, toolId: tool.id })}
          />
        </div>
      </div>
      {tool.version === '1.3' && (
        <details>
          <summary className="cursor-pointer text-accent-content">Details to give to the tool</summary>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {Object.entries({ ...platform, 'Client ID': tool.client_id }).map(([label, value]) => (
              <div key={label} className="sm:contents">
                <dt className="text-muted">{label}</dt>
                <dd className="select-all wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </Card>
  )
}

import { type UseQueryResult, useMutation, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { type Answer, activeHeader, trpc } from '../../app/api.ts'
import { told } from '../../app/failure.ts'
import { useFrame } from '../../app/frame.tsx'
import { Button, Load, Menu, MenuItem, Select } from '../../ui/index.ts'
import { CourseHeader } from '../people/parts.tsx'

type Groups = Answer['reports']['frame']['groups']

/** The title of a report with the way back, the way to the other reports and the menu of the course. */
export function ReportPage<Data>({ title, query, children }: { title: string; query: UseQueryResult<Data, any>; children: (data: Data, groups: Groups) => ReactNode }) {
  const courseId = useNumber('course')
  const frame = useQuery(trpc.reports.frame.queryOptions({ courseId }))
  useFrame({ courseId: frame.data && courseId })
  const { pathname } = useLocation()
  return (
    <Load query={query} whole>
      {(data) => (
        <Load query={frame} whole>
          {({ code, reports, groups }) => (
            <>
              <CourseHeader
                course={{ id: courseId, code }}
                title={title}
                within={[{ label: 'Reports', to: `/courses/${courseId}/reports` }]}
                actions={
                  <Menu trigger={<Button iconEnd="chevron-down">Go to another report</Button>}>
                    {reports.map(({ label, url }) => (
                      <MenuItem key={url} to={url} current={url === pathname}>
                        {label}
                      </MenuItem>
                    ))}
                  </Menu>
                }
              />
              <div className="flex flex-col gap-4">{children(data, groups)}</div>
            </>
          )}
        </Load>
      )}
    </Load>
  )
}

/** Nothing when the course has no groups to choose from. */
export const GroupSelect = ({ groups, value, onChange }: { groups: Groups; value: number; onChange: (change: { group: number }) => void }) =>
  groups.length > 0 && (
    <Select label="Group" options={[{ value: 0, label: 'All participants' }, ...groups]} value={value} onChange={(group: number) => onChange({ group })} className="min-w-0" />
  )

export const Note = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted">{children}</p>
export const OldViews = () => <Note>Views older than about six months are removed.</Note>

/** The file comes as an answer, so when it cannot be made, the page stays and says why. */
export const useDownload = (courseId: number, report: 'logs' | 'activity-completion') =>
  useMutation({
    ...told,
    mutationFn: async ({ format, filters }: { format: string; filters: Record<string, string | number> }) => {
      const chosen = Object.entries(filters).map(([key, value]) => [key, String(value)])
      const answer = await fetch(`/api/courses/${courseId}/reports/${report}/${format}?${new URLSearchParams(chosen)}`, { headers: activeHeader() })
      if (!answer.ok) throw Object.assign(new Error((await answer.json().catch(() => null))?.message ?? 'The file could not be made. Try again.'), { status: answer.status })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await answer.blob())
      link.download = decodeURIComponent(answer.headers.get('content-disposition')?.split("UTF-8''")[1] ?? `${report}.${format}`)
      link.click()
      // The browser needs the address for a moment to start the download.
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
    },
  })

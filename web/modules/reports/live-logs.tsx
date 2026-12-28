import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { Button, EmptyState, TextLink } from '../../ui/index.ts'
import { LogTable } from './log-table.tsx'
import { Note, ReportPage } from './parts.tsx'

export default function LiveLogs() {
  const courseId = useNumber('course')
  const [paused, setPaused] = useState(false)
  const query = useQuery(trpc.reports.liveLogs.queryOptions({ courseId }, { refetchInterval: paused ? false : 30_000 }))
  return (
    <ReportPage title="Live logs" query={query}>
      {({ rows, newest }) => (
        <>
          <Button className="self-start" onClick={() => setPaused(!paused)}>
            {paused ? 'Resume live updates' : 'Pause live updates'}
          </Button>
          {rows.length === 0 ? <EmptyState icon="clipboard-document-list" title="Nothing happened yet" /> : <LogTable label="Live logs" rows={rows} />}
          {rows.length === newest && (
            <Note>
              These are the newest {newest} events. Older ones are in <TextLink to={`/courses/${courseId}/reports/logs`}>Logs</TextLink>.
            </Note>
          )}
        </>
      )}
    </ReportPage>
  )
}

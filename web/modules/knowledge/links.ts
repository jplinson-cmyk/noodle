import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { linkWords } from '../../../shared/knowledge-text.ts'
import { trpc } from '../../app/api.ts'

/**
 * Links the words of the glossaries of a course in a text: <Markdown text={body} change={useGlossaryLinks(courseId)} />.
 * except: the entry whose own text it is.
 */
export function useGlossaryLinks(courseId: number, except?: number): ((html: string) => string) | undefined {
  const { data: words } = useQuery(trpc.knowledge.glossary.words.queryOptions({ courseId }, { staleTime: 60_000 }))
  return useMemo(() => (words?.length ? (html) => linkWords(html, words, except) : undefined), [words, except])
}

import { type AnswerOf, apiOf } from '../../../../web/app/plugins.ts'
import type { Api } from '../server/router.ts'

export const { trpc } = apiOf<Api>('checklist')
export type Answer = AnswerOf<Api>

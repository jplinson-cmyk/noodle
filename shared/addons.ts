import { z } from 'zod'

export const downloads = 'https://github.com/jplinson-cmyk/noodle/releases'

export type Addon = {
  id: string
  kind: 'plugin' | 'theme'
  name: string
  description: string
  author: string
  version: string
  on: boolean
  /** What is wrong with it, in a sentence. */
  problem: string | null
}

export const addonId = z.string().regex(/^[a-z]{3,20}$/)
/** An update is an install of a newer file. */
export const changes = ['on', 'off', 'remove'] as const

const password = z.string().min(1, 'Fill in your password.').max(1000)

export const installForm = z.object({
  /** The note of an upload. */
  file: z
    .string()
    .max(4000)
    .nullable()
    .refine((file) => file !== null, 'Choose the zip file first.'),
  password,
})

/** data: delete it too, and then the id has to be typed. */
export const changeForm = z.object({ data: z.boolean(), confirm: z.string().trim().max(100), password })

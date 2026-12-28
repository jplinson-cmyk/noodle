import { z } from 'zod'

export const longestMessage = 4096
/** A conversation opens with this many messages, and "Show older messages" adds as many. */
export const messagesAtOnce = 50

export const messageForm = z.object({
  body: z.string().trim().min(1, 'Write a message.').max(longestMessage, `Write at most ${longestMessage} characters.`),
})

/** Who may write to somebody, besides their teachers and site staff. */
export const privacyChoices = { contacts: 'My contacts only', courses: 'My contacts and anyone in my courses' } as const

export const messagePreferences = z.object({
  privacy: z.enum(['contacts', 'courses'], 'Choose who can write to you.'),
  /** Enter sends, Shift and Enter start a new line. */
  enter: z.boolean(),
})

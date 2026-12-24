/** Joins class names and leaves out what is false. Two classes for the same thing do not replace each other: the style sheet decides. */
export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(' ')

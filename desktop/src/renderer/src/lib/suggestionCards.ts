/**
 * Welcome-screen suggestion cards (the empty conversation's nine cards).
 *
 * Copy lives in i18n.ts: `example_<key>_text` is the generic line and
 * `example_<key>_text_filled` is the same line with {subject} / {class} /
 * {textbook} / {name}. The filled line is used only when the teacher's profile
 * supplies every token it names; otherwise the generic line is shown, never a
 * half-filled one.
 */

/** A teacher profile as far as the cards care; `null` = not loaded / empty. */
export interface SuggestionProfile {
  name?: string
  subjects?: string[]
  classes?: string[]
  textbook?: string
}

export interface SuggestionVars {
  subject: string
  class: string
  textbook: string
  name: string
}

export const SUGGESTION_KEYS = [
  'example_lesson',
  'example_deck',
  'example_homework',
  'example_dictation',
  'example_talk',
  'example_textbook',
  'example_today',
  'example_scores',
  'example_class',
] as const

const firstText = (list: unknown): string => {
  if (!Array.isArray(list)) return ''
  const found = list.find((item) => typeof item === 'string' && item.trim())
  return typeof found === 'string' ? found.trim() : ''
}

export function suggestionVars(profile: SuggestionProfile | null | undefined): SuggestionVars {
  const p = profile || {}
  return {
    subject: firstText(p.subjects),
    class: firstText(p.classes),
    textbook: typeof p.textbook === 'string' ? p.textbook.trim() : '',
    name: typeof p.name === 'string' ? p.name.trim() : '',
  }
}

/**
 * Resolve one card's copy. `get` is the i18n lookup, so this module stays free
 * of the i18n module's browser state and can be tested on its own.
 */
export function suggestionCopy(
  key: string,
  get: (key: string) => string,
  vars: SuggestionVars
): { title: string; text: string } {
  const title = get(`${key}_title`)
  const generic = get(`${key}_text`)
  const filledKey = `${key}_text_filled`
  const filled = get(filledKey)
  if (!filled || filled === filledKey) return { title, text: generic }

  let missing = false
  const text = filled.replace(/\{(\w+)\}/g, (match, token: string) => {
    const value = vars[token as keyof SuggestionVars]
    if (!value) {
      missing = true
      return match
    }
    return value
  })
  return { title, text: missing ? generic : text }
}

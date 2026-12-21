export const SIDEBAR_WIDTH = { default: 360, min: 260, max: 640 } as const

const COVER_HEIGHT = 57
const ROW_PADDING_Y = 10
const SNIPPET_GAP = 4
const SNIPPET_LINE_HEIGHT = 16

export const POST_ROW_HEIGHT = COVER_HEIGHT + 2 * ROW_PADDING_Y
export const MATCH_ROW_HEIGHT = POST_ROW_HEIGHT + SNIPPET_GAP + 2 * SNIPPET_LINE_HEIGHT

/** Narrow panels give up thumbnail space. Extra width belongs to the text. */
export function rowMetrics(width: number) {
  const { min, default: standard } = SIDEBAR_WIDTH
  const fraction = (Math.min(standard, Math.max(min, width)) - min) / (standard - min)
  return {
    coverWidth: 64 + 32 * fraction,
    gap: 10 + 2 * fraction,
    padX: 12 + 4 * fraction,
  }
}

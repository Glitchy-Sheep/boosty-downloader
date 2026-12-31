/** Preserve literal text and repeated choices without parsing JSON in URLs. */
export function parseViewerSearch(search: string): Record<string, unknown> {
  const values = Object.create(null) as Record<string, unknown>
  for (const [key, value] of new URLSearchParams(search)) {
    const previous = values[key]
    if (previous === undefined) values[key] = value
    else if (Array.isArray(previous)) previous.push(value)
    else values[key] = [previous, value]
  }
  return values
}

export function appendChoices(
  params: URLSearchParams,
  key: string,
  values: string | string[] | undefined,
) {
  for (const value of choices(values)) {
    if (typeof value === 'string' && value) params.append(key, value)
  }
}

export function choices<T extends string>(value: T | T[] | undefined): T[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function compactChoices<T extends string>(values: T[]): T | T[] | undefined {
  return values.length > 1 ? values : values[0]
}

export function toggleChoice<T extends string>(
  selection: T | T[] | undefined,
  value: T | undefined,
) {
  if (value === undefined) return undefined
  const current = choices(selection)
  return compactChoices(
    current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value],
  )
}

export function parseChoices<T extends string>(
  value: unknown,
  parse: (item: unknown) => T | undefined,
): T | T[] | undefined {
  if (!Array.isArray(value)) return parse(value)
  if (value.length < 2) return undefined
  const parsed = new Set<T>()
  for (const item of value) {
    const choice = parse(item)
    if (choice !== undefined) parsed.add(choice)
  }
  return compactChoices([...parsed])
}

export function stringifyViewerSearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (typeof value === 'string' || typeof value === 'boolean') params.set(key, String(value))
    else if (typeof value === 'number' && Number.isFinite(value)) params.set(key, String(value))
    else if (Array.isArray(value) && (key === 'kind' || key === 'view' || key === 'tag'))
      appendChoices(params, key, value)
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

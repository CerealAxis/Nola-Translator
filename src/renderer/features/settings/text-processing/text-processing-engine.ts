export function parseInlineRegex(pattern: string): { body: string; flags: string } | null {
  if (!pattern.startsWith('/') || pattern.length < 2) return null
  const lastSlash = pattern.lastIndexOf('/')
  if (lastSlash <= 0) return null
  const body = pattern.slice(1, lastSlash)
  const rawFlags = pattern.slice(lastSlash + 1)
  if (!/^[gimsuvy]*$/.test(rawFlags)) return null
  const flags = rawFlags.includes('g') ? rawFlags : 'g' + rawFlags
  return { body, flags }
}

import mirrors from './download-mirrors.json'

/**
 * GitHub download prefixes verified against the pinned llama.cpp Windows x64 release asset.
 * Availability can still vary by time and network, so automatic selection probes the asset too.
 */

/** Sentinel meaning region-aware automatic routing: probe nodes in mainland China, otherwise connect directly. */
export const GITHUB_PROXY_AUTO = 'auto'
export const GITHUB_PROXY_OFF = 'off'

/** Default selected prefix. This node returned the pinned runtime archive in a HEAD and Range check. */
export const GITHUB_PROXY_DEFAULT = mirrors.github[0]

/** Used when auto cannot reach a node; this prefix returned the runtime asset during validation. */
export const GITHUB_PROXY_FALLBACK = GITHUB_PROXY_DEFAULT

export const GITHUB_PROXY_NODES: readonly string[] = mirrors.github

const NODE_SET = new Set(GITHUB_PROXY_NODES)

/**
 * Trailing slashes are optional in a prefix, and settings migrated from the old free-text field may
 * carry either form, so both spellings resolve to the same catalog entry.
 */
export function findGithubProxyNode(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed === GITHUB_PROXY_OFF || trimmed === GITHUB_PROXY_AUTO) return trimmed
  if (NODE_SET.has(trimmed)) return trimmed
  const withSlash = trimmed.endsWith('/') ? trimmed : `${trimmed}/`
  return NODE_SET.has(withSlash) ? withSlash : null
}

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { AppUpdateCheckResult, ReleaseAnnouncement } from '../shared/app-updates'

const RELEASES_ENDPOINT = 'https://api.github.com/repos/CerealAxis/Nola-Translator/releases'
const RELEASE_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'Nola-Translator',
  'X-GitHub-Api-Version': '2022-11-28',
}
const RELEASE_PAGE_PREFIX = 'https://github.com/CerealAxis/Nola-Translator/releases/tag/'
const COMMUNITY_CHANGELOG = 'https://community.nolax.org/changelog/'
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const RELEASE_CACHE_FORMAT = 2
const RECENT_RELEASE_LIMIT = 3
const RECENT_RELEASE_TTL_MS = 5 * 60 * 1000

interface ReleaseMetadata {
  tag: string
  name: string
  notes: string
  url: string
}

interface ReleaseCache {
  format: number
  checkedAt: number
  release: ReleaseMetadata
}

function withoutVersionPrefix(value: string): string {
  return value.trim().replace(/^v(?=\d)/i, '')
}

function parseVersion(value: string): { parts: number[]; prerelease: string | null } | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(withoutVersionPrefix(value))
  if (!match) return null
  return { parts: [Number(match[1]), Number(match[2]), Number(match[3])], prerelease: match[4] ?? null }
}

/**
 * Orders two prerelease suffixes the way semver does: identifiers are compared one by one, a
 * numeric identifier counts as a number and ranks below an alphanumeric one, and a version
 * without a suffix outranks every suffix of the same core version.
 */
function comparePrerelease(left: string | null, right: string | null): number {
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1
  const leftParts = left.split('.')
  const rightParts = right.split('.')
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const leftPart = leftParts[index]
    const rightPart = rightParts[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    const leftIsNumber = /^\d+$/.test(leftPart)
    const rightIsNumber = /^\d+$/.test(rightPart)
    if (leftIsNumber && rightIsNumber) {
      // The digit strings are compared instead of the parsed values, so an identifier longer than
      // a float holds keeps its order.
      const leftDigits = leftPart.replace(/^0+(?=\d)/, '')
      const rightDigits = rightPart.replace(/^0+(?=\d)/, '')
      if (leftDigits !== rightDigits) {
        if (leftDigits.length !== rightDigits.length) return leftDigits.length > rightDigits.length ? 1 : -1
        return leftDigits > rightDigits ? 1 : -1
      }
      continue
    }
    // A numeric identifier ranks below an alphanumeric one: `alpha.1` comes before `alpha.beta`.
    if (leftIsNumber !== rightIsNumber) return leftIsNumber ? -1 : 1
    if (leftPart !== rightPart) return leftPart > rightPart ? 1 : -1
  }
  return 0
}

function compareVersions(candidate: string, current: string): number {
  const next = parseVersion(candidate)
  const installed = parseVersion(current)
  if (!next || !installed) return 0
  for (let index = 0; index < next.parts.length; index += 1) {
    if (next.parts[index] !== installed.parts[index]) return next.parts[index]! - installed.parts[index]!
  }
  return comparePrerelease(next.prerelease, installed.prerelease)
}

function releaseMetadata(value: unknown, notesLimit = 20_000): ReleaseMetadata | null {
  if (!value || typeof value !== 'object') return null
  const release = value as Record<string, unknown>
  if (typeof release.tag_name !== 'string' || !parseVersion(release.tag_name)) return null
  const releaseUrl = typeof release.html_url === 'string' ? release.html_url : ''
  if (!releaseUrl.startsWith(RELEASE_PAGE_PREFIX)) return null
  return {
    tag: release.tag_name,
    name: typeof release.name === 'string' && release.name.trim() ? release.name.trim() : release.tag_name,
    notes: typeof release.body === 'string' ? release.body.slice(0, notesLimit) : '',
    url: releaseUrl,
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(x[\da-f]+|\d+);/gi, (entity, value: string) => {
      const codePoint = Number(value.replace(/^x/i, '0x'))
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity
    })
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
}

function releaseNotesFromHtml(html: string): string {
  return decodeEntities(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<\/(?:p|h[1-6]|li|div|ul|ol|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/[\t ]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 20_000)
}

function releaseFromFeed(xml: string): ReleaseMetadata | null {
  const entry = /<entry\b[^>]*>([\s\S]*?)<\/entry>/.exec(xml)?.[1]
  if (!entry) return null
  const tag = /<id\b[^>]*>([\s\S]*?)<\/id>/.exec(entry)?.[1]?.split('/').at(-1)
  if (!tag || !parseVersion(tag)) return null
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/.exec(entry)?.[1]
  const content = /<content\b[^>]*>([\s\S]*?)<\/content>/.exec(entry)?.[1]
  return {
    tag,
    name: title ? decodeEntities(title).trim() : tag,
    notes: content ? releaseNotesFromHtml(content) : '',
    url: `${RELEASE_PAGE_PREFIX}${encodeURIComponent(tag)}`,
  }
}

function cachedMetadata(value: unknown): ReleaseCache | null {
  if (!value || typeof value !== 'object') return null
  const cache = value as Record<string, unknown>
  if (cache.format !== RELEASE_CACHE_FORMAT || typeof cache.checkedAt !== 'number' || !Number.isFinite(cache.checkedAt)) return null
  const release = cache.release as Record<string, unknown> | undefined
  if (!release || typeof release !== 'object'
    || typeof release.tag !== 'string' || typeof release.name !== 'string'
    || typeof release.notes !== 'string' || typeof release.url !== 'string') return null
  const metadata = releaseMetadata({ tag_name: release.tag, name: release.name, body: release.notes, html_url: release.url })
  return metadata ? { format: RELEASE_CACHE_FORMAT, checkedAt: cache.checkedAt, release: metadata } : null
}

async function readCache(path: string, now: number): Promise<ReleaseMetadata | null> {
  try {
    const parsed = cachedMetadata(JSON.parse(await readFile(path, 'utf8')) as unknown)
    return parsed && now - parsed.checkedAt >= 0 && now - parsed.checkedAt < CACHE_TTL_MS ? parsed.release : null
  } catch {
    return null
  }
}

async function writeCache(path: string, cache: ReleaseCache): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true })
    const temporary = `${path}.tmp`
    await writeFile(temporary, JSON.stringify(cache), 'utf8')
    await rename(temporary, path)
  } catch {
    // A read-only data root should not prevent the application from checking GitHub.
  }
}

/** Checks the stable GitHub release, cached for one day to avoid repeated anonymous API calls. */
const activeReleaseChecks = new Map<string, number>()
const cachePathKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path

export function releaseCacheInUse(path: string): boolean {
  return activeReleaseChecks.has(cachePathKey(path))
}

export async function checkLatestRelease(
  currentVersion: string,
  cachePath: string,
  force = false,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<AppUpdateCheckResult> {
  const key = cachePathKey(cachePath)
  activeReleaseChecks.set(key, (activeReleaseChecks.get(key) ?? 0) + 1)
  try { return await readLatestRelease(currentVersion, cachePath, force, fetcher, now) }
  finally {
    const remaining = (activeReleaseChecks.get(key) ?? 1) - 1
    if (remaining) activeReleaseChecks.set(key, remaining)
    else activeReleaseChecks.delete(key)
  }
}

async function readLatestRelease(
  currentVersion: string,
  cachePath: string,
  force: boolean,
  fetcher: typeof fetch,
  now: number,
): Promise<AppUpdateCheckResult> {
  let release = force ? null : await readCache(cachePath, now)
  if (!release) {
    try {
      const response = await fetcher(RELEASES_ENDPOINT + '/latest', {
        headers: RELEASE_HEADERS,
        signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok) return unavailable(currentVersion)
      release = releaseFromResponse(await response.text())
      if (!release) return unavailable(currentVersion)
      await writeCache(cachePath, { format: RELEASE_CACHE_FORMAT, checkedAt: now, release })
    } catch {
      return unavailable(currentVersion)
    }
  }
  const updateAvailable = compareVersions(release.tag, currentVersion) > 0
  const community = (await communityAnnouncements(fetcher)).find(entry => compareVersions(entry.tag, release.tag) === 0)
  return {
    currentVersion: withoutVersionPrefix(currentVersion),
    latestVersion: withoutVersionPrefix(release.tag),
    updateAvailable,
    releaseName: parseVersion(release.name) ? withoutVersionPrefix(release.name) : release.name,
    releaseNotes: (community && await communityNotes(community, fetcher)) || release.notes,
    releaseUrl: release.url,
  }
}

interface CommunityAnnouncement extends Omit<ReleaseAnnouncement, 'notes'> {
  communityUrl: string
}

function rssField(item: string, tag: 'title' | 'pubDate' | 'link'): string {
  const value = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(item)?.[1] ?? ''
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(value.trim())
  return cdata ? cdata[1]! : decodeEntities(value).trim()
}

async function communityAnnouncements(fetcher: typeof fetch): Promise<CommunityAnnouncement[]> {
  try {
    const response = await fetcher(COMMUNITY_CHANGELOG + 'feed', { signal: AbortSignal.timeout(4_000) })
    if (!response.ok) return []
    const xml = await response.text()
    const entries = []
    for (const [, item = ''] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const tag = rssField(item, 'title').replace(/^Nola Translator /i, '')
      const communityUrl = rssField(item, 'link')
      if (!parseVersion(tag) || !communityUrl.startsWith(COMMUNITY_CHANGELOG)
        || !/^changelog_[a-z0-9]+$/.test(communityUrl.slice(COMMUNITY_CHANGELOG.length))) continue
      const date = new Date(rssField(item, 'pubDate'))
      if (!Number.isFinite(date.getTime())) continue
      const version = `v${withoutVersionPrefix(tag)}`
      entries.push({
        tag: version,
        publishedAt: date.toISOString(),
        url: RELEASE_PAGE_PREFIX + encodeURIComponent(version),
        communityUrl,
      })
    }
    return entries.sort((left, right) => compareVersions(right.tag, left.tag))
  } catch {
    return []
  }
}

function communityBody(html: string): string | undefined {
  const body = /<article\b[\s\S]*?<div\s+class="prose prose-neutral[^"]*">/.exec(html)
  if (!body) return undefined
  const content = html.slice(body.index + body[0].length)
  let depth = 1
  for (const tag of content.matchAll(/<\/?div\b[^>]*>/gi)) {
    depth += tag[0].startsWith('</') ? -1 : 1
    if (depth === 0) return content.slice(0, tag.index).trim().slice(0, 20_000)
  }
  return undefined
}

async function communityNotes(entry: CommunityAnnouncement, fetcher: typeof fetch): Promise<string | undefined> {
  try {
    const response = await fetcher(entry.communityUrl, { signal: AbortSignal.timeout(4_000) })
    if (response.ok) return communityBody(await response.text())
  } catch {
    // Callers can use GitHub's Markdown when the community page cannot be loaded.
  }
  return undefined
}

function releaseAnnouncement(value: unknown): ReleaseAnnouncement | null {
  if (!value || typeof value !== 'object') return null
  const release = value as Record<string, unknown>
  if (release.draft === true || typeof release.published_at !== 'string'
    || !Number.isFinite(Date.parse(release.published_at))) return null

  const metadata = releaseMetadata(value, Infinity)
  if (!metadata || !isTrustedReleaseUrl(metadata.url)) return null
  return { tag: metadata.tag, publishedAt: release.published_at, notes: metadata.notes, url: metadata.url }
}

export async function fetchRecentReleases(fetcher: typeof fetch = fetch): Promise<ReleaseAnnouncement[]> {
  const community = await communityAnnouncements(fetcher)
  if (community.length) {
    const recent = await Promise.all(community.slice(0, RECENT_RELEASE_LIMIT).map(async entry => {
      const { tag, publishedAt, url } = entry
      return { tag, publishedAt, url, notes: await communityNotes(entry, fetcher) ?? '' }
    }))
    if (recent.every(entry => entry.notes)) return recent

    // RSS only carries a flattened excerpt. Recover the same release's Markdown instead.
    const github = await githubReleaseAnnouncements(fetcher).catch(() => [])
    return recent.map(entry => ({
      ...entry,
      notes: entry.notes || github.find(release => compareVersions(release.tag, entry.tag) === 0)?.notes || '',
    }))
  }
  return (await githubReleaseAnnouncements(fetcher)).slice(0, RECENT_RELEASE_LIMIT)
}

async function githubReleaseAnnouncements(fetcher: typeof fetch): Promise<ReleaseAnnouncement[]> {
  const response = await fetcher(RELEASES_ENDPOINT + '?per_page=100', {
    headers: RELEASE_HEADERS,
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error('GitHub releases request failed: ' + response.status)
  const body: unknown = await response.json()
  if (!Array.isArray(body)) throw new Error('GitHub releases response was not a list')
  return body.map(releaseAnnouncement)
    .filter((release): release is ReleaseAnnouncement => release !== null)
    .sort((left, right) => compareVersions(right.tag, left.tag) || Date.parse(right.publishedAt) - Date.parse(left.publishedAt))
}

let recentReleasesRequest: Promise<ReleaseAnnouncement[]> | undefined
let recentReleasesCache: { checkedAt: number; releases: ReleaseAnnouncement[] } | undefined

/** 切换桌面页面时复用近期公告。 */
export function listRecentReleases(): Promise<ReleaseAnnouncement[]> {
  if (recentReleasesCache && Date.now() - recentReleasesCache.checkedAt < RECENT_RELEASE_TTL_MS) {
    return Promise.resolve(recentReleasesCache.releases)
  }
  if (recentReleasesRequest) return recentReleasesRequest
  recentReleasesRequest = fetchRecentReleases().then(releases => {
    recentReleasesCache = { checkedAt: Date.now(), releases }
    return releases
  }).finally(() => { recentReleasesRequest = undefined })
  return recentReleasesRequest
}

function unavailable(currentVersion: string): AppUpdateCheckResult {
  return { currentVersion: withoutVersionPrefix(currentVersion), latestVersion: null, updateAvailable: false, releaseName: null, releaseNotes: '', releaseUrl: null }
}

function releaseFromResponse(body: string): ReleaseMetadata | null {
  try {
    const release = releaseMetadata(JSON.parse(body) as unknown)
    if (release) return release
  } catch {
    // Older cached fixtures and the public Atom feed remain readable as plain XML.
  }
  return releaseFromFeed(body)
}

/** Accepts only release pages from the product's own GitHub repository. */
export function isTrustedReleaseUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'github.com'
      && url.pathname.startsWith('/CerealAxis/Nola-Translator/releases/tag/')
      && !url.username && !url.password
  } catch {
    return false
  }
}

/** Result of checking the installed version against the latest GitHub release. */
export interface AppUpdateCheckResult {
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  releaseName: string | null
  releaseNotes: string
  releaseUrl: string | null
}

/** A published entry from the community changelog feed. */
export interface ReleaseAnnouncement {
  title: string
  publishedAt: string
  contentHtml?: string | null
  url: string
}

export interface RecentReleaseFeed {
  releases: ReleaseAnnouncement[]
  expiresAt: number
}

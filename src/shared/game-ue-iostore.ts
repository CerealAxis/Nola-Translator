// Only the extracted fields cross the bridge. The host validates every edit against the copy.
interface IoStoreText {
  digest: string
  entries: { source: string; fixedBytes: number; locations: [number, number][] }[]
}

export function gameIoStore(path: string, bytes: Uint8Array) {
  if (!/\.utoc$/i.test(path) || bytes[0] !== 123) return
  const { digest, entries }: IoStoreText = JSON.parse(new TextDecoder().decode(bytes))
  if (!Array.isArray(entries) || !/^[0-9a-f]{64}$/.test(digest)) return
  return {
    engine: 'Unreal Engine (IoStore)',
    entries,
    render(targets: string[]) {
      const changes: Record<number, Record<number, string>> = {}
      for (const [index, { source, locations }] of entries.entries()) {
        const target = targets[index]
        if (!target?.trim() || target === source) continue
        for (const [chunk, field] of locations) (changes[chunk] ??= {})[field] = target
      }
      return new TextEncoder().encode(JSON.stringify({ digest, changes }))
    },
  }
}

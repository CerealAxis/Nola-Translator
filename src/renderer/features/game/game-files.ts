import { gameIoStore } from '../../../shared/game-ue-iostore'
import { gameUexp } from '../../../shared/game-uexp'
import { gameUnityAssets } from '../../../shared/game-unity-assets'
import { gameUePak } from '../../../shared/game-ue-pak'
import { gameLocres } from '../../../shared/game-locres'
import { validGameText } from '../../../shared/game-dictionary'
import { gamePck } from '../../../shared/game-pck'
import { gameYukarPack } from '../../../shared/game-yukar-pack'
import { compiledRenPy, gameVnPack, readGameScript } from '../../../shared/game-vn-pack'
import { gameLcf } from '../../../shared/game-lcf'
import { gameRpg } from '../../../shared/game-rpg'
import { gameRgss } from '../../../shared/game-rgss'
import { gameWolf, wolfCodePage } from '../../../shared/game-wolf'
import { gameBakin } from '../../../shared/game-bakin'
import { gameAgm } from '../../../shared/game-agm'
import { gameScript } from '../../../shared/game-scripts'
import { gameSrpg, gameDts } from '../../../shared/game-srpg'
import { gameLocalization } from '../../../shared/game-localization'
import type { OfflineGame } from '../../../shared/game-translation'

interface Output {
  path: string
  content: string | Uint8Array
}

interface Resource {
  engine: string
  systemFont?: boolean
  wolfGroup?: string
  entries: { source: string; target?: string; fixedBytes?: number; utf8Limit?: number }[]
  files(targets: string[], language: string, family: string, font?: Uint8Array, signal?: AbortSignal): Output[] | Promise<Output[]>
}

interface GameRow {
  path: string
  source: string
  target: string
  fixedBytes?: number
  utf8Limit?: number
}

export function exceedsGameField({ target, fixedBytes, utf8Limit }: GameRow) {
  if (utf8Limit !== undefined) return new TextEncoder().encode(target).length > utf8Limit
  return fixedBytes !== undefined && (target.length + 1) * (/[^\x00-\x7f]/.test(target) ? 2 : 1) > fixedBytes
}

export interface GameProject {
  name: string
  model?: string
  runtime?: OfflineGame['runtime']
  capture?: boolean
  engine: string
  source: string
  target: string
  rows: GameRow[]
  resources: Resource[]
  game?: Pick<OfflineGame, 'outputParent' | 'id' | 'customFont' | 'fontSize'>
  encoding?: string
  font?: { family: string; size: number }
  unreadable?: string
  skipped: number
}

const archive = /\.(?:pck|xp3|rpa|asar|nw|sgbpack|rbpack|pak)$/i
const unityAsset = /(?:\.assets|(?:^|\/)level\d+)$/i
const streamingText = /(?:^|\/)StreamingAssets\/.*\.(?:json|txt)$/i
const candidate = /\.(?:rpyc?|ks|json(?:\.js)?|po|csv|tsv|tscn|scn|translation|rxdata|rvdata2?|mps|rbr|sgr|locres|uexp|utoc|wolf|dts)$|(?:^|\/)(?:js\/plugins\.js|commonevent\.dat|basicdata\/game\.dat|script\/constants\/constants-stringtable\.js|scenes\/[^/]+\.txt|map\d+\.lmu|rpg_rt\.ldb)$/i
const safePath = (path: string) => path.split('/').every(part =>
  !!part && !/[. ]$|[\\:\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))

// Game.dat controls the code page for the entire WOLF data directory.
function wolfGroup(path: string) {
  const lower = path.toLowerCase()
  const root = /^(.*\/)?(?:basicdata|mapdata)\/.*\.(?:mps|dat)$/.exec(lower)
  return (root ? root[1] : lower.slice(0, lower.lastIndexOf('/') + 1)) || '.'
}

async function resource(path: string, bytes: Uint8Array, source: string, target: string, pixelFont: boolean, encoding: string | undefined, compiled: (data: Uint8Array) => Promise<void>): Promise<Resource | undefined> {
  if (/\.rpyc$/i.test(path)) {
    await compiled(bytes)
    return
  }
  if (unityAsset.test(path) || streamingText.test(path) || /(?:^|\/)RPGMaker\/Storage\/.+\.json$/i.test(path)) {
    const unity = gameUnityAssets(path, bytes, target)
    if (unity) return { ...unity, files: (targets, language) => [{ path, content: unity.render(targets, language) }] }
    if (unityAsset.test(path)) return
  }
  if (/\.(lmu|ldb)$/i.test(path)) return gameLcf(path, bytes, source, target, encoding)
  if (archive.test(path) || /\.(?:scn|translation)$/i.test(path)) {
    const binary = /\.pak$/i.test(path) ? await gameUePak(path, bytes)
      : gamePck(path, bytes, target) ?? await gameVnPack(path, bytes, encoding, compiled) ?? await gameYukarPack(path, bytes)
    if (binary) return { ...binary, files: async (targets, language, family, font) => [
      { path, content: await binary.render(targets, font, language, !!family) },
    ] }
    return
  }
  if (/\.(?:wolf|mps|dat)$/i.test(path)) {
    const wolf = gameWolf(path, bytes, source, target, encoding)
    if (wolf) return {
      engine: wolf.engine, entries: wolf.entries,
      wolfGroup: wolf.wolfSettings ? wolfGroup(path) : undefined,
      files: (targets, language) => [{ path, content: wolf.render(targets, language) }],
    }
    return
  }
  if (/\.(rxdata|rvdata2?|rbr|sgr|locres|uexp|utoc|dts)$/i.test(path)) {
    const binary = gameIoStore(path, bytes) ?? gameDts(path, bytes) ?? gameUexp(path, bytes) ?? gameLocres(path, bytes) ?? gameRgss(path, bytes) ?? gameBakin(path, bytes)
    if (binary) return { ...binary, files: targets => [{ path, content: binary.render(targets) }] }
    return
  }
  if (/\.ks$/i.test(path)) {
    const script = readGameScript(path, bytes, encoding)
    if (script) return { ...script, files: targets => [{ path, content: script.render(targets) }] }
    return
  }
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = text.slice(bom.length)
  const rpg = gameRpg(path, body, pixelFont)
  if (rpg) return { ...rpg, files: (targets, language, family) => [
    { path, content: bom + rpg.render(targets, language, family) },
  ] }
  const result = gameScript(path, body) ?? gameSrpg(path, body) ?? gameAgm(path, body)
      ?? gameLocalization(path, body, target)
  // Unreal cooks PO source catalogs into LocRes. Editing the PO cannot affect a shipped game.
  if (result?.engine === 'Unreal Engine' && /\.po$/i.test(path)) return
  if (!result) return
  return { ...result, files: (targets, language) => [{
    path: result.engine === 'EasyRPG' && !path.includes('/') ? 'Language/' + language + '/' + path : path,
    content: bom + result.render(targets, language),
  }] }
}

interface GameFile {
  name: string
  webkitRelativePath: string
  arrayBuffer(signal?: AbortSignal): Promise<ArrayBuffer>
}

// Keep the extracted text in the editor, not a full copy of every archive.
// The host verifies the original digest again on subsequent reads.
function deferredResource(file: GameFile, path: string, entries: Resource['entries'], source: string,
  target: string, encoding?: string): Resource['files'] {
  return async (targets, language, family, font, signal) => {
    const data = new Uint8Array(await file.arrayBuffer(signal))
    const current = await resource(path, data, source, target, false, encoding, async () => {})
    if (!current || current.entries.length !== entries.length ||
        current.entries.some((entry, i) => entry.source !== entries[i].source)) throw new Error('gameChanged')
    return current.files(targets, language, family, font)
  }
}

export async function readGame(
  files: GameFile[],
  source: string,
  target: string,
  signal?: AbortSignal,
  onProgress?: (percent: number) => void,
  encoding?: string,
  runtime?: OfflineGame['runtime'],
): Promise<GameProject> {
  const name = files[0]?.webkitRelativePath?.split('/')[0] || files[0]?.name || ''
  const project: GameProject = { name, engine: '', source: 'auto', target, rows: [], resources: [], skipped: 0 }
  const engines = new Set<string>()
  const paths = files.map(file => file.webkitRelativePath?.split('/').slice(1).join('/') || file.name)
  const pathsLower = new Set(paths.map(path => path.toLowerCase()))
  const protectedPaks = new Set(paths.filter(path => /\.(?:sig|utoc|ucas)$/i.test(path))
    .map(path => path.replace(/\.[^.]+$/, '.pak').toLowerCase()))
  const blocked = new Set<string>()
  const compiledTables = new Set(paths.filter(path => /\.translation$/i.test(path))
    .map(path => path.toLowerCase().replace(/\.[^./]+\.translation$/, '')))
  const dialogue = new Set<string>()
  async function collectDialogue(bytes: Uint8Array) {
    try {
      for (const text of await compiledRenPy(bytes)) dialogue.add(text)
    } catch {
      blocked.add('.rpyc')
      project.skipped++
    }
  }
  // Preserve row order when reopening translation drafts.
  const order = paths.map((_, i) => i).sort((a, b) =>
    Number(unityAsset.test(paths[a])) - Number(unityAsset.test(paths[b])) ||
    (paths[a] < paths[b] ? -1 : paths[a] > paths[b] ? 1 : 0))
  const candidates: number[] = []
  for (const index of order) {
    signal?.throwIfAborted()
    const path = paths[index]
    if (/\.(?:uexp|locres)$/i.test(path) && /(?:^|\/)Engine\//i.test(path)) continue
    // Godot loads the resource produced by the CSV importer in these exports.
    if (/\.(?:csv|tsv)$/i.test(path) && pathsLower.has(path.toLowerCase() + '.import')) {
      if (!compiledTables.has(path.toLowerCase().slice(0, -4))) {
        blocked.add('.translation')
        project.skipped++
      }
      continue
    }
    if (/\.pak$/i.test(path)) {
      if (/(?:^|\/)(?:locales\/[^/]+|resources|(?:nw|chrome)_\d+_percent)\.pak$/i.test(path)) continue
      if (protectedPaks.has(path.toLowerCase())) {
        blocked.add('.pak')
        continue
      }
    }
    if (/(?:^|\/)nola-translations\.(?:json|rpyc?)$/i.test(path)) continue
    if (/\.rpyc$/i.test(path) && pathsLower.has(path.slice(0, -1).toLowerCase())) continue
    if (/^nola-(?:rgss|unity)(?:-missing\.jsonl|\.json)$/i.test(path)) continue
    if (/\.ucas$/i.test(path) && pathsLower.has(path.toLowerCase().replace(/\.ucas$/, '.utoc'))) continue
    if (/\.utoc$/i.test(path) && pathsLower.has(path.toLowerCase().replace(/\.utoc$/, '.sig'))) {
      blocked.add('.utoc')
      continue
    }
    if (runtime === 'rgss' && /^[^/]+\.(?:rgssad|rgss2a|rgss3a)$/i.test(path)) continue
    const packed = path.match(/\.(?:ucas|rgssad|rgss2a|rgss3a)$/i)
    if (packed) {
      blocked.add(packed[0].toLowerCase())
      continue
    }
    if (!candidate.test(path) && !archive.test(path) && !unityAsset.test(path) && !streamingText.test(path)) continue
    if (/(?:^|\/)(?:node_modules|\.git|saves?|cache|renpy|lib|www\/js(?!\/plugins\.js$))\//i.test(path)) continue
    candidates.push(index)
  }
  // A loose WOLF project declares the encoding for both maps and common events in Game.dat.
  const wolfEncodings = new Map<string, string>()
  const settingsFiles = new Map<number, Uint8Array>()
  if (!encoding) {
    for (const index of candidates) {
      const path = paths[index]
      if (!/(?:^|\/)basicdata\/game\.dat$/i.test(path) || !safePath(path) || /(?:^|\/)AutoBackup\d*\//i.test(path)) continue
      signal?.throwIfAborted()
      try {
        const data = new Uint8Array(await files[index].arrayBuffer(signal))
        settingsFiles.set(index, data)
        const codePage = wolfCodePage(data)
        if (codePage) wolfEncodings.set(wolfGroup(path), codePage)
      } catch (error) {
        signal?.throwIfAborted()
        if (!(error instanceof RangeError)) throw error
      }
    }
  }
  let progress = 0
  for (const [position, index] of candidates.entries()) {
    signal?.throwIfAborted()
    const percent = Math.floor(position * 100 / candidates.length)
    if (percent !== progress) {
      progress = percent
      onProgress?.(percent)
    }
    const file = files[index]
    const path = paths[index]
    if (!safePath(path)) {
      project.skipped++
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = settingsFiles.get(index) ?? new Uint8Array(await file.arrayBuffer(signal))
      settingsFiles.delete(index)
    } catch (error) {
      signal?.throwIfAborted()
      if (!(error instanceof RangeError)) throw error
      if (/\.utoc$/i.test(path)) blocked.add('.utoc')
      project.skipped++
      continue
    }
    try {
      if (/project\.json$/i.test(path) && bytes[0] === 101 && bytes[1] === 110 && bytes[2] === 99) {
        blocked.add('project.json (enc)')
        project.skipped++
        continue
      }
      const pixelFont = /(?:^|\/)data\/project\.json$/i.test(path) &&
        paths.includes(path.slice(0, -'data/project.json'.length) + 'fonts/SourceHanSansCN-Regular.ttf')
      const previous = dialogue.size
      const charset = encoding ?? (/\.(?:mps|dat)$/i.test(path) ? wolfEncodings.get(wolfGroup(path)) : undefined)
      const result = await resource(path, bytes, source, target, pixelFont, charset, collectDialogue)
      if (!result && dialogue.size === previous && (archive.test(path) || /\.(?:assets|translation|utoc|wolf)$/i.test(path))) blocked.add(path.slice(path.lastIndexOf('.')).toLowerCase())
      if (!result || (!result.entries.length && !result.wolfGroup)) continue
      if (archive.test(path) || unityAsset.test(path) || /\.wolf$/i.test(path)) {
        project.resources.push({
          engine: result.engine, entries: result.entries, systemFont: result.systemFont,
          wolfGroup: result.wolfGroup,
          files: deferredResource(file, path, result.entries, source, target, charset),
        })
      } else project.resources.push(result)
      engines.add(result.engine)
      for (const entry of result.entries) project.rows.push({ path, source: entry.source, target: entry.target ?? '', fixedBytes: entry.fixedBytes, utf8Limit: entry.utf8Limit })
    } catch {
      signal?.throwIfAborted()
      if (/\.(?:wolf|utoc)$/i.test(path)) blocked.add(path.slice(path.lastIndexOf('.')).toLowerCase())
      project.skipped++
    }
  }
  if (dialogue.size) {
    const entries = Array.from(dialogue, source => ({ source }))
    engines.add("Ren'Py")
    project.resources.push({
      engine: "Ren'Py", entries,
      files(targets) {
        const translations = new Map<string, string>()
        entries.forEach(({ source }, i) => {
          if (targets[i]?.trim()) translations.set(source, targets[i])
        })
        return [{ path: 'game/nola-translations.json', content: JSON.stringify(Object.fromEntries(translations)) }]
      },
    })
    for (const { source } of entries) project.rows.push({ path: 'game/*.rpyc', source, target: '' })
  }
  if (runtime) {
    const catalog = 'nola-' + runtime + '.json'
    const log = 'nola-' + runtime + '-missing.jsonl'
    const entries = new Map<string, string>()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const existing = files[paths.indexOf(catalog)]
    if (existing) {
      const pairs: unknown = JSON.parse(decoder.decode(await existing.arrayBuffer(signal)))
      if (!Array.isArray(pairs)) throw new Error('invalidGameResource')
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length !== 2 || pair.some(value => typeof value !== 'string')) {
          throw new Error('invalidGameResource')
        }
        entries.set(pair[0], pair[1])
      }
    }
    const locale = files[paths.indexOf('nola-' + runtime + '.lang')]
    if (locale && decoder.decode(await locale.arrayBuffer(signal)).trim() !== target) {
      for (const key of entries.keys()) entries.set(key, '')
    }
    const pending = files[paths.indexOf(log)]
    if (pending) {
      const known = new Set(entries.values())
      for (const line of decoder.decode(await pending.arrayBuffer(signal)).split('\n')) {
        if (!line.trim()) continue
        try {
          const value = JSON.parse(line)
          if (typeof value === 'string' && value.trim() && !entries.has(value) && !known.has(value)) entries.set(value, '')
        } catch {
          project.skipped++
        }
      }
    }
    project.runtime = runtime
    project.capture = !!existing || !!pending || !project.rows.length || (runtime === 'rgss' && paths.some(path => /\.(?:rgssad|rgss2a|rgss3a)$/i.test(path)))
    engines.add(runtime === 'unity' ? 'Unity' : 'RGSS')
    for (const [source, target] of entries) project.rows.push({ path: catalog, source, target })
  }
  if (!signal?.aborted) onProgress?.(100)
  project.engine = [...engines].join(' · ')
  project.unreadable = [...blocked].join(', ')
  return project
}

export function gameDraft(project: GameProject) {
  return JSON.stringify({ version: 1, target: project.target, rows: project.rows }, null, 2)
}

export async function restoreGameDraft(project: GameProject, file: File) {
  const data = JSON.parse(await file.text())
  if (data?.version !== 1 || data.target !== project.target || !Array.isArray(data.rows) ||
    data.rows.length !== project.rows.length || project.rows.some(({ source, path }, index) => {
      const row = data.rows[index]
      return source !== row?.source || path !== row.path || typeof row.target !== 'string' ||
        !!row.target && !validGameText(source, row.target)
    })) throw new Error('mismatch')
  return project.rows.map((row, i) => ({ ...row, target: data.rows[i].target || row.target }))
}

export async function* gameOutputs(project: GameProject, font?: Uint8Array, signal?: AbortSignal) {
  let offset = 0
  const outputs = new Set<string>()
  const catalogs = new Map<string, Output>()
  const convertWolf = new Set<string>()
  if (/^zh(?:-|$)/i.test(project.target)) {
    for (const row of project.rows) {
      if (/\.(?:mps|wolf|dat)$/i.test(row.path) && row.target.trim()) convertWolf.add(wolfGroup(row.path))
    }
  }
  for (const resource of project.resources) {
    signal?.throwIfAborted()
    const rows = project.rows.slice(offset, offset + resource.entries.length)
    offset += rows.length
    if (!(resource.wolfGroup && convertWolf.has(resource.wolfGroup)) && !rows.some(row => row.target.trim())) continue
    const targets = rows.map(({ source, target }) => {
      if (target && !validGameText(source, target)) throw new Error('controls')
      return target
    })
    for (const output of await resource.files(targets, project.target, project.font?.family ?? '', font, signal)) {
      const key = output.path.toLowerCase()
      if (!safePath(output.path)) throw new Error(output.path)
      // The database and an installed EasyRPG language can contribute to the same catalog.
      if (/(?:^|\/)language\/[^/]+\/(?:map\d+|rpg_rt\.ldb(?:\.common)?)\.po$/.test(key)) {
        const prior = catalogs.get(key)
        const generated = resource.engine.includes('2000/2003')
        const base = generated ? prior : output
        const extra = generated ? output : prior
        if (typeof base?.content === 'string' && typeof extra?.content === 'string') {
          const ids = new Set(base.content.match(/^(?:msgctxt .+\r?\n)?msgid .+(?:\r?\n".*")*/gm)?.map(id => id.replaceAll('\r', '')))
          const missing = extra.content.split('\n\n').slice(1).filter(block => {
            const id = block.match(/^(?:msgctxt .+\n)?msgid .+/m)?.[0]
            return id && !ids.has(id)
          })
          if (missing.length) base.content += '\n\n' + missing.join('\n\n')
          catalogs.set(key, base)
        } else catalogs.set(key, output)
        continue
      }
      if (outputs.has(key)) throw new Error(output.path)
      outputs.add(key)
      yield output
    }
  }
  for (const [key, catalog] of catalogs) {
    outputs.add(key)
    yield catalog
  }
  if (project.runtime && project.capture) {
    const path = 'nola-' + project.runtime + '.json'
    const pairs = new Map<string, string>()
    for (const row of project.rows) {
      if (!row.target.trim() || (row.path !== path && !/\.(?:assets|rxdata|rvdata2?)$/i.test(row.path))) continue
      if (!validGameText(row.source, row.target)) throw new Error('controls')
      pairs.set(row.source, row.target)
    }
    yield { path, content: JSON.stringify([...pairs]) }
  } else if (!outputs.size) throw new Error('empty')
}


import { gameUexp } from '../../../shared/game-uexp'
import { gameUnityAssets } from '../../../shared/game-unity-assets'
import { gameUePak } from '../../../shared/game-ue-pak'
import { gameLocres } from '../../../shared/game-locres'
import { validGameText } from '../../../shared/game-dictionary'
import { gamePck } from '../../../shared/game-pck'
import { gameYukarPack } from '../../../shared/game-yukar-pack'
import { gameVnPack, readGameScript } from '../../../shared/game-vn-pack'
import { gameLcf } from '../../../shared/game-lcf'
import { gameRpg } from '../../../shared/game-rpg'
import { gameRgss } from '../../../shared/game-rgss'
import { gameWolf } from '../../../shared/game-wolf'
import { gameBakin } from '../../../shared/game-bakin'
import { gameAgm } from '../../../shared/game-agm'
import { gameScript } from '../../../shared/game-scripts'
import { gameSrpg, gameDts } from '../../../shared/game-srpg'
import { gameLocalization, isGameCatalog, selectGameCatalogs } from '../../../shared/game-localization'
import type { OfflineGame } from '../../../shared/game-translation'

interface Output {
  path: string
  content: string | Uint8Array
}

interface Resource {
  engine: string
  systemFont?: boolean
  entries: { source: string; target?: string; fixedBytes?: number; utf8Limit?: number }[]
  files(targets: string[], language: string, family: string, font?: Uint8Array): Output[] | Promise<Output[]>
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
  engine: string
  source: string
  target: string
  rows: GameRow[]
  resources: Resource[]
  game?: Pick<OfflineGame, 'id' | 'customFont' | 'fontSize'>
  encoding?: string
  font?: { family: string; size: number }
  unreadable?: string
  skipped: number
}

const inputLimit = 96 * 1024 * 1024
const archive = /\.(?:pck|xp3|rpa|asar|nw|sgbpack|rbpack|pak)$/i
const unityAsset = /(?:\.assets|(?:^|\/)level\d+)$/i
const candidate = /\.(?:rpy|ks|json(?:\.js)?|po|csv|tsv|tscn|scn|rxdata|rvdata2?|mps|rbr|sgr|locres|uexp|dts)$|(?:^|\/)(?:commonevent\.dat|basicdata\/game\.dat|script\/constants\/constants-stringtable\.js|scenes\/[^/]+\.txt|map\d+\.lmu|rpg_rt\.ldb)$/i
const safePath = (path: string) => path.split('/').every(part =>
  !!part && !/[. ]$|[\\:\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))

async function resource(path: string, bytes: Uint8Array, source: string, target: string, pixelFont: boolean, encoding?: string): Promise<Resource | undefined> {
  if (unityAsset.test(path) || /(?:^|\/)RPGMaker\/Storage\/.+\.json$/i.test(path)) {
    const unity = gameUnityAssets(path, bytes, source, target)
    if (unity) return { ...unity, files: (targets, language) => [{ path, content: unity.render(targets, language) }] }
    if (unityAsset.test(path)) return
  }
  if (/\.(lmu|ldb)$/i.test(path)) return gameLcf(path, bytes, source, target, encoding)
  if (archive.test(path) || /\.scn$/i.test(path)) {
    const binary = /\.pak$/i.test(path) ? await gameUePak(path, bytes, source, target)
      : gamePck(path, bytes, source, target) ?? await gameVnPack(path, bytes, encoding) ?? await gameYukarPack(path, bytes)
    if (binary) return { ...binary, files: async (targets, language, family, font) => [
      { path, content: await binary.render(targets, font, language, !!family) },
    ] }
    return
  }
  if (/\.(rxdata|rvdata2?|mps|dat|rbr|sgr|locres|uexp|dts)$/i.test(path)) {
    const binary = gameDts(path, bytes) ?? gameUexp(path, bytes) ?? gameLocres(path, bytes) ?? gameRgss(path, bytes) ?? gameBakin(path, bytes) ?? gameWolf(path, bytes, source, target)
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
      ?? gameLocalization(path, body, target, source)
  // Unreal cooks PO source catalogs into LocRes. Editing the PO cannot affect a shipped game.
  if (result?.engine === 'Unreal Engine' && /\.po$/i.test(path)) return
  if (!result) return
  return { ...result, files: (targets, language) => [{
    path: result.engine === 'EasyRPG' && !path.includes('/') ? 'Language/' + language + '/' + path : path,
    content: bom + result.render(targets, language),
  }] }
}

export async function readGame(
  files: Pick<File, 'name' | 'size' | 'webkitRelativePath' | 'arrayBuffer'>[],
  source: string,
  target: string,
  signal?: AbortSignal,
  onProgress?: (percent: number) => void,
  encoding?: string,
): Promise<GameProject> {
  const name = files[0]?.webkitRelativePath?.split('/')[0] || files[0]?.name || ''
  const project: GameProject = { name, engine: '', source, target, rows: [], resources: [], skipped: 0 }
  let bytesRead = 0
  const engines = new Set<string>()
  const paths = files.map(file => file.webkitRelativePath?.split('/').slice(1).join('/') || file.name)
  const pathsLower = new Set(paths.map(path => path.toLowerCase()))
  const catalogs = selectGameCatalogs(paths, source, target)
  const protectedPaks = new Set(paths.filter(path => /\.(?:sig|utoc|ucas)$/i.test(path))
    .map(path => path.replace(/\.[^.]+$/, '.pak').toLowerCase()))
  const blocked = new Set<string>()
  const hasLcf = paths.some(path => /(?:^|\/)(?:map\d+\.lmu|rpg_rt\.ldb)$/i.test(path))
  const hasScripts = paths.some(path => /\.rpy$/i.test(path) && !/(?:^|\/)(?:tl|renpy)\//i.test(path))
  // Read loose localization files before large Unity scenes consume the input budget.
  const order = paths.map((_, i) => i).sort((a, b) =>
    Number(unityAsset.test(paths[a])) - Number(unityAsset.test(paths[b])) ||
    (paths[a] < paths[b] ? -1 : paths[a] > paths[b] ? 1 : 0))
  const candidates: number[] = []
  for (const index of order) {
    signal?.throwIfAborted()
    const path = paths[index]
    if (/\.(?:uexp|locres)$/i.test(path) && /(?:^|\/)Engine\//i.test(path)) continue
    if (hasScripts && /(?:^|\/)tl\/.*\.rpy$/i.test(path)) continue
    if (hasLcf && /(?:^|\/)Language\/[^/]+\/(?:Map\d+|RPG_RT\.ldb(?:\.common)?)\.po$/i.test(path)) continue
    if (isGameCatalog(path) && !catalogs.has(path)) continue
    // Godot loads the resource produced by the CSV importer in these exports.
    if (/\.(?:csv|tsv)$/i.test(path) && pathsLower.has(path.toLowerCase() + '.import')) {
      blocked.add('.translation')
      project.skipped++
      continue
    }
    if (/\.pak$/i.test(path)) {
      if (/(?:^|\/)(?:locales\/[^/]+|resources|(?:nw|chrome)_\d+_percent)\.pak$/i.test(path)) continue
      if (protectedPaks.has(path.toLowerCase())) {
        blocked.add('.pak')
        continue
      }
    }
    const packed = path.match(/\.(?:wolf|ucas|utoc|rgssad|rgss2a|rgss3a|rpyc)$/i)
    if (packed) {
      if (!hasScripts || packed[0].toLowerCase() !== '.rpyc') blocked.add(packed[0].toLowerCase())
      continue
    }
    if (!candidate.test(path) && !archive.test(path) && !unityAsset.test(path)) continue
    if (/(?:^|\/)(?:node_modules|\.git|saves?|cache|renpy|lib|www\/js)\/|(?:^|\/)ManualTransFile\.json$/i.test(path)) continue
    candidates.push(index)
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
    const budget = /\.rbpack$/i.test(path) ? 320 * 1024 * 1024 : inputLimit
    const fileLimit = archive.test(path) || unityAsset.test(path) ? budget : 24 * 1024 * 1024
    if (!safePath(path) || file.size > fileLimit || file.size + bytesRead > budget) {
      project.skipped++
      continue
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      bytesRead += bytes.byteLength
      if (/project\.json$/i.test(path) && bytes[0] === 101 && bytes[1] === 110 && bytes[2] === 99) {
        blocked.add('project.json (enc)')
        project.skipped++
        continue
      }
      const pixelFont = /(?:^|\/)data\/project\.json$/i.test(path) &&
        paths.includes(path.slice(0, -'data/project.json'.length) + 'fonts/SourceHanSansCN-Regular.ttf')
      const result = await resource(path, bytes, source, target, pixelFont, encoding)
      if (!result && (archive.test(path) || /\.assets$/i.test(path))) blocked.add(path.slice(path.lastIndexOf('.')).toLowerCase())
      if (!result?.entries.length) continue
      if (project.rows.length + result.entries.length > 200000) {
        project.skipped++
        continue
      }
      project.resources.push(result)
      engines.add(result.engine)
      for (const entry of result.entries) project.rows.push({ path, source: entry.source, target: entry.target ?? '', fixedBytes: entry.fixedBytes, utf8Limit: entry.utf8Limit })
    } catch {
      project.skipped++
    }
  }
  if (candidates.length && !signal?.aborted) onProgress?.(100)
  project.engine = [...engines].join(' · ')
  project.unreadable = [...blocked].join(', ')
  return project
}

export function gameDraft(project: GameProject) {
  return JSON.stringify({ version: 1, target: project.target, rows: project.rows }, null, 2)
}

export async function restoreGameDraft(project: GameProject, file: File) {
  if (file.size > inputLimit) throw new Error('size')
  const data = JSON.parse(await file.text())
  if (data?.version !== 1 || data.target !== project.target || !Array.isArray(data.rows) ||
    data.rows.length !== project.rows.length || project.rows.some(({ source, path }, index) => {
      const row = data.rows[index]
      return source !== row?.source || path !== row.path || typeof row.target !== 'string' ||
        !!row.target && !validGameText(source, row.target)
    })) throw new Error('mismatch')
  return project.rows.map((row, i) => ({ ...row, target: data.rows[i].target || row.target }))
}

export async function gameOutputs(project: GameProject, font?: Uint8Array) {
  let offset = 0
  const outputs = new Map<string, Output>()
  for (const resource of project.resources) {
    const rows = project.rows.slice(offset, offset + resource.entries.length)
    offset += rows.length
    if (!rows.some(row => row.target.trim())) continue
    const targets = rows.map(({ source, target }) => {
      if (target && !validGameText(source, target)) throw new Error('controls')
      return target
    })
    for (const output of await resource.files(targets, project.target, project.font?.family ?? '', font)) {
      const key = output.path.toLowerCase()
      if (!safePath(output.path) || outputs.has(key)) throw new Error(output.path)
      outputs.set(key, output)
    }
  }
  if (!outputs.size) throw new Error('empty')
  return outputs
}


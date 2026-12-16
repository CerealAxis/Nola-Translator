import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'

export const viewer = (path: string) => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Nola Translator</title>
<link rel="stylesheet" href="${path}/viewer.css">
<script type="module" src="${path}/viewer.js"></script>
</head><body><div id="root"></div></body></html>`

export async function viewerAsset(response: ServerResponse, type: 'css' | 'js') {
  try {
    const content = await readFile(join(__dirname, 'viewer.' + type))
    const mime = type === 'css' ? 'text/css' : 'text/javascript'
    response.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' }).end(content)
  } catch {
    response.writeHead(500).end()
  }
}

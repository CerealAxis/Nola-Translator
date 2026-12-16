import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { runDesktop } from './screen-capture-backend.mjs'

const output = resolve(process.env.NOLA_COMIC_E2E_OUTPUT || 'artifacts/comic-rewrite/ui')
await mkdir(output, { recursive: true })
const document = await PDFDocument.create()
for (let index = 0; index < 2; index++) {
  const page = document.addPage([400, 600])
  page.drawText('Nola - Page ' + (index + 1), { x: 40, y: 480, size: 18 })
}
const pdf = await document.save()
await writeFile(resolve(output, '真实导入.pdf'), pdf)

// The desktop, queue, database, image repair and PDF export are real.
// Keep translation offline by serving only the fixture's MyMemory response.
const requests = []
const provider = createServer((req, res) => {
  requests.push(new URL(req.url, 'http://localhost').searchParams.get('q'))
  res.setHeader('Content-Type', 'application/json')
  setTimeout(() => res.end(JSON.stringify({
    responseStatus: 200, responseData: { translatedText: '下一站，晴天。' },
  })), 350)
})
provider.listen(0, '127.0.0.1')
await once(provider, 'listening')
const previous = process.env.NOLA_E2E_COMIC_EXPORT
process.env.NOLA_E2E_COMIC_EXPORT = '1'
try {
  const result = await runDesktop(async (api, { source, endpoint }, { until, sleep }) => {
    const comic = api.comic
    const click = async (text, scope = document) => {
      const button = await until(() => [...scope.querySelectorAll('button')]
        .find(node => !node.disabled && node.textContent.trim() === text), 'Missing button ' + text)
      button.click()
      await sleep(120)
    }
    const find = selector => until(() => document.querySelector(selector), selector)
    const edit = async (id, value) => {
      const input = await find('#' + id)
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const target = expected => until(() => document.getElementById('comic-target-text')?.value === expected, 'Expected target ' + expected)
    const success = text => until(() => [...document.querySelectorAll('[data-slot="toast"][data-type="success"]')]
      .some(node => node.textContent.includes(text)), 'Missing notification ' + text)
    const existing = sessionStorage.getItem('comic-reload')
    if (existing) {
      location.hash = '/comic-translation/' + existing
      await find('.comic-workflow')
      await click('进入编辑')
      await target('人工编辑已保存。')
      const cv = (await api.listResources()).resources.find(item => item.resourceId === 'python-opencv')
      if (!cv?.installed) throw Error('Missing OpenCV after translation')
      return { root: (await api.getModelStorage()).activePath, text: document.getElementById('comic-target-text').value }
    }

    await api.updateSettings({ translation: { mymemoryEndpoint: endpoint } })
    if ((await api.getSettings()).translation.mymemoryEndpoint !== endpoint) throw Error('Local provider not configured')
    await click('快速翻译')
    const upload = await find('.comic-quick-upload')
    const transfer = new DataTransfer()
    transfer.items.add(new File([Uint8Array.from(atob(source), ch => ch.charCodeAt(0))], '真实导入.pdf', { type: 'application/pdf' }))
    upload.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    await until(() => document.querySelectorAll('.comic-workflow__thumbnail').length === 2, 'Expected two imported pages')
    const bookId = location.hash.split('/')[2]
    await click('进入编辑')
    const add = await find('[aria-label="添加气泡"]')
    add.click()
    await sleep(100)
    const canvas = await find('.comic-workflow__image-panel:last-child .comic-bubble-canvas')
    await until(() => canvas.querySelector('.comic-image[data-state="ready"]'), 'Canvas image')
    const rect = canvas.getBoundingClientRect()
    // Scripted pointer events cannot own the operating system pointer.
    canvas.setPointerCapture = () => {}
    const pointer = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: rect.x + rect.width * x, clientY: rect.y + rect.height * y,
    }))
    pointer('pointerdown', 0.1, 0.08)
    await sleep(80)
    pointer('pointermove', 0.55, 0.32)
    await sleep(80)
    pointer('pointerup', 0.55, 0.32)
    delete canvas.setPointerCapture
    await edit('comic-source-text', 'Nola - next station')
    const saved = (field, text) => until(async () => (await comic.openProject(bookId)).pages[0].regions
      .some(region => region[field] === text), 'Persisted ' + field)
    await saved('sourceText', 'Nola - next station')
    const book = await comic.openProject(bookId)
    const change = (project, command) => comic.edit({
      projectId: project.id, expectedRevision: project.revision, operationId: crypto.randomUUID(), command,
    })
    const configured = await change(book, { action: 'configure', config: {
      ...book.config, sourceLanguage: 'en', targetLanguage: 'zh', normalModel: 'cloud:mymemory', repairMethod: 'telea',
    } })
    await change(configured, { action: 'savePages', pages: configured.pages.map(page => ({
      id: page.id,
      regions: page.regions.length ? page.regions : [{ ...configured.pages[0].regions[0], id: crypto.randomUUID() }],
    })) })
    await click('退出编辑')
    await click('启动', await find('.comic-workflow'))
    await until(async () => {
      const task = (await comic.listTasks()).at(-1)
      if (task?.status === 'failed') throw Error(JSON.stringify(task))
      return task?.status === 'completed'
    }, 'Comic job', 90000)
    await success('处理完成')
    await click('进入编辑')
    await target('下一站，晴天。')
    await edit('comic-target-text', '人工编辑已保存。')
    await saved('targetText', '人工编辑已保存。')
    await click('导出')
    const dialog = await find('[role="dialog"] .comic-workflow__dialog-content')
    await click('导出', dialog)
    await success('导出')
    ;(await find('[role="dialog"] button[aria-label="关闭"]')).click()
    location.hash = '/comic-translation/' + bookId + '/reader'
    await find('.comic-canvas__scroll img')
    await click('启动')
    await find('.comic-workflow')
    await click('进入编辑')
    await target('人工编辑已保存。')
    sessionStorage.setItem('comic-reload', bookId)
    location.reload()
    await new Promise(() => {})
  }, { source: Buffer.from(pdf).toString('base64'), endpoint: 'http://127.0.0.1:' + provider.address().port + '/get' }, '/comic-translation')

  assert.equal(result.text, '人工编辑已保存。')
  assert.deepEqual(requests, ['Nola - next station', 'Nola - next station'])
  const translated = await readFile(resolve(result.root, 'translated.pdf'))
  assert.equal((await PDFDocument.load(translated)).getPageCount(), 2)
  await writeFile(resolve(output, 'translated.pdf'), translated)
  console.log('Tauri comic pipeline UI checks passed')
} finally {
  if (previous === undefined) delete process.env.NOLA_E2E_COMIC_EXPORT
  else process.env.NOLA_E2E_COMIC_EXPORT = previous
  provider.closeAllConnections()
  provider.close()
}

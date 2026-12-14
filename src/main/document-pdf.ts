import { BrowserWindow } from 'electron'
import { pdfTextFont, pdfTextPages, type PdfTextPage } from '../shared/document-pdf'

// Chromium subsets platform fallback fonts and writes the Unicode maps used by PDF readers.
function textLayerHtml(pages: PdfTextPage[]) {
  const sizes = pages.map(({ width, height }, i) =>
    '@page p' + i + '{size:' + width + 'pt ' + height + 'pt;margin:0}').join('')
  const content = pages.map(({ lines }, i) => {
    const spans = lines.map(({ text, x, y, angle, size, light }) => {
      const value = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      const style = 'left:' + x + 'pt;top:' + y + 'pt;font-size:' + size + 'pt;color:' + (light ? 'white' : 'black') +
        ';transform:rotate(' + angle + 'rad) translateY(-85%)'
      return '<span style="' + style + '">' + value + '</span>'
    }).join('')
    return '<section style="page:p' + i + '">' + spans + '</section>'
  }).join('')
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\'">' +
    '<style>' + sizes + 'body{margin:0}section{position:relative;break-after:page;height:1pt}' +
    'span{position:absolute;white-space:pre;font-family:' + pdfTextFont + ';line-height:1;transform-origin:0 0;-webkit-print-color-adjust:exact}</style>' + content
}

export async function printDocumentText(raw: unknown) {
  const pages = pdfTextPages.parse(raw)
  const print = new BrowserWindow({
    show: false, skipTaskbar: true, paintWhenInitiallyHidden: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  })
  try {
    await print.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(textLayerHtml(pages)).toString('base64'))
    return await print.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, generateTaggedPDF: true })
  } finally {
    if (!print.isDestroyed()) print.destroy()
  }
}

import type { DocumentSection, DocumentValues } from './document-formats'

export async function exportPdf(sections: DocumentSection[], values: DocumentValues): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const canvas = document.createElement('canvas')

  // shortcut: rasterize laid-out pages until translated text can be embedded over the original PDF.
  for (const section of sections) {
    const view = section.page
    if (!view) throw new Error('documentExportFailed')
    await (view.renderTranslated ? view.renderTranslated(canvas, values, 2) : view.render(canvas, 2)).promise
    const imageBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('documentExportFailed')), 'image/png')
    })
    const image = await pdf.embedPng(new Uint8Array(await imageBlob.arrayBuffer()))
    const page = pdf.addPage([view.width, view.height])
    page.drawImage(image, { x: 0, y: 0, width: view.width, height: view.height })
  }

  const bytes = await pdf.save()
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })
}

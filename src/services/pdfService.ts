import { jsPDF } from 'jspdf'
import * as pdfjsLib from 'pdfjs-dist'
import type { AtelierPage } from './atelierDb'
import { renderAtelierPageToDataUrl } from '../utils/canvasRenderer'

// Local Vite-bundled worker (100% offline PWA / GitHub Pages, no external CDN)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

export interface ImportedPdfPage {
  dataUrl: string
  width: number
  height: number
}

export async function importPdfToPages(
  file: File,
  onProgress?: (current: number, total: number) => void,
): Promise<ImportedPdfPage[]> {
  const arrayBuffer = await file.arrayBuffer()
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer })
  const pdf = await loadingTask.promise
  const totalPages = pdf.numPages
  const results: ImportedPdfPage[] = []

  const renderScale = 2.25

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    onProgress?.(pageNum, totalPages)

    const page = await pdf.getPage(pageNum)
    const viewport = page.getViewport({ scale: renderScale })

    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))

    const ctx = canvas.getContext('2d')
    if (!ctx) {
      canvas.width = 0
      canvas.height = 0
      throw new Error('Contexte 2D indisponible pour le rendu PDF.')
    }

    // White page backing before rendering PDF content
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
    }).promise

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
    const width = canvas.width
    const height = canvas.height

    // Free memory immediately to avoid tablet RAM spikes
    canvas.width = 0
    canvas.height = 0
    page.cleanup()

    results.push({ dataUrl, width, height })
  }

  await loadingTask.destroy()
  return results
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, '_')
  return cleaned || 'Tafakkur_Lab_Cahier'
}

export async function exportPagesToPdf(
  notebookTitle: string,
  pages: AtelierPage[],
  onProgress?: (current: number, total: number) => void,
): Promise<void> {
  if (pages.length === 0) return

  let doc: jsPDF | null = null

  for (let i = 0; i < pages.length; i += 1) {
    onProgress?.(i + 1, pages.length)
    const rendered = await renderAtelierPageToDataUrl(pages[i], {
      format: 'png',
      targetScale: 3,
      maxDimension: 3200,
    })
    const isLandscape = rendered.width > rendered.height
    const orientation: 'l' | 'p' = isLandscape ? 'l' : 'p'

    // Use A4-proportional dimensions in mm
    const pageW = isLandscape ? 297 : 210
    const pageH = isLandscape ? 210 : 297

    if (!doc) {
      doc = new jsPDF({
        orientation,
        unit: 'mm',
        format: [pageW, pageH],
        compress: true,
      })
    } else {
      doc.addPage([pageW, pageH], orientation)
    }

    // Fit image proportionally centered inside page without distortion
    const imgRatio = rendered.width / Math.max(1, rendered.height)
    const pageRatio = pageW / pageH
    let drawW = pageW
    let drawH = pageH
    let offsetX = 0
    let offsetY = 0

    if (imgRatio > pageRatio) {
      drawW = pageW
      drawH = pageW / imgRatio
      offsetY = (pageH - drawH) / 2
    } else {
      drawH = pageH
      drawW = pageH * imgRatio
      offsetX = (pageW - drawW) / 2
    }

    doc.addImage(
      rendered.dataUrl,
      rendered.format,
      offsetX,
      offsetY,
      drawW,
      drawH,
      undefined,
      'SLOW',
    )
  }

  if (doc) {
    doc.save(`${sanitizeFileName(notebookTitle)}.pdf`)
  }
}

function triggerDataUrlDownload(dataUrl: string, fileName: string): void {
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

export async function exportPagesToImages(
  notebookTitle: string,
  pages: AtelierPage[],
  startPageNumber = 1,
  onProgress?: (current: number, total: number) => void,
): Promise<void> {
  if (pages.length === 0) return
  const baseName = sanitizeFileName(notebookTitle)

  for (let i = 0; i < pages.length; i += 1) {
    onProgress?.(i + 1, pages.length)
    const rendered = await renderAtelierPageToDataUrl(pages[i], {
      format: 'png',
      targetScale: 3,
      maxDimension: 3200,
    })
    const pageLabel = startPageNumber + i
    const fileName =
      pages.length === 1
        ? `${baseName}_Page_${pageLabel}.png`
        : `${baseName}_Page_${String(pageLabel).padStart(2, '0')}.png`

    triggerDataUrlDownload(rendered.dataUrl, fileName)

    if (i < pages.length - 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 180))
    }
  }
}

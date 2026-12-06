import * as pdfjsLib from 'pdfjs-dist'
import type { SourceDocumentMeta } from '../engine/sessionTypes'
import { renderAtelierPageToDataUrl } from '../utils/canvasRenderer'
import { listPages } from './atelierDb'

// Local Vite-bundled worker (100% offline PWA / GitHub Pages)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

export const MAX_PDF_PAGES_PER_CALL = 6
export const MAX_ATELIER_PAGES_PER_CALL = 4
const ECO_IMAGE_MAX_DIM = 1024
const ECO_JPEG_QUALITY = 0.72
const TOKENS_PER_ECO_IMAGE = 350

export interface CourseSourceImage {
  base64: string
  mimeType: string
  label?: string
}

export interface CourseSourcePayload {
  id: string
  name: string
  kind: 'text' | 'pdf' | 'image' | 'atelier'
  mode?: 'text-eco' | 'vision'
  pageRange?: string
  textContent?: string
  images?: CourseSourceImage[]
  notebookId?: string
  pageId?: string
  isScannedWarning?: boolean
}

export interface TokenEstimate {
  totalTokens: number
  textTokens: number
  imageCount: number
  level: 'light' | 'moderate' | 'high'
  label: 'Très léger' | 'Modéré' | 'Élevé'
}

function makeSourceId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',')
  return idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl
}

/**
 * Nettoie un texte ou résumé collé (Markdown / LaTeX) sans casser les formules.
 */
export function prepareTextSource(
  rawText: string,
  name = 'Résumé / Notes collées',
): CourseSourcePayload {
  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return {
    id: makeSourceId('txt'),
    name: name.trim() || 'Résumé / Notes collées',
    kind: 'text',
    mode: 'text-eco',
    textContent: cleaned,
  }
}

/**
 * Lit uniquement le nombre de pages d'un PDF côté client (0 rendu, instantané).
 */
export async function inspectPdfFile(file: File): Promise<{ totalPages: number }> {
  const buffer = await file.arrayBuffer()
  const loadingTask = pdfjsLib.getDocument({ data: buffer })
  const pdf = await loadingTask.promise
  const totalPages = pdf.numPages
  await loadingTask.destroy()
  return { totalPages }
}

/**
 * Prépare un PDF sur une plage bornée (max 6 pages par défaut).
 * - Mode 'text-eco' : extraction texte locale (0 token Vision). Détecte les PDF scannés.
 * - Mode 'vision' : rendu JPEG léger (<= 1024 px, qualité 0.72).
 */
export async function preparePdfSource(
  file: File,
  fromPage: number,
  toPage: number,
  mode: 'text-eco' | 'vision',
): Promise<CourseSourcePayload> {
  const buffer = await file.arrayBuffer()
  const loadingTask = pdfjsLib.getDocument({ data: buffer })
  const pdf = await loadingTask.promise

  const start = Math.max(1, Math.min(pdf.numPages, Math.floor(fromPage)))
  const rawEnd = Math.max(start, Math.min(pdf.numPages, Math.floor(toPage)))
  const end = Math.min(rawEnd, start + MAX_PDF_PAGES_PER_CALL - 1)
  const pageRange = start === end ? `p.${start}` : `p.${start}-${end}`

  if (mode === 'text-eco') {
    const pageTexts: string[] = []
    let totalChars = 0

    for (let p = start; p <= end; p += 1) {
      const page = await pdf.getPage(p)
      const textContent = await page.getTextContent()
      const line = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      totalChars += line.length
      if (line) {
        pageTexts.push(`[Page ${p}]\n${line}`)
      }
      page.cleanup()
    }

    await loadingTask.destroy()
    const pageCount = end - start + 1
    const isScannedWarning = totalChars / pageCount < 35

    return {
      id: makeSourceId('pdf'),
      name: file.name,
      kind: 'pdf',
      mode: 'text-eco',
      pageRange,
      textContent: pageTexts.join('\n\n'),
      isScannedWarning,
    }
  }

  // Mode Vision : JPEG léger max 1024 px, qualité 0.72
  const images: CourseSourceImage[] = []
  for (let p = start; p <= end; p += 1) {
    const page = await pdf.getPage(p)
    const baseViewport = page.getViewport({ scale: 1 })
    const maxSide = Math.max(baseViewport.width, baseViewport.height, 1)
    const scale = Math.min(1.8, ECO_IMAGE_MAX_DIM / maxSide)
    const viewport = page.getViewport({ scale })

    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport, canvas }).promise
      const dataUrl = canvas.toDataURL('image/jpeg', ECO_JPEG_QUALITY)
      images.push({
        base64: stripDataUrlPrefix(dataUrl),
        mimeType: 'image/jpeg',
        label: `${file.name} (p.${p})`,
      })
    }
    canvas.width = 0
    canvas.height = 0
    page.cleanup()
  }

  await loadingTask.destroy()

  return {
    id: makeSourceId('pdf'),
    name: file.name,
    kind: 'pdf',
    mode: 'vision',
    pageRange,
    images,
  }
}

/**
 * Compresse une photo / image en JPEG léger (<= 1024 px, qualité 0.72) pour ~300-450 tokens.
 */
export async function prepareImageSource(file: File): Promise<CourseSourcePayload> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Impossible de lire cette image.'))
      el.src = objectUrl
    })

    const maxSide = Math.max(img.naturalWidth, img.naturalHeight, 1)
    const scale = maxSide > ECO_IMAGE_MAX_DIM ? ECO_IMAGE_MAX_DIM / maxSide : 1
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Contexte 2D indisponible pour compresser l’image.')
    }
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)

    const dataUrl = canvas.toDataURL('image/jpeg', ECO_JPEG_QUALITY)
    canvas.width = 0
    canvas.height = 0

    return {
      id: makeSourceId('img'),
      name: file.name,
      kind: 'image',
      mode: 'vision',
      images: [
        {
          base64: stripDataUrlPrefix(dataUrl),
          mimeType: 'image/jpeg',
          label: file.name,
        },
      ],
    }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Capture directement 1 à 4 pages existantes de l'Atelier (JPEG léger <= 1024 px).
 */
export async function captureAtelierPagesAsSources(
  notebookId: string,
  notebookTitle: string,
  pageIds: string[],
): Promise<CourseSourcePayload> {
  const allPages = await listPages(notebookId)
  const limitedIds = pageIds.slice(0, MAX_ATELIER_PAGES_PER_CALL)
  const selected = limitedIds
    .map((id) => ({
      page: allPages.find((p) => p.id === id),
      index: allPages.findIndex((p) => p.id === id),
    }))
    .filter(
      (entry): entry is { page: (typeof allPages)[number]; index: number } =>
        Boolean(entry.page),
    )

  if (selected.length === 0) {
    throw new Error('Aucune page Atelier sélectionnée.')
  }

  const images: CourseSourceImage[] = []
  for (const { page, index } of selected) {
    const rendered = await renderAtelierPageToDataUrl(page, {
      maxDimension: ECO_IMAGE_MAX_DIM,
      targetScale: 1.5,
      format: 'jpeg',
      jpegQuality: ECO_JPEG_QUALITY,
    })
    images.push({
      base64: stripDataUrlPrefix(rendered.dataUrl),
      mimeType: 'image/jpeg',
      label: `${notebookTitle} — Page ${index + 1}`,
    })
  }

  const pageNums = selected.map((s) => s.index + 1)
  const pageRange =
    pageNums.length === 1
      ? `p.${pageNums[0]}`
      : `p.${pageNums.join(',')}`

  return {
    id: makeSourceId('atelier'),
    name: `Atelier · ${notebookTitle}`,
    kind: 'atelier',
    mode: 'vision',
    pageRange,
    images,
    notebookId,
    pageId: selected[0].page.id,
  }
}

/**
 * Estime en temps réel le coût en tokens avant tout appel API.
 */
export function estimateSourcesTokens(
  sources: CourseSourcePayload[],
  userPrompt = '',
): TokenEstimate {
  let totalChars = userPrompt.trim().length + 450 // overhead prompt système compact
  let imageCount = 0

  for (const src of sources) {
    if (src.textContent) {
      totalChars += src.textContent.length
    }
    if (src.images) {
      imageCount += src.images.length
    }
  }

  const textTokens = Math.ceil(totalChars / 4)
  const totalTokens = textTokens + imageCount * TOKENS_PER_ECO_IMAGE

  let level: TokenEstimate['level'] = 'light'
  let label: TokenEstimate['label'] = 'Très léger'
  if (totalTokens > 6000) {
    level = 'high'
    label = 'Élevé'
  } else if (totalTokens >= 2500) {
    level = 'moderate'
    label = 'Modéré'
  }

  return {
    totalTokens,
    textTokens,
    imageCount,
    level,
    label,
  }
}

/**
 * Extrait uniquement les métadonnées légères (jamais de base64) pour localStorage.
 */
export function toSourceDocumentsMeta(
  sources: CourseSourcePayload[],
): SourceDocumentMeta[] {
  return sources.map((src) => ({
    id: src.id,
    name: src.name,
    kind: src.kind,
    pageRange: src.pageRange,
    mode: src.mode,
  }))
}

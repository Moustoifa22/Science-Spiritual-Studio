import Dexie, { type Table } from 'dexie'

export interface StrokePoint {
  x: number
  y: number
  pressure: number
}

export type StrokeKind = 'pen' | 'highlighter' | 'shape'
export type ShapeKind = 'line' | 'arrow' | 'rect' | 'circle' | 'axes'

export interface VectorStroke {
  id?: string
  kind?: StrokeKind
  shapeType?: ShapeKind
  opacity?: number
  points: StrokePoint[]
  color: string
  size: number
}

export type PageBackground = 'grid' | 'dots' | 'lined' | 'blank'
export type PaperColor = 'dark' | 'white' | 'cream' | 'slate'

export interface CanvasImage {
  id: string
  src: string
  x: number
  y: number
  width: number
  height: number
  locked?: boolean
}

export interface AtelierNotebook {
  id: string
  title: string
  color: string
  createdAt: number
  updatedAt: number
}

export interface AtelierPage {
  id: string
  notebookId: string
  order: number
  title: string
  background: PageBackground
  paperColor?: PaperColor
  strokes: VectorStroke[]
  images?: CanvasImage[]
  backgroundImage?: string | null
  updatedAt: number
}

export const NOTEBOOK_COLORS = [
  '#34D399', // Émeraude
  '#38BDF8', // Cyan
  '#FBBF24', // Ambre
  '#A78BFA', // Violet
  '#FB7185', // Rose
  '#94A3B8', // Ardoise
] as const

class TafakkurAtelierDB extends Dexie {
  notebooks!: Table<AtelierNotebook, string>
  pages!: Table<AtelierPage, string>

  constructor() {
    super('TafakkurAtelierDB')
    this.version(1).stores({
      notebooks: 'id, updatedAt, createdAt',
      pages: 'id, notebookId, order, updatedAt, [notebookId+order]',
    })
  }
}

export const atelierDb = new TafakkurAtelierDB()

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

let storagePersistRequested = false

export async function requestPersistentStorage(): Promise<void> {
  if (storagePersistRequested) return
  storagePersistRequested = true
  try {
    await navigator.storage?.persist?.()
  } catch {
    // Silent ignore if browser does not support or denies persistence
  }
}

export async function listNotebooks(): Promise<AtelierNotebook[]> {
  return atelierDb.notebooks.orderBy('createdAt').toArray()
}

export async function listPages(notebookId: string): Promise<AtelierPage[]> {
  const pages = await atelierDb.pages
    .where('notebookId')
    .equals(notebookId)
    .toArray()
  return pages.sort((a, b) => a.order - b.order)
}

export async function createNotebook(
  title: string,
  color: string = NOTEBOOK_COLORS[0],
): Promise<{ notebook: AtelierNotebook; firstPage: AtelierPage }> {
  const now = Date.now()
  const notebook: AtelierNotebook = {
    id: createId('nb'),
    title: title.trim() || 'Nouveau cahier',
    color,
    createdAt: now,
    updatedAt: now,
  }
  const firstPage: AtelierPage = {
    id: createId('pg'),
    notebookId: notebook.id,
    order: 0,
    title: 'Page 1',
    background: 'dots',
    strokes: [],
    backgroundImage: null,
    updatedAt: now,
  }

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.notebooks.add(notebook)
    await atelierDb.pages.add(firstPage)
  })

  return { notebook, firstPage }
}

export async function renameNotebook(id: string, title: string): Promise<void> {
  const cleaned = title.trim()
  if (!cleaned) return
  await atelierDb.notebooks.update(id, {
    title: cleaned,
    updatedAt: Date.now(),
  })
}

export async function deleteNotebook(id: string): Promise<AtelierNotebook[]> {
  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.pages.where('notebookId').equals(id).delete()
    await atelierDb.notebooks.delete(id)
  })

  const remaining = await listNotebooks()
  if (remaining.length === 0) {
    const { notebook } = await createNotebook('Brouillon libre', NOTEBOOK_COLORS[0])
    return [notebook]
  }
  return remaining
}

export async function createPage(
  notebookId: string,
  background: PageBackground = 'dots',
  paperColor: PaperColor = 'dark',
): Promise<AtelierPage> {
  const existing = await listPages(notebookId)
  const nextOrder = existing.length
  const now = Date.now()

  const page: AtelierPage = {
    id: createId('pg'),
    notebookId,
    order: nextOrder,
    title: `Page ${nextOrder + 1}`,
    background,
    paperColor,
    strokes: [],
    backgroundImage: null,
    updatedAt: now,
  }

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.pages.add(page)
    await atelierDb.notebooks.update(notebookId, { updatedAt: now })
  })

  return page
}

export async function updatePageContent(
  pageId: string,
  patch: Partial<
    Pick<
      AtelierPage,
      'strokes' | 'images' | 'background' | 'paperColor' | 'title' | 'backgroundImage'
    >
  >,
): Promise<void> {
  const now = Date.now()
  const existing = await atelierDb.pages.get(pageId)
  if (!existing) return

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.pages.update(pageId, {
      ...patch,
      updatedAt: now,
    })
    await atelierDb.notebooks.update(existing.notebookId, { updatedAt: now })
  })
}

export async function deletePage(pageId: string): Promise<AtelierPage[]> {
  const target = await atelierDb.pages.get(pageId)
  if (!target) return []

  const notebookId = target.notebookId
  const now = Date.now()

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.pages.delete(pageId)
    const remaining = (
      await atelierDb.pages.where('notebookId').equals(notebookId).toArray()
    ).sort((a, b) => a.order - b.order)

    if (remaining.length === 0) {
      await atelierDb.pages.add({
        id: createId('pg'),
        notebookId,
        order: 0,
        title: 'Page 1',
        background: target.background,
        strokes: [],
        backgroundImage: null,
        updatedAt: now,
      })
    } else {
      for (let i = 0; i < remaining.length; i += 1) {
        if (remaining[i].order !== i) {
          await atelierDb.pages.update(remaining[i].id, {
            order: i,
            title: `Page ${i + 1}`,
          })
        }
      }
    }

    await atelierDb.notebooks.update(notebookId, { updatedAt: now })
  })

  return listPages(notebookId)
}

export async function duplicatePage(
  pageId: string,
): Promise<{ pages: AtelierPage[]; duplicatedPageId: string } | null> {
  const target = await atelierDb.pages.get(pageId)
  if (!target) return null

  const notebookId = target.notebookId
  const now = Date.now()
  const newId = createId('pg')

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    const current = (
      await atelierDb.pages.where('notebookId').equals(notebookId).toArray()
    ).sort((a, b) => a.order - b.order)

    const insertIdx = Math.max(
      0,
      current.findIndex((pg) => pg.id === pageId) + 1,
    )

    const clonedStrokes: VectorStroke[] = (target.strokes ?? []).map((st) => ({
      ...st,
      id: st.id ? createId('st') : undefined,
      points: st.points.map((pt) => ({ ...pt })),
    }))
    const clonedImages: CanvasImage[] = (target.images ?? []).map((im) => ({
      ...im,
      id: createId('img'),
    }))

    const duplicated: AtelierPage = {
      id: newId,
      notebookId,
      order: insertIdx,
      title: /^Page \d+$/.test(target.title)
        ? `Page ${insertIdx + 1}`
        : `${target.title} (copie)`,
      background: target.background,
      paperColor: target.paperColor,
      strokes: clonedStrokes,
      images: clonedImages,
      backgroundImage: target.backgroundImage ?? null,
      updatedAt: now,
    }

    const merged = [
      ...current.slice(0, insertIdx),
      duplicated,
      ...current.slice(insertIdx),
    ]

    for (let i = 0; i < merged.length; i += 1) {
      const pg = merged[i]
      if (pg.id === newId) {
        await atelierDb.pages.add({ ...pg, order: i })
      } else {
        const nextTitle = /^Page \d+$/.test(pg.title) ? `Page ${i + 1}` : pg.title
        if (pg.order !== i || pg.title !== nextTitle) {
          await atelierDb.pages.update(pg.id, {
            order: i,
            title: nextTitle,
          })
        }
      }
    }

    await atelierDb.notebooks.update(notebookId, { updatedAt: now })
  })

  const pages = await listPages(notebookId)
  return { pages, duplicatedPageId: newId }
}

export async function reorderPages(
  notebookId: string,
  orderedPageIds: string[],
): Promise<AtelierPage[]> {
  const now = Date.now()
  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    const current = await atelierDb.pages
      .where('notebookId')
      .equals(notebookId)
      .toArray()
    const byId = new Map(current.map((pg) => [pg.id, pg]))
    const ordered: AtelierPage[] = []

    for (const id of orderedPageIds) {
      const found = byId.get(id)
      if (found) {
        ordered.push(found)
        byId.delete(id)
      }
    }
    for (const leftover of byId.values()) {
      ordered.push(leftover)
    }

    for (let i = 0; i < ordered.length; i += 1) {
      const pg = ordered[i]
      const nextTitle = /^Page \d+$/.test(pg.title) ? `Page ${i + 1}` : pg.title
      if (pg.order !== i || pg.title !== nextTitle) {
        await atelierDb.pages.update(pg.id, {
          order: i,
          title: nextTitle,
        })
      }
    }

    await atelierDb.notebooks.update(notebookId, { updatedAt: now })
  })

  return listPages(notebookId)
}

function buildPdfAtelierPage(
  notebookId: string,
  order: number,
  pdfImg: { dataUrl: string; width: number; height: number },
  now: number,
): AtelierPage {
  const maxWorldWidth = 820
  const ratio = pdfImg.width > maxWorldWidth ? maxWorldWidth / pdfImg.width : 1
  const worldW = Math.max(200, Math.round(pdfImg.width * ratio))
  const worldH = Math.max(200, Math.round(pdfImg.height * ratio))

  return {
    id: createId('pg'),
    notebookId,
    order,
    title: `Page ${order + 1}`,
    background: 'blank',
    paperColor: 'white',
    strokes: [],
    images: [
      {
        id: createId('img'),
        src: pdfImg.dataUrl,
        x: 24,
        y: 24,
        width: worldW,
        height: worldH,
        locked: true,
      },
    ],
    backgroundImage: null,
    updatedAt: now,
  }
}

export async function createNotebookFromPdf(
  title: string,
  pdfPages: Array<{ dataUrl: string; width: number; height: number }>,
  color: string = NOTEBOOK_COLORS[1],
): Promise<{ notebook: AtelierNotebook; pages: AtelierPage[] }> {
  const now = Date.now()
  const notebook: AtelierNotebook = {
    id: createId('nb'),
    title: title.trim() || 'Cours PDF',
    color,
    createdAt: now,
    updatedAt: now,
  }

  const createdPages = pdfPages.map((img, index) =>
    buildPdfAtelierPage(notebook.id, index, img, now),
  )

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.notebooks.add(notebook)
    await atelierDb.pages.bulkAdd(createdPages)
  })

  return { notebook, pages: createdPages }
}

export async function appendPdfPagesToNotebook(
  notebookId: string,
  pdfPages: Array<{ dataUrl: string; width: number; height: number }>,
): Promise<AtelierPage[]> {
  const existing = await listPages(notebookId)
  const startOrder = existing.length
  const now = Date.now()

  const newPages = pdfPages.map((img, index) =>
    buildPdfAtelierPage(notebookId, startOrder + index, img, now),
  )

  await atelierDb.transaction('rw', atelierDb.notebooks, atelierDb.pages, async () => {
    await atelierDb.pages.bulkAdd(newPages)
    await atelierDb.notebooks.update(notebookId, { updatedAt: now })
  })

  return [...existing, ...newPages]
}

export async function ensureLinkedAtelierPage(params: {
  conceptTitle: string
  challengeTitle: string
  existingNotebookId?: string
  existingPageId?: string
}): Promise<{ notebookId: string; pageId: string }> {
  await requestPersistentStorage()

  // 1. Reuse existing linked page if both notebook and page still exist
  if (params.existingNotebookId && params.existingPageId) {
    const [nb, pg] = await Promise.all([
      atelierDb.notebooks.get(params.existingNotebookId),
      atelierDb.pages.get(params.existingPageId),
    ])
    if (nb && pg && pg.notebookId === nb.id) {
      return { notebookId: nb.id, pageId: pg.id }
    }
  }

  const now = Date.now()
  const shortConcept =
    params.conceptTitle.trim().length > 36
      ? `${params.conceptTitle.trim().slice(0, 35)}…`
      : params.conceptTitle.trim() || 'Concept'
  const notebookTitle = `Tafakkur — ${shortConcept}`
  const pageTitle = `Défi : ${params.challengeTitle.trim() || shortConcept}`

  // 2. If notebook exists (or a notebook with exact title already exists), add page to it
  let targetNotebook = params.existingNotebookId
    ? await atelierDb.notebooks.get(params.existingNotebookId)
    : undefined

  if (!targetNotebook) {
    const allNbs = await listNotebooks()
    targetNotebook = allNbs.find((nb) => nb.title === notebookTitle)
  }

  if (targetNotebook) {
    const existingPages = await listPages(targetNotebook.id)
    const newPage: AtelierPage = {
      id: createId('pg'),
      notebookId: targetNotebook.id,
      order: existingPages.length,
      title: pageTitle,
      background: 'grid',
      paperColor: 'white',
      strokes: [],
      images: [],
      backgroundImage: null,
      updatedAt: now,
    }

    await atelierDb.transaction(
      'rw',
      atelierDb.notebooks,
      atelierDb.pages,
      async () => {
        await atelierDb.pages.add(newPage)
        await atelierDb.notebooks.update(targetNotebook.id, { updatedAt: now })
      },
    )

    return { notebookId: targetNotebook.id, pageId: newPage.id }
  }

  // 3. Otherwise create a brand new dedicated notebook + challenge page (white grid)
  const notebook: AtelierNotebook = {
    id: createId('nb'),
    title: notebookTitle,
    color: NOTEBOOK_COLORS[0],
    createdAt: now,
    updatedAt: now,
  }
  const page: AtelierPage = {
    id: createId('pg'),
    notebookId: notebook.id,
    order: 0,
    title: pageTitle,
    background: 'grid',
    paperColor: 'white',
    strokes: [],
    images: [],
    backgroundImage: null,
    updatedAt: now,
  }

  await atelierDb.transaction(
    'rw',
    atelierDb.notebooks,
    atelierDb.pages,
    async () => {
      await atelierDb.notebooks.add(notebook)
      await atelierDb.pages.add(page)
    },
  )

  return { notebookId: notebook.id, pageId: page.id }
}

export async function initAtelierDb(): Promise<{
  notebooks: AtelierNotebook[]
  activeNotebook: AtelierNotebook
  pages: AtelierPage[]
}> {
  await requestPersistentStorage()

  let notebooks = await listNotebooks()
  if (notebooks.length === 0) {
    const { notebook, firstPage } = await createNotebook(
      'Brouillon libre',
      NOTEBOOK_COLORS[0],
    )
    return {
      notebooks: [notebook],
      activeNotebook: notebook,
      pages: [firstPage],
    }
  }

  const activeNotebook = notebooks[0]
  let pages = await listPages(activeNotebook.id)
  if (pages.length === 0) {
    const firstPage = await createPage(activeNotebook.id, 'dots')
    pages = [firstPage]
  }

  return {
    notebooks,
    activeNotebook,
    pages,
  }
}

export interface AtelierBackupPayload {
  app: 'tafakkur-lab-atelier'
  version: 1
  exportedAt: string
  notebooks: AtelierNotebook[]
  pages: AtelierPage[]
}

export interface AtelierBackupImportResult {
  ok: boolean
  notebooksImported: number
  pagesImported: number
  error?: string
}

/**
 * Exporte l'intégralité des cahiers et pages de l'Atelier (traits vectoriels + images)
 * dans un fichier JSON téléchargeable hors-ligne.
 */
export async function exportAtelierBackup(): Promise<{
  notebookCount: number
  pageCount: number
}> {
  const [notebooks, pages] = await Promise.all([
    atelierDb.notebooks.orderBy('createdAt').toArray(),
    atelierDb.pages.toArray(),
  ])

  const now = new Date()
  const payload: AtelierBackupPayload = {
    app: 'tafakkur-lab-atelier',
    version: 1,
    exportedAt: now.toISOString(),
    notebooks,
    pages,
  }

  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const fileName = `tafakkur-atelier-backup-${yyyy}-${mm}-${dd}.json`

  const blob = new Blob([JSON.stringify(payload)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  window.setTimeout(() => URL.revokeObjectURL(url), 1500)

  return {
    notebookCount: notebooks.length,
    pageCount: pages.length,
  }
}

const VALID_BACKGROUNDS = new Set<PageBackground>(['grid', 'dots', 'lined', 'blank'])
const VALID_PAPER_COLORS = new Set<PaperColor>(['dark', 'white', 'cream', 'slate'])

/**
 * Importe et fusionne une sauvegarde JSON complète des cahiers Atelier dans IndexedDB
 * (préserve les cahiers existants non présents dans le fichier).
 */
export async function importAtelierBackup(
  jsonText: string,
): Promise<AtelierBackupImportResult> {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return {
      ok: false,
      notebooksImported: 0,
      pagesImported: 0,
      error: 'Le fichier sélectionné ne contient pas un JSON valide.',
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      notebooksImported: 0,
      pagesImported: 0,
      error: 'Format de sauvegarde Atelier non reconnu.',
    }
  }

  const record = parsed as Record<string, unknown>
  if (!Array.isArray(record.notebooks) || !Array.isArray(record.pages)) {
    return {
      ok: false,
      notebooksImported: 0,
      pagesImported: 0,
      error:
        'Ce fichier ne semble pas être une sauvegarde de cahiers Atelier (tableaux "notebooks" ou "pages" manquants).',
    }
  }

  const now = Date.now()
  const validNotebooks: AtelierNotebook[] = []
  const validNotebookIds = new Set<string>()

  for (const rawNb of record.notebooks) {
    if (!rawNb || typeof rawNb !== 'object') continue
    const nb = rawNb as Record<string, unknown>
    if (typeof nb.id !== 'string' || !nb.id.trim()) continue
    const id = nb.id.trim()
    validNotebookIds.add(id)
    validNotebooks.push({
      id,
      title:
        typeof nb.title === 'string' && nb.title.trim()
          ? nb.title.trim()
          : 'Cahier importé',
      color:
        typeof nb.color === 'string' && nb.color.trim()
          ? nb.color.trim()
          : NOTEBOOK_COLORS[0],
      createdAt: typeof nb.createdAt === 'number' ? nb.createdAt : now,
      updatedAt: typeof nb.updatedAt === 'number' ? nb.updatedAt : now,
    })
  }

  const validPages: AtelierPage[] = []
  for (const rawPg of record.pages) {
    if (!rawPg || typeof rawPg !== 'object') continue
    const pg = rawPg as Record<string, unknown>
    if (
      typeof pg.id !== 'string' ||
      !pg.id.trim() ||
      typeof pg.notebookId !== 'string' ||
      !validNotebookIds.has(pg.notebookId.trim())
    ) {
      continue
    }

    const background: PageBackground =
      typeof pg.background === 'string' &&
      VALID_BACKGROUNDS.has(pg.background as PageBackground)
        ? (pg.background as PageBackground)
        : 'dots'
    const paperColor: PaperColor | undefined =
      typeof pg.paperColor === 'string' &&
      VALID_PAPER_COLORS.has(pg.paperColor as PaperColor)
        ? (pg.paperColor as PaperColor)
        : undefined

    validPages.push({
      id: pg.id.trim(),
      notebookId: pg.notebookId.trim(),
      order: typeof pg.order === 'number' ? pg.order : 0,
      title:
        typeof pg.title === 'string' && pg.title.trim()
          ? pg.title.trim()
          : 'Page',
      background,
      paperColor,
      strokes: Array.isArray(pg.strokes) ? (pg.strokes as VectorStroke[]) : [],
      images: Array.isArray(pg.images) ? (pg.images as CanvasImage[]) : [],
      backgroundImage:
        typeof pg.backgroundImage === 'string' ? pg.backgroundImage : null,
      updatedAt: typeof pg.updatedAt === 'number' ? pg.updatedAt : now,
    })
  }

  if (validNotebooks.length === 0) {
    return {
      ok: false,
      notebooksImported: 0,
      pagesImported: 0,
      error: 'Aucun cahier Atelier valide n’a été trouvé dans ce fichier.',
    }
  }

  await atelierDb.transaction(
    'rw',
    atelierDb.notebooks,
    atelierDb.pages,
    async () => {
      await atelierDb.notebooks.bulkPut(validNotebooks)
      if (validPages.length > 0) {
        await atelierDb.pages.bulkPut(validPages)
      }
    },
  )

  return {
    ok: true,
    notebooksImported: validNotebooks.length,
    pagesImported: validPages.length,
  }
}

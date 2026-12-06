import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Maximize2,
  PanelLeftClose,
  Target,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { ExplorationSession } from '../engine/sessionTypes'
import type { AtelierNotebook, AtelierPage } from '../services/atelierDb'
import { listPages } from '../services/atelierDb'
import { renderAtelierPageToDataUrl } from '../utils/canvasRenderer'
import { MathMarkdown } from './MathMarkdown'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

export interface FullscreenSplitPaneProps {
  activeSession: ExplorationSession | null
  usingChallenge: boolean
  missionContent: ReactNode
  notebooks: AtelierNotebook[]
  activeNotebook: AtelierNotebook | null
  pages: AtelierPage[]
  activePageId: string
  onSelectPage: (pageId: string) => void
  onOpenNotebookPage?: (notebookId: string, pageId: string) => void
  onClose: () => void
}

type SplitTab = 'pages' | 'mission' | 'cours' | 'pdf'

interface RenderedRefPage {
  pageNum: number
  src: string
  pageId?: string
}

export function FullscreenSplitPane({
  activeSession,
  usingChallenge,
  missionContent,
  notebooks,
  activeNotebook,
  pages,
  activePageId,
  onSelectPage,
  onOpenNotebookPage,
  onClose,
}: FullscreenSplitPaneProps) {
  const hasMission = Boolean(usingChallenge && activeSession)
  const hasCours = Boolean(
    activeSession &&
      (activeSession.sourceDigest || activeSession.phenomenonMarkdown),
  )

  const [tab, setTab] = useState<SplitTab>(() =>
    hasMission ? 'mission' : 'pages',
  )

  // Active notebook thumbnails for 1-tap vertical navigation
  const [pageThumbs, setPageThumbs] = useState<Record<string, string>>({})
  const thumbCacheRef = useRef<Map<string, { stamp: number; url: string }>>(
    new Map(),
  )

  useEffect(() => {
    if (tab !== 'pages') return
    let cancelled = false
    const renderActivePages = async () => {
      for (const pg of pages) {
        if (cancelled) return
        const cached = thumbCacheRef.current.get(pg.id)
        if (cached && cached.stamp === pg.updatedAt) {
          setPageThumbs((prev) =>
            prev[pg.id] === cached.url ? prev : { ...prev, [pg.id]: cached.url },
          )
          continue
        }
        try {
          const rendered = await renderAtelierPageToDataUrl(pg, {
            maxDimension: 420,
            targetScale: 0.5,
            format: 'jpeg',
            jpegQuality: 0.78,
          })
          if (cancelled) return
          thumbCacheRef.current.set(pg.id, {
            stamp: pg.updatedAt,
            url: rendered.dataUrl,
          })
          setPageThumbs((prev) => ({ ...prev, [pg.id]: rendered.dataUrl }))
        } catch {
          // ignore thumbnail error
        }
      }
    }
    void renderActivePages()
    return () => {
      cancelled = true
    }
  }, [tab, pages])

  // Professor questions expandable hints/ideas (0 token)
  const [pqOpenHint, setPqOpenHint] = useState<Record<string, boolean>>({})
  const [pqOpenIdea, setPqOpenIdea] = useState<Record<string, boolean>>({})

  // Reference PDF / Atelier continuous vertical scroll state
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null)
  const pdfLoadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null)
  const [refTitle, setRefTitle] = useState<string | null>(null)
  const [refPages, setRefPages] = useState<RenderedRefPage[]>([])
  const [loadingProgress, setLoadingProgress] = useState<string | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [refNotebookId, setRefNotebookId] = useState<string>('')

  // Zoom & Lightbox viewer when tapping a page
  const [paneZoom, setPaneZoom] = useState<number>(100)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

  useEffect(() => {
    if (!hasMission && tab === 'mission') {
      setTab(hasCours ? 'cours' : 'pdf')
    }
  }, [hasMission, hasCours, tab])

  useEffect(() => {
    return () => {
      void pdfLoadingTaskRef.current?.destroy()
      pdfLoadingTaskRef.current = null
    }
  }, [])

  const handleOpenReferencePdf = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPdfError(null)
    setRefNotebookId('')
    setRefTitle(file.name)
    setRefPages([])
    setLightboxIndex(null)
    setLoadingProgress('Ouverture du PDF…')

    try {
      await pdfLoadingTaskRef.current?.destroy()
      const buffer = await file.arrayBuffer()
      const loadingTask = pdfjsLib.getDocument({ data: buffer })
      pdfLoadingTaskRef.current = loadingTask
      const doc = await loadingTask.promise
      const total = doc.numPages
      const maxPagesToRender = Math.min(total, 30)

      const renderedList: RenderedRefPage[] = []
      for (let p = 1; p <= maxPagesToRender; p += 1) {
        setLoadingProgress(`Chargement page ${p} / ${maxPagesToRender}…`)
        const page = await doc.getPage(p)
        const viewport = page.getViewport({ scale: 1.75 })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#FFFFFF'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          await page.render({ canvasContext: ctx, viewport, canvas }).promise
          const src = canvas.toDataURL('image/jpeg', 0.86)
          renderedList.push({ pageNum: p, src })
          // Progressive update so page 1 appears immediately while rest loads
          setRefPages([...renderedList])
        }
        canvas.width = 0
        canvas.height = 0
        page.cleanup()
      }
      await loadingTask.destroy()
      pdfLoadingTaskRef.current = null
    } catch {
      setPdfError('Impossible d’ouvrir ce fichier PDF.')
    } finally {
      setLoadingProgress(null)
    }
  }

  const handleLoadRefNotebook = async (notebookId: string) => {
    setRefNotebookId(notebookId)
    setPdfError(null)
    setLightboxIndex(null)
    if (!notebookId) {
      setRefPages([])
      setRefTitle(null)
      return
    }
    const nb = notebooks.find((n) => n.id === notebookId)
    setRefTitle(nb?.title ?? 'Cahier Atelier')
    setRefPages([])
    setLoadingProgress('Chargement du cahier…')

    try {
      const pages = await listPages(notebookId)
      const renderedList: RenderedRefPage[] = []
      for (let i = 0; i < Math.min(pages.length, 24); i += 1) {
        setLoadingProgress(`Rendu page ${i + 1} / ${pages.length}…`)
        const res = await renderAtelierPageToDataUrl(pages[i], {
          maxDimension: 1200,
          targetScale: 1.5,
          format: 'jpeg',
          jpegQuality: 0.85,
        })
        renderedList.push({
          pageNum: i + 1,
          src: res.dataUrl,
          pageId: pages[i].id,
        })
        setRefPages([...renderedList])
      }
    } catch {
      setPdfError('Impossible de charger ce cahier.')
    } finally {
      setLoadingProgress(null)
    }
  }

  return (
    <>
      <aside
        aria-label="Volet Cours et Consigne"
        className="flex h-[42dvh] w-full shrink-0 flex-col border-b border-white/15 bg-[#0E1420] md:h-full md:w-[34%] lg:w-[31%] md:border-r md:border-b-0"
      >
        {/* En-tête du volet */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <BookOpen className="h-4 w-4 shrink-0 text-emerald-400" />
            <span className="truncate text-xs font-semibold text-slate-100">
              {activeSession ? activeSession.title : 'Support de référence'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Fermer le volet côte à côte"
            aria-label="Fermer le volet côte à côte"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Onglets Pages / Mission / Cours / PDF Réf */}
        <div className="flex items-center gap-1 border-b border-white/10 bg-[#0B0F17]/70 p-1.5">
          <button
            type="button"
            onClick={() => setTab('pages')}
            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
              tab === 'pages'
                ? 'bg-emerald-500/20 text-emerald-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Pages ({pages.length})</span>
          </button>
          {hasMission && (
            <button
              type="button"
              onClick={() => setTab('mission')}
              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                tab === 'mission'
                  ? 'bg-sky-500/20 text-sky-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Target className="h-3.5 w-3.5" />
              <span>Mission</span>
            </button>
          )}
          {hasCours && (
            <button
              type="button"
              onClick={() => setTab('cours')}
              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                tab === 'cours'
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Cours</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('pdf')}
            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
              tab === 'pdf'
                ? 'bg-amber-400/20 text-amber-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF / Réf</span>
          </button>
        </div>

        {/* Contenu scrollable sur toute la hauteur verticale */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-3">
          {tab === 'pages' && (
            <div className="space-y-3 pb-4">
              <p className="text-center text-[10px] text-slate-400">
                {activeNotebook?.title ?? 'Cahier actif'} · Touchez une page pour y
                aller directement
              </p>
              {pages.map((pg, idx) => {
                const isActive = pg.id === activePageId
                const thumb = pageThumbs[pg.id]
                return (
                  <button
                    key={pg.id}
                    type="button"
                    onClick={() => onSelectPage(pg.id)}
                    className={`group relative block w-full overflow-hidden rounded-xl border bg-[#0B0F17] text-left transition-all ${
                      isActive
                        ? 'border-emerald-400 ring-2 ring-emerald-400/35'
                        : 'border-white/15 hover:border-emerald-400/50'
                    }`}
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden bg-[#0B0F17]">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={pg.title}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-500">
                          <Loader2 className="h-4 w-4 animate-spin" />
                        </div>
                      )}
                    </div>
                    <span className="absolute top-2 left-2 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-sm">
                      Page {idx + 1}
                    </span>
                    {isActive && (
                      <span className="absolute top-2 right-2 rounded-md bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-slate-950">
                        Active
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
          {tab === 'mission' && hasMission && activeSession && (
            <div className="space-y-4">
              {missionContent}

              {activeSession.professorQuestions &&
                activeSession.professorQuestions.length > 0 && (
                  <div className="space-y-2.5 border-t border-white/10 pt-3">
                    <p className="text-[11px] font-semibold tracking-wide text-sky-300 uppercase">
                      Questions du cours ({activeSession.professorQuestions.length})
                    </p>
                    {activeSession.professorQuestions.map((pq, idx) => (
                      <div
                        key={pq.id}
                        className="space-y-2 rounded-xl border border-white/10 bg-[#131A26] p-3"
                      >
                        <p className="text-[10px] font-semibold text-slate-400 uppercase">
                          Question {idx + 1}
                        </p>
                        <MathMarkdown
                          content={pq.originalQuestion}
                          className="text-xs text-slate-100"
                        />
                        {pq.intermediateSteps.map((st, sIdx) => {
                          const key = `${pq.id}-${sIdx}`
                          return (
                            <div
                              key={key}
                              className="space-y-1.5 border-l-2 border-sky-400/30 pl-2.5"
                            >
                              <MathMarkdown
                                content={st.question}
                                className="text-[11px] text-slate-300"
                              />
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPqOpenHint((p) => ({
                                      ...p,
                                      [key]: !p[key],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-[#0B0F17] px-2 py-0.5 text-[10px] text-amber-200 hover:text-amber-100"
                                >
                                  <ChevronDown className="h-2.5 w-2.5" />
                                  Indice
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPqOpenIdea((p) => ({
                                      ...p,
                                      [key]: !p[key],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-emerald-500/12 px-2 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-500/20"
                                >
                                  <ChevronDown className="h-2.5 w-2.5" />
                                  Idée clé
                                </button>
                              </div>
                              {pqOpenHint[key] && (
                                <div className="rounded bg-amber-400/8 p-2 text-[11px] text-amber-100">
                                  <MathMarkdown
                                    content={st.hint}
                                    className="text-[11px]"
                                  />
                                </div>
                              )}
                              {pqOpenIdea[key] && (
                                <div className="rounded bg-emerald-500/8 p-2 text-[11px] text-emerald-100">
                                  <MathMarkdown
                                    content={st.keyIdea}
                                    className="text-[11px]"
                                  />
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}

          {tab === 'cours' && activeSession && (
            <div className="space-y-3">
              {activeSession.sourceDigest && (
                <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/8 p-3">
                  <p className="mb-1.5 text-[10px] font-semibold tracking-wide text-emerald-300 uppercase">
                    Digest du cours (Notations &amp; Données)
                  </p>
                  <MathMarkdown
                    content={activeSession.sourceDigest}
                    className="text-xs text-slate-200"
                  />
                </div>
              )}
              <div className="rounded-xl border border-white/10 bg-[#131A26] p-3">
                <p className="mb-1.5 text-[10px] font-semibold tracking-wide text-sky-300 uppercase">
                  Synthèse scientifique
                </p>
                <MathMarkdown
                  content={activeSession.phenomenonMarkdown}
                  className="text-xs text-slate-200"
                />
              </div>
            </div>
          )}

          {tab === 'pdf' && (
            <div className="space-y-3">
              <input
                ref={pdfFileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => void handleOpenReferencePdf(e)}
                className="hidden"
              />
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => pdfFileInputRef.current?.click()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-400/35 bg-amber-400/12 px-3 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-400/20"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {refTitle && !refNotebookId
                    ? 'Changer le PDF de référence'
                    : 'Ouvrir un PDF de référence'}
                </button>

                {notebooks.length > 0 && (
                  <div className="flex items-center gap-2">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <select
                      value={refNotebookId}
                      onChange={(e) => void handleLoadRefNotebook(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-[11px] text-slate-200 focus:border-emerald-400/50 focus:outline-none"
                    >
                      <option value="">Ou afficher un cahier Atelier…</option>
                      {notebooks.map((nb) => (
                        <option key={nb.id} value={nb.id}>
                          {nb.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {pdfError && (
                <p className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 text-xs text-rose-200">
                  {pdfError}
                </p>
              )}

              {loadingProgress && (
                <div className="flex items-center justify-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/8 py-2 text-xs text-amber-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{loadingProgress}</span>
                </div>
              )}

              {/* Contrôle de zoom + liste verticale continue de toutes les pages */}
              {refPages.length > 0 && (
                <div className="space-y-2.5">
                  <div className="sticky top-0 z-10 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0B0F17]/95 px-2.5 py-1.5 text-[11px] backdrop-blur-md">
                    <span className="truncate font-medium text-slate-300">
                      {refTitle} ({refPages.length} p.)
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPaneZoom((z) => Math.max(100, z - 25))}
                        disabled={paneZoom <= 100}
                        title="Dézoomer"
                        className="rounded p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                      >
                        <ZoomOut className="h-3.5 w-3.5" />
                      </button>
                      <span className="font-mono text-[10px] text-slate-200">
                        {paneZoom}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setPaneZoom((z) => Math.min(200, z + 25))}
                        disabled={paneZoom >= 200}
                        title="Zoomer"
                        className="rounded p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                      >
                        <ZoomIn className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-center text-[10px] text-slate-500">
                    Faites défiler verticalement · Touchez une page pour l&apos;ouvrir en grand
                  </p>

                  <div className="space-y-3 overflow-x-auto pb-4">
                    {refPages.map((pg, idx) => {
                      const canJumpToAtelierPage = Boolean(
                        refNotebookId && pg.pageId && onOpenNotebookPage,
                      )
                      return (
                        <div
                          key={pg.pageNum}
                          style={{ width: `${paneZoom}%` }}
                          className="group relative overflow-hidden rounded-xl border border-white/15 bg-white transition-all hover:border-emerald-400/60"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (canJumpToAtelierPage && pg.pageId && onOpenNotebookPage) {
                                onOpenNotebookPage(refNotebookId, pg.pageId)
                              } else {
                                setLightboxIndex(idx)
                              }
                            }}
                            className="block w-full text-left"
                          >
                            <img
                              src={pg.src}
                              alt={`${refTitle ?? 'Document'} page ${pg.pageNum}`}
                              className="block h-auto w-full object-contain"
                            />
                          </button>
                          <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-sm">
                            p.{pg.pageNum}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setLightboxIndex(idx)
                            }}
                            className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-black/75 px-2 py-1 text-[10px] font-medium text-emerald-300 backdrop-blur-sm hover:bg-emerald-500 hover:text-slate-950"
                          >
                            <Maximize2 className="h-3 w-3" />
                            Agrandir
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Visionneuse plein écran tactile quand on touche une page du volet */}
      {lightboxIndex !== null && refPages[lightboxIndex] && (
        <div
          className="fixed inset-0 z-[80] flex flex-col bg-black/90 p-3 backdrop-blur-md sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Aperçu agrandi de la page de référence"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-200">
              <span className="truncate font-semibold">{refTitle}</span>
              <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[11px]">
                Page {refPages[lightboxIndex].pageNum} / {refPages.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={lightboxIndex <= 0}
                onClick={() => setLightboxIndex((i) => (i !== null ? Math.max(0, i - 1) : 0))}
                className="rounded-xl border border-white/15 bg-[#131A26] p-2 text-slate-200 hover:bg-white/10 disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={lightboxIndex >= refPages.length - 1}
                onClick={() =>
                  setLightboxIndex((i) =>
                    i !== null ? Math.min(refPages.length - 1, i + 1) : 0,
                  )
                }
                className="rounded-xl border border-white/15 bg-[#131A26] p-2 text-slate-200 hover:bg-white/10 disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxIndex(null)}
                aria-label="Fermer l'aperçu"
                className="rounded-xl border border-white/15 bg-[#131A26] p-2 text-slate-200 hover:bg-rose-500/20 hover:text-rose-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto rounded-xl bg-[#0B0F17] p-2">
            <img
              src={refPages[lightboxIndex].src}
              alt={`Page ${refPages[lightboxIndex].pageNum}`}
              className="mx-auto h-auto max-h-none w-full max-w-3xl rounded-lg bg-white object-contain shadow-2xl"
            />
          </div>
        </div>
      )}
    </>
  )
}

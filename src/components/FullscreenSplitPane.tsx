import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Loader2,
  PanelLeftClose,
  Target,
  Upload,
} from 'lucide-react'
import type { ExplorationSession } from '../engine/sessionTypes'
import type { AtelierNotebook } from '../services/atelierDb'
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
  onClose: () => void
}

type SplitTab = 'mission' | 'cours' | 'pdf'

export function FullscreenSplitPane({
  activeSession,
  usingChallenge,
  missionContent,
  notebooks,
  onClose,
}: FullscreenSplitPaneProps) {
  const hasMission = Boolean(usingChallenge && activeSession)
  const hasCours = Boolean(
    activeSession &&
      (activeSession.sourceDigest || activeSession.phenomenonMarkdown),
  )

  const [tab, setTab] = useState<SplitTab>(() =>
    hasMission ? 'mission' : hasCours ? 'cours' : 'pdf',
  )

  // Professor questions expandable hints/ideas (0 token)
  const [pqOpenHint, setPqOpenHint] = useState<Record<string, boolean>>({})
  const [pqOpenIdea, setPqOpenIdea] = useState<Record<string, boolean>>({})

  // Reference PDF state (rendered via pdfjs-dist for reliable iPad/Android display)
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null)
  const pdfLoadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null)
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null)
  const [pdfName, setPdfName] = useState<string | null>(null)
  const [pdfPageNum, setPdfPageNum] = useState(1)
  const [pdfTotalPages, setPdfTotalPages] = useState(0)
  const [pdfPageImage, setPdfPageImage] = useState<string | null>(null)
  const [isRenderingPdf, setIsRenderingPdf] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)

  // Reference Atelier page state
  const [refNotebookId, setRefNotebookId] = useState<string>('')
  const [refPageImages, setRefPageImages] = useState<string[]>([])
  const [refPageIndex, setRefPageIndex] = useState(0)
  const [isLoadingRefNb, setIsLoadingRefNb] = useState(false)

  useEffect(() => {
    if (!hasMission && tab === 'mission') {
      setTab(hasCours ? 'cours' : 'pdf')
    }
  }, [hasMission, hasCours, tab])

  useEffect(() => {
    return () => {
      void pdfLoadingTaskRef.current?.destroy()
      pdfLoadingTaskRef.current = null
      pdfDocRef.current = null
    }
  }, [])

  const renderPdfPage = async (doc: pdfjsLib.PDFDocumentProxy, pageNum: number) => {
    setIsRenderingPdf(true)
    setPdfError(null)
    try {
      const page = await doc.getPage(pageNum)
      const viewport = page.getViewport({ scale: 1.8 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas 2D indisponible')
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport, canvas }).promise
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88)
      canvas.width = 0
      canvas.height = 0
      page.cleanup()
      setPdfPageImage(dataUrl)
    } catch {
      setPdfError('Impossible d’afficher cette page PDF.')
    } finally {
      setIsRenderingPdf(false)
    }
  }

  const handleOpenReferencePdf = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPdfError(null)
    setIsRenderingPdf(true)
    try {
      await pdfLoadingTaskRef.current?.destroy()
      const buffer = await file.arrayBuffer()
      const loadingTask = pdfjsLib.getDocument({ data: buffer })
      pdfLoadingTaskRef.current = loadingTask
      const doc = await loadingTask.promise
      pdfDocRef.current = doc
      setPdfName(file.name)
      setPdfTotalPages(doc.numPages)
      setPdfPageNum(1)
      setRefPageImages([])
      await renderPdfPage(doc, 1)
    } catch {
      setPdfError('Impossible d’ouvrir ce fichier PDF.')
      setIsRenderingPdf(false)
    }
  }

  const handleStepPdfPage = (delta: -1 | 1) => {
    const doc = pdfDocRef.current
    if (!doc) return
    const next = Math.max(1, Math.min(pdfTotalPages, pdfPageNum + delta))
    if (next === pdfPageNum) return
    setPdfPageNum(next)
    void renderPdfPage(doc, next)
  }

  const handleLoadRefNotebook = async (notebookId: string) => {
    setRefNotebookId(notebookId)
    if (!notebookId) {
      setRefPageImages([])
      return
    }
    setIsLoadingRefNb(true)
    try {
      const pages = await listPages(notebookId)
      const rendered: string[] = []
      for (const pg of pages.slice(0, 12)) {
        const res = await renderAtelierPageToDataUrl(pg, {
          maxDimension: 1200,
          targetScale: 1.5,
          format: 'jpeg',
          jpegQuality: 0.85,
        })
        rendered.push(res.dataUrl)
      }
      setRefPageImages(rendered)
      setRefPageIndex(0)
      setPdfPageImage(null)
      setPdfName(null)
    } finally {
      setIsLoadingRefNb(false)
    }
  }

  return (
    <aside
      aria-label="Volet Cours et Consigne"
      className="flex h-[42dvh] w-full shrink-0 flex-col border-b border-white/15 bg-[#0E1420] md:h-full md:w-[32%] lg:w-[30%] md:border-r md:border-b-0"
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

      {/* Onglets Mission / Cours / PDF Réf */}
      <div className="flex items-center gap-1 border-b border-white/10 bg-[#0B0F17]/70 p-1.5">
        {hasMission && (
          <button
            type="button"
            onClick={() => setTab('mission')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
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
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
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
          className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
            tab === 'pdf'
              ? 'bg-amber-400/20 text-amber-200'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>PDF / Réf</span>
        </button>
      </div>

      {/* Contenu scrollable */}
      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        {tab === 'mission' && hasMission && activeSession && (
          <>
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
                                  setPqOpenHint((p) => ({ ...p, [key]: !p[key] }))
                                }
                                className="inline-flex items-center gap-1 rounded bg-[#0B0F17] px-2 py-0.5 text-[10px] text-amber-200 hover:text-amber-100"
                              >
                                <ChevronDown className="h-2.5 w-2.5" />
                                Indice
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setPqOpenIdea((p) => ({ ...p, [key]: !p[key] }))
                                }
                                className="inline-flex items-center gap-1 rounded bg-emerald-500/12 px-2 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-500/20"
                              >
                                <ChevronDown className="h-2.5 w-2.5" />
                                Idée clé
                              </button>
                            </div>
                            {pqOpenHint[key] && (
                              <div className="rounded bg-amber-400/8 p-2 text-[11px] text-amber-100">
                                <MathMarkdown content={st.hint} className="text-[11px]" />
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
          </>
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
                {pdfName ? 'Changer le PDF de référence' : 'Ouvrir un PDF de référence'}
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

            {(isRenderingPdf || isLoadingRefNb) && (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
                Chargement de la page…
              </div>
            )}

            {pdfPageImage && !isRenderingPdf && (
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-xs">
                  <button
                    type="button"
                    disabled={pdfPageNum <= 1}
                    onClick={() => handleStepPdfPage(-1)}
                    className="rounded p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="truncate font-mono text-[11px] text-slate-200">
                    {pdfName} · {pdfPageNum}/{pdfTotalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pdfPageNum >= pdfTotalPages}
                    onClick={() => handleStepPdfPage(1)}
                    className="rounded p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <img
                  src={pdfPageImage}
                  alt={`${pdfName ?? 'PDF'} page ${pdfPageNum}`}
                  className="w-full rounded-xl border border-white/10 bg-white object-contain"
                />
              </div>
            )}

            {refPageImages.length > 0 && !isLoadingRefNb && (
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-xs">
                  <button
                    type="button"
                    disabled={refPageIndex <= 0}
                    onClick={() => setRefPageIndex((i) => Math.max(0, i - 1))}
                    className="rounded p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="font-mono text-[11px] text-slate-200">
                    Page {refPageIndex + 1}/{refPageImages.length}
                  </span>
                  <button
                    type="button"
                    disabled={refPageIndex >= refPageImages.length - 1}
                    onClick={() =>
                      setRefPageIndex((i) =>
                        Math.min(refPageImages.length - 1, i + 1),
                      )
                    }
                    className="rounded p-1 text-slate-300 hover:bg-white/10 disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
                <img
                  src={refPageImages[refPageIndex]}
                  alt={`Référence page ${refPageIndex + 1}`}
                  className="w-full rounded-xl border border-white/10 object-contain"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}

import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileText,
  FolderOpen,
  ImagePlus,
  Leaf,
  Loader2,
  Paperclip,
  PenTool,
  X,
} from 'lucide-react'
import {
  listNotebooks,
  listPages,
  type AtelierNotebook,
  type AtelierPage,
} from '../services/atelierDb'
import {
  captureAtelierPagesAsSources,
  estimateSourcesTokens,
  inspectPdfFile,
  MAX_ATELIER_PAGES_PER_CALL,
  MAX_PDF_PAGES_PER_CALL,
  prepareImageSource,
  preparePdfSource,
  prepareTextSource,
  type CourseSourcePayload,
} from '../services/courseSourceService'

export interface CourseSourcePickerProps {
  sources: CourseSourcePayload[]
  userPrompt: string
  disabled?: boolean
  onChange: (next: CourseSourcePayload[]) => void
}

interface PendingPdfState {
  file: File
  totalPages: number
  fromPage: number
  toPage: number
  mode: 'text-eco' | 'vision'
}

export function CourseSourcePicker({
  sources,
  userPrompt,
  disabled = false,
  onChange,
}: CourseSourcePickerProps) {
  const pdfInputRef = useRef<HTMLInputElement | null>(null)
  const photoInputRef = useRef<HTMLInputElement | null>(null)

  const [isOpen, setIsOpen] = useState(false)
  const [busyLabel, setBusyLabel] = useState<string | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)

  // Sub-panel: Paste text / summary
  const [showTextBox, setShowTextBox] = useState(false)
  const [pastedTitle, setPastedTitle] = useState('')
  const [pastedBody, setPastedBody] = useState('')

  // Sub-panel: Pending PDF range & eco/vision selector
  const [pendingPdf, setPendingPdf] = useState<PendingPdfState | null>(null)
  const [pdfFileCache, setPdfFileCache] = useState<Record<string, File>>({})

  // Sub-panel: Atelier pages selector
  const [showAtelierPicker, setShowAtelierPicker] = useState(false)
  const [notebooks, setNotebooks] = useState<AtelierNotebook[]>([])
  const [selectedNotebookId, setSelectedNotebookId] = useState('')
  const [notebookPages, setNotebookPages] = useState<AtelierPage[]>([])
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([])

  const tokenEstimate = useMemo(
    () => estimateSourcesTokens(sources, userPrompt),
    [sources, userPrompt],
  )

  const handleAddTextSource = () => {
    const trimmed = pastedBody.trim()
    if (!trimmed) return
    const src = prepareTextSource(
      trimmed,
      pastedTitle.trim() || 'Résumé / Notes collées',
    )
    onChange([...sources, src])
    setPastedTitle('')
    setPastedBody('')
    setShowTextBox(false)
    setLocalError(null)
  }

  const handlePdfFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setLocalError(null)
    setBusyLabel('Lecture du PDF…')
    try {
      const { totalPages } = await inspectPdfFile(file)
      setPendingPdf({
        file,
        totalPages,
        fromPage: 1,
        toPage: Math.min(totalPages, 3),
        mode: 'text-eco',
      })
      setShowTextBox(false)
      setShowAtelierPicker(false)
    } catch {
      setLocalError('Impossible d’ouvrir ce fichier PDF.')
    } finally {
      setBusyLabel(null)
    }
  }

  const handleConfirmPdf = async () => {
    if (!pendingPdf) return
    setLocalError(null)
    setBusyLabel(
      pendingPdf.mode === 'text-eco'
        ? 'Extraction texte locale (0 token)…'
        : 'Rendu Vision léger (1024 px)…',
    )
    try {
      const src = await preparePdfSource(
        pendingPdf.file,
        pendingPdf.fromPage,
        pendingPdf.toPage,
        pendingPdf.mode,
      )
      setPdfFileCache((prev) => ({ ...prev, [src.id]: pendingPdf.file }))
      onChange([...sources, src])
      setPendingPdf(null)
    } catch {
      setLocalError('Erreur lors de la préparation des pages PDF.')
    } finally {
      setBusyLabel(null)
    }
  }

  const handleSwitchScannedPdfToVision = async (source: CourseSourcePayload) => {
    const file = pdfFileCache[source.id]
    if (!file) return
    const rangeMatch = source.pageRange?.match(/(\d+)(?:-(\d+))?/)
    const from = rangeMatch ? Number.parseInt(rangeMatch[1], 10) : 1
    const to = rangeMatch?.[2] ? Number.parseInt(rangeMatch[2], 10) : from
    setBusyLabel('Conversion en Mode Vision léger…')
    try {
      const visionSrc = await preparePdfSource(file, from, to, 'vision')
      onChange(sources.map((s) => (s.id === source.id ? visionSrc : s)))
    } catch {
      setLocalError('Impossible de convertir ce PDF en mode Vision.')
    } finally {
      setBusyLabel(null)
    }
  }

  const handlePhotosSelected = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0) return
    setLocalError(null)
    setBusyLabel('Compression photo éco (1024 px)…')
    try {
      const prepared: CourseSourcePayload[] = []
      for (const file of files.slice(0, 4)) {
        prepared.push(await prepareImageSource(file))
      }
      onChange([...sources, ...prepared])
    } catch {
      setLocalError('Impossible de charger ou compresser une des photos.')
    } finally {
      setBusyLabel(null)
    }
  }

  const handleOpenAtelierPicker = async () => {
    if (showAtelierPicker) {
      setShowAtelierPicker(false)
      return
    }
    setLocalError(null)
    setShowTextBox(false)
    setPendingPdf(null)
    setBusyLabel('Chargement de tes cahiers Atelier…')
    try {
      const nbs = await listNotebooks()
      setNotebooks(nbs)
      if (nbs.length > 0) {
        const firstId = nbs[0].id
        setSelectedNotebookId(firstId)
        const pgs = await listPages(firstId)
        setNotebookPages(pgs)
        setSelectedPageIds(pgs[0] ? [pgs[0].id] : [])
      } else {
        setSelectedNotebookId('')
        setNotebookPages([])
        setSelectedPageIds([])
      }
      setShowAtelierPicker(true)
    } catch {
      setLocalError('Impossible de lire les cahiers de l’Atelier.')
    } finally {
      setBusyLabel(null)
    }
  }

  const handleSelectNotebookForPicker = async (nbId: string) => {
    setSelectedNotebookId(nbId)
    const pgs = await listPages(nbId)
    setNotebookPages(pgs)
    setSelectedPageIds(pgs[0] ? [pgs[0].id] : [])
  }

  const toggleAtelierPageId = (pageId: string) => {
    setSelectedPageIds((prev) => {
      if (prev.includes(pageId)) {
        return prev.filter((id) => id !== pageId)
      }
      if (prev.length >= MAX_ATELIER_PAGES_PER_CALL) return prev
      return [...prev, pageId]
    })
  }

  const handleConfirmAtelierCapture = async () => {
    const nb = notebooks.find((n) => n.id === selectedNotebookId)
    if (!nb || selectedPageIds.length === 0) return
    setLocalError(null)
    setBusyLabel('Capture éco des pages Atelier…')
    try {
      const src = await captureAtelierPagesAsSources(
        nb.id,
        nb.title,
        selectedPageIds,
      )
      onChange([...sources, src])
      setShowAtelierPicker(false)
    } catch {
      setLocalError('Impossible de capturer les pages Atelier.')
    } finally {
      setBusyLabel(null)
    }
  }

  const handleRemoveSource = (id: string) => {
    onChange(sources.filter((s) => s.id !== id))
  }

  return (
    <div className="rounded-xl border border-white/10 bg-[#0B0F17]/75">
      {/* En-tête repliable */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.03] disabled:opacity-50"
      >
        <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
          <Paperclip className="h-3.5 w-3.5 text-emerald-400" />
          <span>Démarrer à partir de mon cours</span>
          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
            Éco-Tokens
          </span>
          {sources.length > 0 && (
            <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-200">
              {sources.length} source{sources.length > 1 ? 's' : ''}
            </span>
          )}
        </div>
        {isOpen ? (
          <ChevronUp className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {/* Corps déplié ou si des sources sont déjà attachées */}
      {(isOpen || sources.length > 0) && (
        <div className="space-y-3 border-t border-white/10 px-3.5 py-3">
          {/* 4 boutons rapides */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={disabled || Boolean(busyLabel)}
              onClick={() => {
                setShowTextBox((prev) => !prev)
                setPendingPdf(null)
                setShowAtelierPicker(false)
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                showTextBox
                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                  : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
              }`}
            >
              <Leaf className="h-3.5 w-3.5" />
              + Coller texte / résumé
              <span className="rounded bg-emerald-500/25 px-1 py-0.5 text-[9px] uppercase">
                Éco
              </span>
            </button>

            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => void handlePdfFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={disabled || Boolean(busyLabel)}
              onClick={() => pdfInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#131A26] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/40 hover:text-sky-200"
            >
              <FileText className="h-3.5 w-3.5 text-sky-300" />
              + PDF
            </button>

            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => void handlePhotosSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={disabled || Boolean(busyLabel)}
              onClick={() => photoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#131A26] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/40 hover:text-amber-200"
            >
              <ImagePlus className="h-3.5 w-3.5 text-amber-300" />
              + Photo
            </button>

            <button
              type="button"
              disabled={disabled || Boolean(busyLabel)}
              onClick={() => void handleOpenAtelierPicker()}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                showAtelierPicker
                  ? 'border-violet-400/45 bg-violet-500/20 text-violet-200'
                  : 'border-white/10 bg-[#131A26] text-slate-200 hover:border-violet-400/40 hover:text-violet-200'
              }`}
            >
              <PenTool className="h-3.5 w-3.5 text-violet-300" />
              + Page Atelier
            </button>
          </div>

          {/* Indicateur de chargement local */}
          {busyLabel && (
            <div className="flex items-center gap-2 text-xs text-emerald-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{busyLabel}</span>
            </div>
          )}

          {localError && (
            <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {localError}
            </div>
          )}

          {/* Sous-panneau : Coller texte / résumé */}
          {showTextBox && (
            <div className="space-y-2 rounded-xl border border-emerald-400/25 bg-[#131A26] p-3">
              <input
                type="text"
                value={pastedTitle}
                onChange={(e) => setPastedTitle(e.target.value)}
                placeholder="Nom optionnel (ex. TD 3 Thermodynamique — Ex. 2)"
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
              />
              <textarea
                rows={4}
                value={pastedBody}
                onChange={(e) => setPastedBody(e.target.value)}
                placeholder="Colle ici ton cours, un énoncé de TD, ou un résumé Markdown/LaTeX…"
                className="w-full resize-y rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTextBox(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={!pastedBody.trim()}
                  onClick={handleAddTextSource}
                  className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
                >
                  Ajouter ce texte
                </button>
              </div>
            </div>
          )}

          {/* Sous-panneau : Sélecteur de pages PDF + Mode Éco / Vision */}
          {pendingPdf && (
            <div className="space-y-3 rounded-xl border border-sky-400/30 bg-[#131A26] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-sky-200">
                  {pendingPdf.file.name} ({pendingPdf.totalPages} pages)
                </span>
                <button
                  type="button"
                  onClick={() => setPendingPdf(null)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                <label className="flex items-center gap-1.5">
                  <span>De</span>
                  <input
                    type="number"
                    min={1}
                    max={pendingPdf.totalPages}
                    value={pendingPdf.fromPage}
                    onChange={(e) => {
                      const nextFrom = Math.max(
                        1,
                        Math.min(
                          pendingPdf.totalPages,
                          Number.parseInt(e.target.value, 10) || 1,
                        ),
                      )
                      const nextTo = Math.min(
                        pendingPdf.totalPages,
                        Math.max(
                          nextFrom,
                          Math.min(
                            pendingPdf.toPage,
                            nextFrom + MAX_PDF_PAGES_PER_CALL - 1,
                          ),
                        ),
                      )
                      setPendingPdf({
                        ...pendingPdf,
                        fromPage: nextFrom,
                        toPage: nextTo,
                      })
                    }}
                    className="w-14 rounded-lg border border-white/15 bg-[#0B0F17] px-2 py-1 text-center font-mono text-xs text-slate-100"
                  />
                </label>

                <label className="flex items-center gap-1.5">
                  <span>à</span>
                  <input
                    type="number"
                    min={pendingPdf.fromPage}
                    max={Math.min(
                      pendingPdf.totalPages,
                      pendingPdf.fromPage + MAX_PDF_PAGES_PER_CALL - 1,
                    )}
                    value={pendingPdf.toPage}
                    onChange={(e) => {
                      const maxAllowed = Math.min(
                        pendingPdf.totalPages,
                        pendingPdf.fromPage + MAX_PDF_PAGES_PER_CALL - 1,
                      )
                      const nextTo = Math.max(
                        pendingPdf.fromPage,
                        Math.min(
                          maxAllowed,
                          Number.parseInt(e.target.value, 10) || pendingPdf.fromPage,
                        ),
                      )
                      setPendingPdf({ ...pendingPdf, toPage: nextTo })
                    }}
                    className="w-14 rounded-lg border border-white/15 bg-[#0B0F17] px-2 py-1 text-center font-mono text-xs text-slate-100"
                  />
                </label>
                <span className="text-[11px] text-slate-500">
                  (max {MAX_PDF_PAGES_PER_CALL} pages)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
                <button
                  type="button"
                  onClick={() =>
                    setPendingPdf({ ...pendingPdf, mode: 'text-eco' })
                  }
                  className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    pendingPdf.mode === 'text-eco'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Mode Éco (Texte · 0 Vision)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPendingPdf({ ...pendingPdf, mode: 'vision' })
                  }
                  className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    pendingPdf.mode === 'vision'
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Mode Vision (Schémas)
                </button>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleConfirmPdf()}
                  className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Ajouter les pages {pendingPdf.fromPage}–{pendingPdf.toPage}
                </button>
              </div>
            </div>
          )}

          {/* Sous-panneau : Capture directe de pages Atelier */}
          {showAtelierPicker && (
            <div className="space-y-2.5 rounded-xl border border-violet-400/30 bg-[#131A26] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-violet-200">
                  <FolderOpen className="h-3.5 w-3.5" />
                  Capturer des pages de l&apos;Atelier (max {MAX_ATELIER_PAGES_PER_CALL})
                </span>
                <button
                  type="button"
                  onClick={() => setShowAtelierPicker(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {notebooks.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Aucun cahier Atelier trouvé pour le moment.
                </p>
              ) : (
                <>
                  <select
                    value={selectedNotebookId}
                    onChange={(e) =>
                      void handleSelectNotebookForPicker(e.target.value)
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-400/50 focus:outline-none"
                  >
                    {notebooks.map((nb) => (
                      <option key={nb.id} value={nb.id}>
                        {nb.title}
                      </option>
                    ))}
                  </select>

                  <div className="flex flex-wrap gap-1.5">
                    {notebookPages.map((pg, idx) => {
                      const checked = selectedPageIds.includes(pg.id)
                      return (
                        <button
                          key={pg.id}
                          type="button"
                          onClick={() => toggleAtelierPageId(pg.id)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                            checked
                              ? 'border-violet-400/50 bg-violet-500/20 text-violet-200'
                              : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Page {idx + 1}
                        </button>
                      )
                    })}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={selectedPageIds.length === 0}
                      onClick={() => void handleConfirmAtelierCapture()}
                      className="rounded-lg bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-45"
                    >
                      Capturer ({selectedPageIds.length})
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Pilules des sources attachées */}
          {sources.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {sources.map((src) => (
                  <div
                    key={src.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#131A26] py-1 pr-2 pl-2.5 text-[11px] text-slate-200"
                  >
                    {src.kind === 'text' ? (
                      <BookOpen className="h-3 w-3 text-emerald-400" />
                    ) : src.kind === 'pdf' ? (
                      <FileText className="h-3 w-3 text-sky-300" />
                    ) : src.kind === 'atelier' ? (
                      <PenTool className="h-3 w-3 text-violet-300" />
                    ) : (
                      <ImagePlus className="h-3 w-3 text-amber-300" />
                    )}
                    <span className="max-w-[160px] truncate">{src.name}</span>
                    {src.pageRange && (
                      <span className="font-mono text-[10px] text-slate-400">
                        {src.pageRange}
                      </span>
                    )}
                    <span
                      className={`rounded px-1 py-0.5 text-[9px] font-semibold uppercase ${
                        src.mode === 'text-eco'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-sky-500/15 text-sky-300'
                      }`}
                    >
                      {src.mode === 'text-eco' ? 'Éco' : 'Vision'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSource(src.id)}
                      aria-label={`Retirer ${src.name}`}
                      className="rounded-full p-0.5 text-slate-400 hover:bg-white/10 hover:text-rose-300"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Alerte PDF scanné quasi vide */}
              {sources
                .filter((s) => s.isScannedWarning && pdfFileCache[s.id])
                .map((s) => (
                  <div
                    key={`scan-${s.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200"
                  >
                    <span>
                      « {s.name} » semble être un PDF scanné (peu de texte extrait).
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSwitchScannedPdfToVision(s)}
                      className="rounded-lg border border-amber-300/40 bg-amber-400/20 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-400/30"
                    >
                      Basculer en Mode Vision
                    </button>
                  </div>
                ))}

              {/* Jauge d'estimation de tokens en direct */}
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11px] ${
                  tokenEstimate.level === 'high'
                    ? 'border-amber-400/40 bg-amber-400/10 text-amber-200'
                    : tokenEstimate.level === 'moderate'
                      ? 'border-sky-400/30 bg-sky-500/10 text-sky-200'
                      : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  {tokenEstimate.level === 'high' ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                  ) : (
                    <Leaf className="h-3.5 w-3.5" />
                  )}
                  ~{tokenEstimate.totalTokens.toLocaleString('fr-FR')} tokens ·{' '}
                  <strong>{tokenEstimate.label}</strong>
                </span>
                <span className="text-[10px] opacity-80">
                  Lecture unique → Digest léger réutilisé ensuite
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

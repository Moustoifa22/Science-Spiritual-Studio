import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlignJustify,
  BookMarked,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eraser,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  ImagePlus,
  Loader2,
  Pen,
  Pencil,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  Settings,
  Shield,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import type { ExplorationSession } from '../engine/sessionTypes'
import {
  createNotebook,
  createPage,
  deleteNotebook,
  deletePage,
  initAtelierDb,
  listPages,
  NOTEBOOK_COLORS,
  renameNotebook,
  updatePageContent,
  type AtelierNotebook,
  type AtelierPage,
  type PageBackground,
  type VectorStroke,
} from '../services/atelierDb'
import { analyzeDemonstration, getApiKey } from '../services/geminiService'
import { MathMarkdown } from './MathMarkdown'
import {
  WhiteboardCanvas,
  type WhiteboardBackground,
  type WhiteboardCanvasHandle,
  type WhiteboardHistoryState,
  type WhiteboardTool,
} from './WhiteboardCanvas'

export interface AtelierViewProps {
  activeSession: ExplorationSession | null
  onGoToSettings: () => void
}

interface ImportedImage {
  dataUrl: string
  base64: string
  mimeType: string
  fileName: string
}

interface AnalysisFeedback {
  id: string
  attemptNumber: number
  timestamp: string
  markdown: string
  modelUsed?: string
  source: 'tableau' | 'photo'
}

const PEN_COLORS = [
  { id: 'slate', label: 'Blanc cassé', value: '#F1F5F9' },
  { id: 'emerald', label: 'Émeraude', value: '#34D399' },
  { id: 'amber', label: 'Ambre', value: '#FBBF24' },
  { id: 'cyan', label: 'Cyan', value: '#38BDF8' },
] as const

const PEN_SIZES = [
  { id: 'thin', label: 'Fin', value: 3, dotClass: 'h-1.5 w-1.5' },
  { id: 'medium', label: 'Moyen', value: 6, dotClass: 'h-2.5 w-2.5' },
  { id: 'thick', label: 'Épais', value: 11, dotClass: 'h-3.5 w-3.5' },
] as const

const BACKGROUNDS: Array<{
  id: WhiteboardBackground
  label: string
  icon: typeof Grid2x2
}> = [
  { id: 'dots', label: 'Points', icon: Grid3x3 },
  { id: 'grid', label: 'Grille', icon: Grid2x2 },
  { id: 'lined', label: 'Ligné', icon: AlignJustify },
  { id: 'blank', label: 'Uni', icon: Square },
]

export function AtelierView({
  activeSession,
  onGoToSettings,
}: AtelierViewProps) {
  const whiteboardRef = useRef<WhiteboardCanvasHandle | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Context banner state
  const [isContextExpanded, setIsContextExpanded] = useState(
    () => Boolean(activeSession),
  )
  const [isFreeMode, setIsFreeMode] = useState<boolean>(() => !activeSession)
  const [userNote, setUserNote] = useState('')

  // Dexie Notebooks & Multi-page state
  const [dbReady, setDbReady] = useState(false)
  const [notebooks, setNotebooks] = useState<AtelierNotebook[]>([])
  const [activeNotebookId, setActiveNotebookId] = useState<string>('')
  const [pages, setPages] = useState<AtelierPage[]>([])
  const [activePageId, setActivePageId] = useState<string>('')
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved')

  // Collapsible Notebooks drawer state
  const [isNotebooksOpen, setIsNotebooksOpen] = useState(false)
  const [newNotebookTitle, setNewNotebookTitle] = useState('')
  const [newNotebookColor, setNewNotebookColor] = useState<string>(
    NOTEBOOK_COLORS[0],
  )
  const [renamingNotebookId, setRenamingNotebookId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [confirmDeleteNotebookId, setConfirmDeleteNotebookId] = useState<string | null>(
    null,
  )
  const [confirmDeletePage, setConfirmDeletePage] = useState(false)

  // Pending debounced save refs
  const saveTimerRef = useRef<number | null>(null)
  const pendingSaveRef = useRef<{
    pageId: string
    patch: Partial<Pick<AtelierPage, 'strokes' | 'background'>>
  } | null>(null)

  // Whiteboard tool state
  const [tool, setTool] = useState<WhiteboardTool>('pen')
  const [color, setColor] = useState<string>(PEN_COLORS[0].value)
  const [size, setSize] = useState<number>(PEN_SIZES[1].value)
  const [background, setBackground] = useState<WhiteboardBackground>('dots')
  const [penOnly, setPenOnly] = useState(false)
  const [historyState, setHistoryState] = useState<WhiteboardHistoryState>({
    canUndo: false,
    canRedo: false,
    isEmpty: true,
  })

  // Photo import state
  const [importedImage, setImportedImage] = useState<ImportedImage | null>(null)

  // Vision analysis state
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [feedbacks, setFeedbacks] = useState<AnalysisFeedback[]>([])

  const hasApiKey = Boolean(getApiKey())
  const usingChallenge = Boolean(activeSession) && !isFreeMode

  const activeNotebook =
    notebooks.find((nb) => nb.id === activeNotebookId) ?? null
  const activePageIndex = pages.findIndex((pg) => pg.id === activePageId)
  const activePage = activePageIndex >= 0 ? pages[activePageIndex] : null

  // Flush any pending debounced IndexedDB save immediately
  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const pending = pendingSaveRef.current
    if (!pending) return
    pendingSaveRef.current = null
    await updatePageContent(pending.pageId, pending.patch)
    setSaveState('saved')
  }, [])

  // Schedule a 500ms debounced save to IndexedDB
  const schedulePageSave = useCallback(
    (
      pageId: string,
      patch: Partial<Pick<AtelierPage, 'strokes' | 'background'>>,
    ) => {
      if (!pageId) return

      // Update local pages state immediately so switching pages has fresh data
      setPages((prev) =>
        prev.map((pg) =>
          pg.id === pageId ? { ...pg, ...patch, updatedAt: Date.now() } : pg,
        ),
      )

      const existingPending = pendingSaveRef.current
      if (existingPending && existingPending.pageId === pageId) {
        pendingSaveRef.current = {
          pageId,
          patch: { ...existingPending.patch, ...patch },
        }
      } else {
        // Flush previous page if switching rapidly
        if (existingPending) {
          void updatePageContent(existingPending.pageId, existingPending.patch)
        }
        pendingSaveRef.current = { pageId, patch }
      }

      setSaveState('saving')
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        const toSave = pendingSaveRef.current
        if (!toSave) return
        pendingSaveRef.current = null
        void updatePageContent(toSave.pageId, toSave.patch).then(() => {
          setSaveState('saved')
        })
      }, 500)
    },
    [],
  )

  // Initialize IndexedDB on mount
  useEffect(() => {
    let cancelled = false
    void initAtelierDb().then(({ notebooks: loadedNbs, activeNotebook: firstNb, pages: loadedPages }) => {
      if (cancelled) return
      setNotebooks(loadedNbs)
      setActiveNotebookId(firstNb.id)
      setPages(loadedPages)
      if (loadedPages[0]) {
        setActivePageId(loadedPages[0].id)
        setBackground(loadedPages[0].background)
      }
      setDbReady(true)
    })

    return () => {
      cancelled = true
      void flushPendingSave()
    }
  }, [flushPendingSave])

  // Sync mode when a new activeSession arrives from Explorer
  useEffect(() => {
    if (activeSession) {
      setIsFreeMode(false)
      setIsContextExpanded(true)
    }
  }, [activeSession?.id])

  // Reset delete confirmation when page changes
  useEffect(() => {
    setConfirmDeletePage(false)
  }, [activePageId])

  const handleSelectNotebook = async (notebookId: string) => {
    if (notebookId === activeNotebookId) {
      setIsNotebooksOpen(false)
      return
    }
    await flushPendingSave()
    const nextPages = await listPages(notebookId)
    let ensuredPages = nextPages
    if (ensuredPages.length === 0) {
      const created = await createPage(notebookId, 'dots')
      ensuredPages = [created]
    }
    setActiveNotebookId(notebookId)
    setPages(ensuredPages)
    setActivePageId(ensuredPages[0].id)
    setBackground(ensuredPages[0].background)
    setImportedImage(null)
    setIsNotebooksOpen(false)
  }

  const handleCreateNotebook = async (event: React.FormEvent) => {
    event.preventDefault()
    const title = newNotebookTitle.trim()
    if (!title) return
    await flushPendingSave()
    const { notebook, firstPage } = await createNotebook(title, newNotebookColor)
    setNotebooks((prev) => [...prev, notebook])
    setActiveNotebookId(notebook.id)
    setPages([firstPage])
    setActivePageId(firstPage.id)
    setBackground(firstPage.background)
    setNewNotebookTitle('')
    setIsNotebooksOpen(false)
  }

  const handleConfirmRename = async (id: string) => {
    const cleaned = renameDraft.trim()
    if (!cleaned) {
      setRenamingNotebookId(null)
      return
    }
    await renameNotebook(id, cleaned)
    setNotebooks((prev) =>
      prev.map((nb) => (nb.id === id ? { ...nb, title: cleaned } : nb)),
    )
    setRenamingNotebookId(null)
  }

  const handleDeleteNotebook = async (id: string) => {
    await flushPendingSave()
    const remaining = await deleteNotebook(id)
    setNotebooks(remaining)
    setConfirmDeleteNotebookId(null)
    if (activeNotebookId === id || !remaining.some((nb) => nb.id === activeNotebookId)) {
      const nextNb = remaining[0]
      const nextPages = await listPages(nextNb.id)
      setActiveNotebookId(nextNb.id)
      setPages(nextPages)
      if (nextPages[0]) {
        setActivePageId(nextPages[0].id)
        setBackground(nextPages[0].background)
      }
    }
  }

  const handleSwitchPage = async (targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= pages.length) return
    const target = pages[targetIndex]
    if (!target || target.id === activePageId) return
    await flushPendingSave()
    setActivePageId(target.id)
    setBackground(target.background)
    setImportedImage(null)
  }

  const handleAddPage = async () => {
    if (!activeNotebookId) return
    await flushPendingSave()
    const newPage = await createPage(activeNotebookId, background)
    setPages((prev) => [...prev, newPage])
    setActivePageId(newPage.id)
    setBackground(newPage.background)
    setImportedImage(null)
  }

  const handleDeleteActivePage = async () => {
    if (!activePageId) return
    await flushPendingSave()
    const updatedPages = await deletePage(activePageId)
    setPages(updatedPages)
    setConfirmDeletePage(false)
    if (updatedPages.length > 0) {
      const nextIndex = Math.min(
        Math.max(0, activePageIndex - 1),
        updatedPages.length - 1,
      )
      setActivePageId(updatedPages[nextIndex].id)
      setBackground(updatedPages[nextIndex].background)
    }
  }

  const handleHistoryChange = useCallback((state: WhiteboardHistoryState) => {
    setHistoryState(state)
  }, [])

  const handleStrokesChange = useCallback(
    (nextStrokes: VectorStroke[]) => {
      if (!activePageId) return
      schedulePageSave(activePageId, { strokes: nextStrokes })
    },
    [activePageId, schedulePageSave],
  )

  const handleBackgroundChange = (nextBg: PageBackground) => {
    setBackground(nextBg)
    if (activePageId) {
      schedulePageSave(activePageId, { background: nextBg })
    }
  }

  const handleSelectColor = (nextColor: string) => {
    setColor(nextColor)
    setTool('pen')
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    if (!file.type.startsWith('image/')) {
      setAnalysisError('Veuillez sélectionner un fichier image (PNG, JPG, WebP…).')
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      const commaIndex = dataUrl.indexOf(',')
      if (!dataUrl || commaIndex === -1) {
        setAnalysisError("Impossible de lire l'image sélectionnée.")
        return
      }
      setImportedImage({
        dataUrl,
        base64: dataUrl.slice(commaIndex + 1),
        mimeType: file.type || 'image/jpeg',
        fileName: file.name,
      })
      setAnalysisError(null)
    }
    reader.onerror = () => {
      setAnalysisError("Erreur lors du chargement de l'image.")
    }
    reader.readAsDataURL(file)
  }

  const handleAnalyze = async () => {
    if (isAnalyzing) return
    setAnalysisError(null)

    if (!getApiKey()) {
      setAnalysisError(
        'Aucune clé API Gemini configurée. Rendez-vous dans Paramètres pour activer l’analyse Vision.',
      )
      return
    }

    let imageBase64: string | null = null
    let mimeType = 'image/png'
    let source: 'tableau' | 'photo' = 'tableau'

    if (importedImage) {
      imageBase64 = importedImage.base64
      mimeType = importedImage.mimeType
      source = 'photo'
    } else {
      imageBase64 = whiteboardRef.current?.exportPngBase64() ?? null
      mimeType = 'image/png'
      source = 'tableau'
    }

    if (!imageBase64) {
      setAnalysisError(
        'Le tableau est vide. Écrivez une équation ou un schéma, ou importez une photo de votre brouillon.',
      )
      return
    }

    const challengeContext =
      usingChallenge && activeSession
        ? `Sujet : ${activeSession.title}\nDéfi : ${activeSession.challenge.title}\nÉnoncé :\n${activeSession.challenge.statementMarkdown}`
        : undefined

    setIsAnalyzing(true)
    try {
      const result = await analyzeDemonstration({
        imageBase64,
        mimeType,
        challengeContext,
        userNote: userNote.trim() || undefined,
      })

      if (!result.ok || !result.text) {
        setAnalysisError(result.error || "L'analyse de la démonstration a échoué.")
        return
      }

      const now = new Date()
      const timestamp = now.toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
      })

      setFeedbacks((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          attemptNumber: prev.length + 1,
          timestamp,
          markdown: result.text!,
          modelUsed: result.modelUsed,
          source,
        },
        ...prev,
      ])
    } finally {
      setIsAnalyzing(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-3.5">
      {/* Bandeau clé API manquante */}
      {!hasApiKey && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 p-3.5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <p className="text-amber-200">
              Configurez votre clé API Gemini pour activer l&apos;analyse Vision de vos
              démonstrations manuscrites.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToSettings}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-amber-300/30 bg-amber-400/15 px-3 py-1.5 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-400/25"
          >
            <Settings className="h-3.5 w-3.5" />
            Paramètres
          </button>
        </div>
      )}

      {/* Barre compacte Cahiers & Multi-pages (IndexedDB / Dexie) */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
          {/* Sélecteur de cahier (ouvre le tiroir repliable) */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsNotebooksOpen((prev) => !prev)}
              aria-expanded={isNotebooksOpen}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:border-emerald-400/35"
            >
              <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: activeNotebook?.color ?? '#34D399' }}
              />
              <span className="max-w-[160px] truncate sm:max-w-[220px]">
                {activeNotebook?.title ?? 'Chargement…'}
              </span>
              {isNotebooksOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>

            <span className="hidden text-[11px] text-slate-500 sm:inline">
              {saveState === 'saving' ? 'Sauvegarde…' : 'Enregistré hors-ligne'}
            </span>
          </div>

          {/* Navigateur Multi-pages : ← Page X / N → + Page | Suppr */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center rounded-xl border border-white/10 bg-[#0B0F17] p-0.5">
              <button
                type="button"
                title="Page précédente"
                aria-label="Page précédente"
                disabled={activePageIndex <= 0}
                onClick={() => void handleSwitchPage(activePageIndex - 1)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-2.5 font-mono text-xs text-slate-200">
                Page {activePageIndex >= 0 ? activePageIndex + 1 : 1} /{' '}
                {Math.max(1, pages.length)}
              </span>
              <button
                type="button"
                title="Page suivante"
                aria-label="Page suivante"
                disabled={activePageIndex < 0 || activePageIndex >= pages.length - 1}
                onClick={() => void handleSwitchPage(activePageIndex + 1)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleAddPage()}
              disabled={!dbReady}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-2.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Page</span>
            </button>

            {confirmDeletePage ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleDeleteActivePage()}
                  className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/30"
                >
                  Supprimer
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeletePage(false)}
                  className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
                >
                  Non
                </button>
              </div>
            ) : (
              <button
                type="button"
                title="Supprimer cette page"
                aria-label="Supprimer cette page"
                disabled={!dbReady}
                onClick={() => setConfirmDeletePage(true)}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-[#0B0F17] text-slate-400 transition-colors hover:border-rose-400/30 hover:bg-rose-500/10 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Tiroir repliable de gestion des cahiers */}
        {isNotebooksOpen && (
          <div className="space-y-3 border-t border-white/10 bg-[#0E1420]/70 px-3.5 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {notebooks.map((nb) => {
                const isActive = nb.id === activeNotebookId
                const isRenaming = renamingNotebookId === nb.id
                const isDeleting = confirmDeleteNotebookId === nb.id

                if (isRenaming) {
                  return (
                    <form
                      key={nb.id}
                      onSubmit={(e) => {
                        e.preventDefault()
                        void handleConfirmRename(nb.id)
                      }}
                      className="flex items-center gap-1 rounded-xl border border-emerald-400/40 bg-[#0B0F17] px-2 py-1"
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        autoFocus
                        className="w-32 bg-transparent text-xs text-slate-100 focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Valider le nom"
                        className="rounded p-1 text-emerald-400 hover:bg-white/5"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Annuler"
                        onClick={() => setRenamingNotebookId(null)}
                        className="rounded p-1 text-slate-400 hover:bg-white/5"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </form>
                  )
                }

                return (
                  <div
                    key={nb.id}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition-colors ${
                      isActive
                        ? 'border-emerald-400/40 bg-emerald-500/12 text-emerald-200'
                        : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/20'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectNotebook(nb.id)}
                      className="flex items-center gap-2 font-medium"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: nb.color }}
                      />
                      <span>{nb.title}</span>
                    </button>

                    <button
                      type="button"
                      title="Renommer le cahier"
                      aria-label={`Renommer ${nb.title}`}
                      onClick={() => {
                        setRenamingNotebookId(nb.id)
                        setRenameDraft(nb.title)
                        setConfirmDeleteNotebookId(null)
                      }}
                      className="ml-1 rounded p-1 text-slate-400 hover:bg-white/5 hover:text-slate-100"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>

                    {isDeleting ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteNotebook(nb.id)}
                          className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-500/35"
                        >
                          Oui
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteNotebookId(null)}
                          className="rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-slate-200"
                        >
                          Non
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        title="Supprimer le cahier"
                        aria-label={`Supprimer ${nb.title}`}
                        onClick={() => setConfirmDeleteNotebookId(nb.id)}
                        className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Création d'un nouveau cahier */}
            <form
              onSubmit={(e) => void handleCreateNotebook(e)}
              className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3"
            >
              <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
                {NOTEBOOK_COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Couleur ${swatch}`}
                    onClick={() => setNewNotebookColor(swatch)}
                    className={`flex h-6 w-6 items-center justify-center rounded-lg ${
                      newNotebookColor === swatch
                        ? 'bg-white/10 ring-1 ring-emerald-400/70'
                        : 'hover:bg-white/5'
                    }`}
                  >
                    <span
                      className="h-3.5 w-3.5 rounded-full"
                      style={{ backgroundColor: swatch }}
                    />
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={newNotebookTitle}
                onChange={(e) => setNewNotebookTitle(e.target.value)}
                placeholder="Nouveau cahier (ex. Thermo, RDM, Élec…)"
                className="min-w-[200px] flex-1 rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
              />

              <button
                type="submit"
                disabled={!newNotebookTitle.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                Créer
              </button>
            </form>
          </div>
        )}
      </section>

      {/* Bandeau de contexte repliable (Défi Explorer ou Mode libre) */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <button
            type="button"
            onClick={() => setIsContextExpanded((prev) => !prev)}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <div
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                usingChallenge
                  ? 'border-amber-400/25 bg-amber-400/10 text-amber-300'
                  : 'border-emerald-400/20 bg-emerald-500/10 text-emerald-400'
              }`}
            >
              {usingChallenge ? (
                <BookMarked className="h-3.5 w-3.5" />
              ) : (
                <PenTool className="h-3.5 w-3.5" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-medium tracking-wider text-slate-400 uppercase">
                {usingChallenge ? 'Défi actif — Explorer' : 'Contexte d’analyse Vision'}
              </p>
              <h1 className="truncate text-sm font-semibold text-slate-100">
                {usingChallenge && activeSession
                  ? activeSession.challenge.title
                  : userNote.trim() || 'Mode libre — cliquez pour préciser un contexte optionnel'}
              </h1>
            </div>
            <span className="ml-1 shrink-0 text-slate-400">
              {isContextExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </span>
          </button>

          {activeSession && (
            <button
              type="button"
              onClick={() => setIsFreeMode((prev) => !prev)}
              className="rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-slate-100"
            >
              {usingChallenge ? 'Passer en mode libre' : 'Revenir au défi actif'}
            </button>
          )}
        </div>

        {isContextExpanded && (
          <div className="border-t border-white/10 px-4 py-3">
            {usingChallenge && activeSession ? (
              <div className="space-y-3">
                <MathMarkdown content={activeSession.challenge.statementMarkdown} />
                <input
                  type="text"
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  placeholder="Note optionnelle pour le Mentor (ex. Je doute sur le signe de l'étape 2…)"
                  className="w-full rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
                />
              </div>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label
                  htmlFor="atelier-free-note"
                  className="shrink-0 text-xs font-medium text-slate-400"
                >
                  Contexte optionnel :
                </label>
                <input
                  id="atelier-free-note"
                  type="text"
                  value={userNote}
                  onChange={(e) => setUserNote(e.target.value)}
                  placeholder="Ex. Vérifie mon bilan thermique / ma dérivée / mon schéma électrique…"
                  className="w-full rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
                />
              </div>
            )}
          </div>
        )}
      </section>

      {/* Grille principale : Ardoise (~65%) + Retour du Mentor (~35%) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.85fr)_minmax(320px,1fr)] lg:items-start">
        {/* Colonne gauche : Barre d'outils + Ardoise / Photo */}
        <section className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#131A26]">
          {/* Barre d'outils compacte */}
          <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#0E1420] px-3 py-2.5">
            {/* Couleurs */}
            <div
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1"
              role="group"
              aria-label="Couleurs du stylo"
            >
              {PEN_COLORS.map((swatch) => {
                const isSelected = tool === 'pen' && color === swatch.value
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    title={swatch.label}
                    aria-label={swatch.label}
                    onClick={() => handleSelectColor(swatch.value)}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition-transform ${
                      isSelected
                        ? 'scale-105 bg-white/10 ring-2 ring-emerald-400/70'
                        : 'hover:bg-white/5'
                    }`}
                  >
                    <span
                      className="h-4 w-4 rounded-full border border-white/20"
                      style={{ backgroundColor: swatch.value }}
                    />
                  </button>
                )
              })}
            </div>

            {/* Épaisseurs */}
            <div
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1"
              role="group"
              aria-label="Épaisseur du trait"
            >
              {PEN_SIZES.map((preset) => {
                const isSelected = size === preset.value
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.label}
                    aria-label={`Épaisseur ${preset.label}`}
                    onClick={() => {
                      setSize(preset.value)
                      setTool('pen')
                    }}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                      isSelected
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                    }`}
                  >
                    <span className={`rounded-full bg-current ${preset.dotClass}`} />
                  </button>
                )
              })}
            </div>

            {/* Stylo / Gomme */}
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
              <button
                type="button"
                title="Stylo"
                aria-label="Stylo"
                onClick={() => setTool('pen')}
                className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
                  tool === 'pen'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Pen className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Gomme (efface les traits touchés)"
                aria-label="Gomme"
                onClick={() => setTool('eraser')}
                className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
                  tool === 'eraser'
                    ? 'bg-amber-400/20 text-amber-300'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Eraser className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Gomme</span>
              </button>
            </div>

            {/* Undo / Redo / Effacer */}
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
              <button
                type="button"
                title="Annuler"
                aria-label="Annuler"
                disabled={!historyState.canUndo || Boolean(importedImage)}
                onClick={() => whiteboardRef.current?.undo()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Rétablir"
                aria-label="Rétablir"
                disabled={!historyState.canRedo || Boolean(importedImage)}
                onClick={() => whiteboardRef.current?.redo()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Effacer tout"
                aria-label="Effacer tout"
                disabled={historyState.isEmpty || Boolean(importedImage)}
                onClick={() => whiteboardRef.current?.clear()}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Fond : Points / Grille / Ligné / Uni */}
            <div
              className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1"
              role="group"
              aria-label="Fond du tableau"
            >
              {BACKGROUNDS.map((bg) => {
                const Icon = bg.icon
                const isSelected = background === bg.id
                return (
                  <button
                    key={bg.id}
                    type="button"
                    title={`Fond ${bg.label}`}
                    aria-label={`Fond ${bg.label}`}
                    onClick={() => handleBackgroundChange(bg.id)}
                    className={`flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
                      isSelected
                        ? 'bg-white/10 text-slate-100'
                        : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">{bg.label}</span>
                  </button>
                )
              })}
            </div>

            {/* Toggle Mode Stylet seul (1 doigt = pan, stylet = écriture) */}
            <button
              type="button"
              onClick={() => setPenOnly((prev) => !prev)}
              aria-pressed={penOnly}
              title="Stylet seul : le stylet écrit, 1 doigt déplace la feuille"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
                penOnly
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/20'
              }`}
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Stylet seul</span>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  penOnly ? 'bg-emerald-400' : 'bg-slate-600'
                }`}
              />
            </button>

            {/* Bouton Importer photo */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:text-amber-200 sm:ml-auto"
            >
              <ImagePlus className="h-3.5 w-3.5 text-amber-300" />
              <span>Importer photo</span>
            </button>
          </div>

          {/* Zone d'ardoise ou aperçu photo */}
          <div className="relative h-[420px] sm:h-[500px] lg:h-[560px]">
            {/* On garde le canvas monté (caché si photo) pour ne jamais perdre les traits */}
            <div className={importedImage ? 'hidden' : 'h-full w-full'}>
              {activePage ? (
                <WhiteboardCanvas
                  ref={whiteboardRef}
                  pageId={activePage.id}
                  initialStrokes={activePage.strokes}
                  tool={tool}
                  color={color}
                  size={size}
                  background={background}
                  penOnly={penOnly}
                  onHistoryChange={handleHistoryChange}
                  onStrokesChange={handleStrokesChange}
                  className="rounded-none"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#0B0F17] text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
                  Ouverture du cahier…
                </div>
              )}
            </div>

            {importedImage && (
              <div className="flex h-full w-full flex-col bg-[#0B0F17] p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="truncate text-xs text-slate-400">
                    Photo importée :{' '}
                    <span className="font-medium text-slate-200">
                      {importedImage.fileName}
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setImportedImage(null)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-[#131A26] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-400/35 hover:text-emerald-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Revenir au tableau
                  </button>
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black/40 p-2">
                  <img
                    src={importedImage.dataUrl}
                    alt="Aperçu du brouillon importé"
                    className="max-h-full max-w-full rounded-lg object-contain"
                  />
                </div>
              </div>
            )}

            {/* Indicateur discret en bas du tableau si vide */}
            {!importedImage && activePage && historyState.isEmpty && (
              <div className="pointer-events-none absolute inset-x-0 bottom-12 flex justify-center px-4 sm:bottom-4">
                <span className="rounded-full border border-white/10 bg-[#0B0F17]/85 px-3.5 py-1.5 text-center text-xs text-slate-400 backdrop-blur-sm">
                  {penOnly
                    ? 'Stylet seul : écrivez au stylet · 1 doigt déplace · 2 doigts zooment'
                    : 'Écrivez au stylet ou à la souris · 2 doigts ou Ctrl+Molette pour zoomer · Espace+Glisser pour déplacer'}
                </span>
              </div>
            )}
          </div>

          {/* Barre d'action inférieure */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#0E1420] px-4 py-3">
            <p className="text-xs text-slate-400">
              {importedImage
                ? 'Source active : photo importée'
                : 'Source active : page complète (export PNG indépendant du zoom)'}
            </p>

            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => void handleAnalyze()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analyse en cours…
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Analyser ma démo
                </>
              )}
            </button>
          </div>
        </section>

        {/* Colonne droite : Panneau Retour du Mentor */}
        <section className="flex flex-col rounded-2xl border border-white/10 bg-[#131A26] p-4 sm:p-5 lg:max-h-[680px]">
          <div className="mb-4 flex items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/20 bg-emerald-500/10 text-emerald-400">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[11px] font-medium tracking-wider text-emerald-400 uppercase">
                  Gemini Vision
                </p>
                <h2 className="text-base font-semibold text-slate-100">
                  Retour du Mentor
                </h2>
              </div>
            </div>

            {feedbacks.length > 0 && (
              <button
                type="button"
                onClick={() => setFeedbacks([])}
                className="text-xs text-slate-400 transition-colors hover:text-slate-200"
              >
                Effacer l&apos;historique
              </button>
            )}
          </div>

          {analysisError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3.5 text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{analysisError}</span>
            </div>
          )}

          {isAnalyzing && (
            <div
              role="status"
              className="mb-4 flex items-center gap-3 rounded-xl border border-emerald-400/25 bg-emerald-500/8 p-4"
            >
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-emerald-400" />
              <div className="text-xs">
                <p className="font-medium text-emerald-200">
                  Le Mentor lit votre feuille…
                </p>
                <p className="text-slate-400">
                  Déchiffrage des équations et vérification des étapes.
                </p>
              </div>
            </div>
          )}

          <div className="flex-1 space-y-4 overflow-y-auto pr-1">
            {feedbacks.length === 0 && !isAnalyzing ? (
              <div className="rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/50 p-5 text-center">
                <p className="text-sm font-medium text-slate-200">
                  Prêt pour votre première tentative
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                  Posez vos équations sur le tableau (ou importez une photo de votre
                  feuille), puis cliquez sur{' '}
                  <strong className="text-emerald-300">Analyser ma démo</strong>. Le
                  Mentor validera ce qui est juste et vous guidera sur la prochaine
                  étape.
                </p>
              </div>
            ) : (
              feedbacks.map((item) => (
                <article
                  key={item.id}
                  className="rounded-xl border border-white/10 bg-[#0B0F17]/80 p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                        Tentative #{item.attemptNumber}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {item.timestamp} ·{' '}
                        {item.source === 'photo' ? 'Photo' : 'Tableau'}
                      </span>
                    </div>
                    {item.modelUsed && (
                      <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                        {item.modelUsed}
                      </span>
                    )}
                  </div>

                  <MathMarkdown content={item.markdown} className="text-sm" />
                </article>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

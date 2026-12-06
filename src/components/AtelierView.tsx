import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AlignJustify,
  ArrowLeft,
  ArrowUpRight,
  Axis3d,
  BookMarked,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  ClipboardPaste,
  Copy,
  DraftingCompass,
  Eraser,
  Eye,
  EyeOff,
  FileDown,
  FilePlus2,
  FileUp,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  Highlighter,
  ImagePlus,
  Lasso,
  LayoutGrid,
  Lightbulb,
  Link2,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  PanelLeft,
  Pen,
  Pencil,
  PenTool,
  Pin,
  Plus,
  Radio,
  Redo2,
  Ruler,
  Scissors,
  Send,
  Settings,
  Shapes,
  Shield,
  Sigma,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { useLiveMentor } from '../context/LiveMentorContext'
import { compressImageToDataUrl } from '../engine/geometryTools'
import type {
  AtelierRecallFeedback,
  CognitiveJourney,
  CognitiveStep,
  ExplorationSession,
} from '../engine/sessionTypes'
import { renderAtelierPageToDataUrl } from '../utils/canvasRenderer'
import {
  renderLatexBlockToPng,
  renderScientificStampToPng,
  SCIENTIFIC_STAMPS,
  type ScientificStampId,
} from '../utils/scientificStamps'
import {
  appendPdfPagesToNotebook,
  createNotebook,
  createNotebookFromPdf,
  createPage,
  deleteNotebook,
  deletePage,
  duplicatePage,
  exportAtelierBackup,
  importAtelierBackup,
  initAtelierDb,
  listNotebooks,
  listPages,
  NOTEBOOK_COLORS,
  renameNotebook,
  reorderPages,
  updatePageContent,
  type AtelierNotebook,
  type AtelierPage,
  type CanvasImage,
  type PageBackground,
  type PaperColor,
  type ShapeKind,
  type VectorStroke,
} from '../services/atelierDb'
import {
  analyzeDemonstration,
  callGemini,
  evaluateActiveRecallSheet,
  getApiKey,
  type VisionActionMode,
} from '../services/geminiService'
import {
  exportPagesToImages,
  exportPagesToPdf,
  importPdfToPages,
} from '../services/pdfService'
import { ColorSlotsControl, loadSavedPalette, persistPalette, StrokeSizeControl } from './AtelierColorPalette'
import { FullscreenSplitPane } from './FullscreenSplitPane'
import { MathMarkdown } from './MathMarkdown'
import { NumWorksCalculator } from './NumWorksCalculator'
import { PageThumbnailsModal } from './PageThumbnailsModal'
import { PythonLabDrawer } from './PythonLabDrawer'
import {
  PAPER_THEMES,
  WhiteboardCanvas,
  type EraserMode,
  type LassoAiAction,
  type StylusButtonAction,
  type WhiteboardBackground,
  type WhiteboardCanvasHandle,
  type WhiteboardHistoryState,
  type WhiteboardTool,
} from './WhiteboardCanvas'

export interface AtelierViewProps {
  activeSession: ExplorationSession | null
  targetPage?: { notebookId: string; pageId: string } | null
  initialBlankSheetNonce?: number
  focusedQuestion?: string | null
  onUpdateSession?: (session: ExplorationSession) => void
  onBackToExplore?: () => void
  isFullscreen: boolean
  onToggleFullscreen: (next?: boolean) => void
  onGoToSettings: () => void
}

interface AnalysisFeedback {
  id: string
  attemptNumber: number
  timestamp: string
  markdown: string
  modelUsed?: string
  source: 'tableau' | 'photo' | 'lasso'
  actionMode: VisionActionMode
}

interface AtelierChatMessage {
  id: string
  role: 'user' | 'model'
  text: string
  withSheet?: boolean
  timestamp: string
}

const PEN_SIZE_PRESETS = [1, 2, 3, 4, 6, 8, 10] as const
const HIGHLIGHTER_SIZE_PRESETS = [8, 12, 16, 20, 28, 36] as const

const SHAPE_OPTIONS: Array<{
  id: ShapeKind
  label: string
  icon: typeof Minus
}> = [
  { id: 'line', label: 'Ligne', icon: Minus },
  { id: 'arrow', label: 'Flèche', icon: ArrowUpRight },
  { id: 'rect', label: 'Rectangle', icon: Square },
  { id: 'circle', label: 'Cercle', icon: Circle },
  { id: 'axes', label: 'Repère (O,x,y)', icon: Axis3d },
]

const BACKGROUNDS: Array<{
  id: WhiteboardBackground
  label: string
  icon: typeof Grid2x2
}> = [
  { id: 'dots', label: 'Points', icon: Grid3x3 },
  { id: 'grid', label: 'Grille', icon: Grid2x2 },
  { id: 'lined', label: 'Ligné', icon: AlignJustify },
  { id: 'blank', label: 'Vierge', icon: Square },
]

const PAPER_COLOR_OPTIONS: readonly PaperColor[] = [
  'white',
  'cream',
  'slate',
  'dark',
]

const ACTION_BADGE_LABELS: Record<VisionActionMode, string> = {
  full: 'Analyse complète',
  verify: 'Lasso · Vérification',
  explain: 'Lasso · Explication',
  latex: 'Lasso · LaTeX',
}

function extractLatexForCopy(markdown: string): string {
  const codeMatch = markdown.match(/```(?:latex|tex)?\s*([\s\S]*?)```/i)
  if (codeMatch?.[1]) {
    return codeMatch[1].trim()
  }
  const blockMath = markdown.match(/\$\$([\s\S]*?)\$\$/)
  if (blockMath?.[1]) {
    return blockMath[1].trim()
  }
  return markdown.trim()
}

export function AtelierView({
  activeSession,
  targetPage,
  initialBlankSheetNonce,
  focusedQuestion,
  onUpdateSession,
  onBackToExplore,
  isFullscreen,
  onToggleFullscreen,
  onGoToSettings,
}: AtelierViewProps) {
  const whiteboardRef = useRef<WhiteboardCanvasHandle | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const pdfInputRef = useRef<HTMLInputElement | null>(null)
  const backupInputRef = useRef<HTMLInputElement | null>(null)
  const pdfImportTargetRef = useRef<'new-notebook' | 'append-active'>('new-notebook')
  const paperMenuRef = useRef<HTMLDivElement | null>(null)
  const shapeMenuRef = useRef<HTMLDivElement | null>(null)
  const eraserMenuRef = useRef<HTMLDivElement | null>(null)
  const pdfMenuRef = useRef<HTMLDivElement | null>(null)
  const stampMenuRef = useRef<HTMLDivElement | null>(null)

  // Context banner state
  const [isContextExpanded, setIsContextExpanded] = useState(
    () => Boolean(activeSession),
  )
  const [isFreeMode, setIsFreeMode] = useState<boolean>(() => !activeSession)
  const [userNote, setUserNote] = useState('')

  // Sprint 12 — Double Codage & Mode Feuille Blanche (Rappel Actif)
  const [missionTab, setMissionTab] = useState<'schema' | 'demo'>(() =>
    activeSession?.visualChallenge ? 'schema' : 'demo',
  )
  const [isBlankSheetMode, setIsBlankSheetMode] = useState(false)
  const [isFullscreenMissionOpen, setIsFullscreenMissionOpen] = useState(false)
  const [isEvaluatingRecall, setIsEvaluatingRecall] = useState(false)
  const [recallError, setRecallError] = useState<string | null>(null)
  const [latestRecallFeedback, setLatestRecallFeedback] =
    useState<AtelierRecallFeedback | null>(
      () => activeSession?.cognitiveJourney?.atelierRecall?.lastFeedback ?? null,
    )

  // Popovers & fullscreen UI
  const [isFloatingToolbarCollapsed, setIsFloatingToolbarCollapsed] = useState(false)
  const [isMentorDrawerOpen, setIsMentorDrawerOpen] = useState(false)
  const [isPythonLabOpen, setIsPythonLabOpen] = useState(false)
  const [isNumWorksOpen, setIsNumWorksOpen] = useState(false)
  const [isShapeMenuOpen, setIsShapeMenuOpen] = useState(false)
  const [isEraserMenuOpen, setIsEraserMenuOpen] = useState(false)
  const [isPaperMenuOpen, setIsPaperMenuOpen] = useState(false)
  const [isPdfMenuOpen, setIsPdfMenuOpen] = useState(false)
  const [isStampMenuOpen, setIsStampMenuOpen] = useState(false)
  const [customLatexInput, setCustomLatexInput] = useState('')
  const [isPinningLatex, setIsPinningLatex] = useState(false)
  const [pinnedFeedbackId, setPinnedFeedbackId] = useState<string | null>(null)
  const [isThumbnailsOpen, setIsThumbnailsOpen] = useState(false)
  const [pdfStatus, setPdfStatus] = useState<string | null>(null)
  const [backupNotice, setBackupNotice] = useState<{
    ok: boolean
    message: string
  } | null>(null)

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
    patch: Partial<
      Pick<AtelierPage, 'strokes' | 'images' | 'background' | 'paperColor'>
    >
  } | null>(null)

  // Whiteboard tool state (4 customizable slots per tool + separate numeric sizes)
  const [tool, setTool] = useState<WhiteboardTool>('pen')
  const [background, setBackground] = useState<WhiteboardBackground>('dots')
  const [paperColor, setPaperColor] = useState<PaperColor>('dark')

  const [penSlots, setPenSlots] = useState<[string, string, string, string]>(() =>
    loadSavedPalette('pen', true),
  )
  const [penSlotIndex, setPenSlotIndex] = useState(0)

  const [highlighterSlots, setHighlighterSlots] = useState<
    [string, string, string, string]
  >(() => loadSavedPalette('highlighter', true))
  const [highlighterSlotIndex, setHighlighterSlotIndex] = useState(0)

  const [penSize, setPenSize] = useState<number>(3)
  const [highlighterSize, setHighlighterSize] = useState<number>(16)

  const [shapeType, setShapeType] = useState<ShapeKind>('line')
  const [eraserMode, setEraserMode] = useState<EraserMode>(() => {
    try {
      return localStorage.getItem('atelier_eraser_mode') === 'partial'
        ? 'partial'
        : 'stroke'
    } catch {
      return 'stroke'
    }
  })
  const [stylusButtonAction, setStylusButtonAction] =
    useState<StylusButtonAction>(() => {
      try {
        return localStorage.getItem('atelier_stylus_button_action') === 'lasso'
          ? 'lasso'
          : 'eraser'
      } catch {
        return 'eraser'
      }
    })
  const [penOnly, setPenOnly] = useState(true)
  const [showRuler, setShowRuler] = useState(false)
  const [showProtractor, setShowProtractor] = useState(false)
  const [historyState, setHistoryState] = useState<WhiteboardHistoryState>({
    canUndo: false,
    canRedo: false,
    isEmpty: true,
  })

  // Internal Atelier clipboard (works across pages & notebooks!)
  const [clipboardStrokes, setClipboardStrokes] = useState<VectorStroke[]>([])
  const [copyToast, setCopyToast] = useState(false)

  // Vision analysis state
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [feedbacks, setFeedbacks] = useState<AnalysisFeedback[]>([])
  const [copiedFeedbackId, setCopiedFeedbackId] = useState<string | null>(null)

  // Mentor text chat state (for silent train/library use + keyboard voice dictation)
  const [mentorChatMessages, setMentorChatMessages] = useState<AtelierChatMessage[]>([])
  const [mentorChatInput, setMentorChatInput] = useState('')
  const [attachSheetToChat, setAttachSheetToChat] = useState(true)
  const [isSendingMentorChat, setIsSendingMentorChat] = useState(false)
  const mentorChatEndRef = useRef<HTMLDivElement | null>(null)

  const hasApiKey = Boolean(getApiKey())
  const usingChallenge = Boolean(activeSession) && !isFreeMode
  const {
    status: liveStatus,
    openDock: openLiveDock,
    openFeynmanChallenge,
    registerCanvasSnapshotProvider,
    notifyCanvasUpdated,
  } = useLiveMentor()
  const isLiveActive = liveStatus === 'connected' || liveStatus === 'connecting'
  const isHighlighterTool = tool === 'highlighter'
  const activeColor = isHighlighterTool
    ? highlighterSlots[highlighterSlotIndex]
    : penSlots[penSlotIndex]
  const activeSize = isHighlighterTool ? highlighterSize : penSize

  const activeNotebook =
    notebooks.find((nb) => nb.id === activeNotebookId) ?? null
  const activePageIndex = pages.findIndex((pg) => pg.id === activePageId)
  const activePage = activePageIndex >= 0 ? pages[activePageIndex] : null

  // Close popovers on outside click
  useEffect(() => {
    if (
      !isPaperMenuOpen &&
      !isShapeMenuOpen &&
      !isEraserMenuOpen &&
      !isPdfMenuOpen &&
      !isStampMenuOpen
    ) {
      return
    }
    const handleOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (isPaperMenuOpen && paperMenuRef.current && !paperMenuRef.current.contains(target)) {
        setIsPaperMenuOpen(false)
      }
      if (isShapeMenuOpen && shapeMenuRef.current && !shapeMenuRef.current.contains(target)) {
        setIsShapeMenuOpen(false)
      }
      if (isEraserMenuOpen && eraserMenuRef.current && !eraserMenuRef.current.contains(target)) {
        setIsEraserMenuOpen(false)
      }
      if (isPdfMenuOpen && pdfMenuRef.current && !pdfMenuRef.current.contains(target)) {
        setIsPdfMenuOpen(false)
      }
      if (isStampMenuOpen && stampMenuRef.current && !stampMenuRef.current.contains(target)) {
        setIsStampMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', handleOutside)
    return () => window.removeEventListener('pointerdown', handleOutside)
  }, [isPaperMenuOpen, isShapeMenuOpen, isEraserMenuOpen, isPdfMenuOpen, isStampMenuOpen])

  const toggleFullscreenWithBrowser = useCallback(
    (forceNext?: boolean) => {
      const next = forceNext !== undefined ? forceNext : !isFullscreen
      onToggleFullscreen(next)
      setIsShapeMenuOpen(false)
      setIsEraserMenuOpen(false)
      setIsPaperMenuOpen(false)
      try {
        if (next && !document.fullscreenElement) {
          void document.documentElement.requestFullscreen?.()
        } else if (!next && document.fullscreenElement) {
          void document.exitFullscreen?.()
        }
      } catch {
        // Silent ignore on browsers where Fullscreen API is unavailable
      }
    },
    [isFullscreen, onToggleFullscreen],
  )

  // Keyboard shortcuts: 'F' toggles fullscreen, 'Escape' exits
  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditable(event.target)) return
      if (
        (event.key === 'f' || event.key === 'F') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault()
        toggleFullscreenWithBrowser()
      } else if (event.key === 'Escape' && isFullscreen) {
        toggleFullscreenWithBrowser(false)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isFullscreen, toggleFullscreenWithBrowser])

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
      patch: Partial<
        Pick<AtelierPage, 'strokes' | 'images' | 'background' | 'paperColor'>
      >,
    ) => {
      if (!pageId) return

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

  const syncPageAppearance = useCallback((page: AtelierPage) => {
    setBackground(page.background)
    setPaperColor(page.paperColor ?? 'dark')
  }, [])

  // Initialize IndexedDB on mount
  useEffect(() => {
    let cancelled = false
    void initAtelierDb().then(
      ({ notebooks: loadedNbs, activeNotebook: firstNb, pages: loadedPages }) => {
        if (cancelled) return
        setNotebooks(loadedNbs)
        setActiveNotebookId(firstNb.id)
        setPages(loadedPages)
        if (loadedPages[0]) {
          setActivePageId(loadedPages[0].id)
          syncPageAppearance(loadedPages[0])
        }
        setDbReady(true)
      },
    )

    return () => {
      cancelled = true
      void flushPendingSave()
    }
  }, [flushPendingSave, syncPageAppearance])

  // Sync mode when a new activeSession arrives from Explorer
  useEffect(() => {
    if (activeSession) {
      setIsFreeMode(false)
      setIsContextExpanded(true)
      setMissionTab(activeSession.visualChallenge ? 'schema' : 'demo')
      setIsBlankSheetMode(false)
      setRecallError(null)
      setLatestRecallFeedback(
        activeSession.cognitiveJourney?.atelierRecall?.lastFeedback ?? null,
      )
    } else {
      setLatestRecallFeedback(null)
      setIsBlankSheetMode(false)
    }
  }, [activeSession?.id])

  // Activate Blank Sheet mode when launched from SM-2 Micro-review
  useEffect(() => {
    if (initialBlankSheetNonce && initialBlankSheetNonce > 0 && activeSession) {
      setIsFreeMode(false)
      setIsBlankSheetMode(true)
      setIsContextExpanded(true)
    }
  }, [initialBlankSheetNonce, activeSession?.id])

  // Pre-fill Vision note when launched from a specific professor question
  useEffect(() => {
    if (focusedQuestion?.trim()) {
      setIsFreeMode(false)
      setIsBlankSheetMode(false)
      setIsContextExpanded(true)
      setUserNote(`Question du cours : ${focusedQuestion.trim()}`)
    }
  }, [focusedQuestion])

  // Auto-open linked notebook & page when navigating from Explorer / Library
  useEffect(() => {
    if (!dbReady || !targetPage) return
    let cancelled = false
    void (async () => {
      await flushPendingSave()
      const [allNbs, targetPages] = await Promise.all([
        listNotebooks(),
        listPages(targetPage.notebookId),
      ])
      if (cancelled) return
      const nbExists = allNbs.some((nb) => nb.id === targetPage.notebookId)
      if (!nbExists || targetPages.length === 0) return
      const matchedPage =
        targetPages.find((pg) => pg.id === targetPage.pageId) ?? targetPages[0]
      setNotebooks(allNbs)
      setActiveNotebookId(targetPage.notebookId)
      setPages(targetPages)
      setActivePageId(matchedPage.id)
      syncPageAppearance(matchedPage)
    })()

    return () => {
      cancelled = true
    }
  }, [dbReady, targetPage?.notebookId, targetPage?.pageId, flushPendingSave, syncPageAppearance])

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
      const created = await createPage(notebookId, 'dots', paperColor)
      ensuredPages = [created]
    }
    setActiveNotebookId(notebookId)
    setPages(ensuredPages)
    setActivePageId(ensuredPages[0].id)
    syncPageAppearance(ensuredPages[0])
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
    syncPageAppearance(firstPage)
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
        syncPageAppearance(nextPages[0])
      }
    }
  }

  const handleSwitchPage = async (targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= pages.length) return
    const target = pages[targetIndex]
    if (!target || target.id === activePageId) return
    await flushPendingSave()
    setActivePageId(target.id)
    syncPageAppearance(target)
  }

  const handleAddPage = async () => {
    if (!activeNotebookId) return
    await flushPendingSave()
    const newPage = await createPage(activeNotebookId, background, paperColor)
    setPages((prev) => [...prev, newPage])
    setActivePageId(newPage.id)
    syncPageAppearance(newPage)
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
      syncPageAppearance(updatedPages[nextIndex])
    }
  }

  const handleSelectPageById = async (pageId: string) => {
    const target = pages.find((pg) => pg.id === pageId)
    if (!target || target.id === activePageId) return
    await flushPendingSave()
    setActivePageId(target.id)
    syncPageAppearance(target)
  }

  const handleOpenNotebookPage = async (notebookId: string, pageId: string) => {
    await flushPendingSave()
    if (notebookId === activeNotebookId) {
      await handleSelectPageById(pageId)
      return
    }
    const nextPages = await listPages(notebookId)
    if (nextPages.length === 0) return
    const target = nextPages.find((pg) => pg.id === pageId) ?? nextPages[0]
    setActiveNotebookId(notebookId)
    setPages(nextPages)
    setActivePageId(target.id)
    syncPageAppearance(target)
  }

  const handleDuplicatePageById = async (pageId: string) => {
    await flushPendingSave()
    const result = await duplicatePage(pageId)
    if (!result) return
    setPages(result.pages)
    const created = result.pages.find((pg) => pg.id === result.duplicatedPageId)
    if (created) {
      setActivePageId(created.id)
      syncPageAppearance(created)
    }
  }

  const handleReorderPages = async (orderedIds: string[]) => {
    if (!activeNotebookId) return
    await flushPendingSave()
    const updated = await reorderPages(activeNotebookId, orderedIds)
    setPages(updated)
  }

  const handleDeletePageById = async (pageId: string) => {
    await flushPendingSave()
    const prevIdx = pages.findIndex((pg) => pg.id === pageId)
    const updatedPages = await deletePage(pageId)
    setPages(updatedPages)
    if (pageId === activePageId && updatedPages.length > 0) {
      const nextIndex = Math.min(Math.max(0, prevIdx - 1), updatedPages.length - 1)
      setActivePageId(updatedPages[nextIndex].id)
      syncPageAppearance(updatedPages[nextIndex])
    }
  }

  const handleExportAtelierBackup = async () => {
    setBackupNotice(null)
    try {
      await flushPendingSave()
      const { notebookCount, pageCount } = await exportAtelierBackup()
      setBackupNotice({
        ok: true,
        message: `Sauvegarde exportée : ${notebookCount} cahier${notebookCount > 1 ? 's' : ''} (${pageCount} page${pageCount > 1 ? 's' : ''}).`,
      })
    } catch {
      setBackupNotice({
        ok: false,
        message: 'Impossible d’exporter la sauvegarde des cahiers.',
      })
    }
  }

  const handleImportAtelierBackup = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBackupNotice(null)
    try {
      await flushPendingSave()
      const text = await file.text()
      const result = await importAtelierBackup(text)
      if (!result.ok) {
        setBackupNotice({
          ok: false,
          message: result.error || 'Échec de la restauration.',
        })
        return
      }
      const reloadedNotebooks = await listNotebooks()
      setNotebooks(reloadedNotebooks)
      if (activeNotebookId) {
        const reloadedPages = await listPages(activeNotebookId)
        if (reloadedPages.length > 0) {
          setPages(reloadedPages)
          if (!reloadedPages.some((p) => p.id === activePageId)) {
            setActivePageId(reloadedPages[0].id)
            syncPageAppearance(reloadedPages[0])
          }
        }
      }
      setBackupNotice({
        ok: true,
        message: `Restauration réussie : ${result.notebooksImported} cahier${result.notebooksImported > 1 ? 's' : ''} et ${result.pagesImported} page${result.pagesImported > 1 ? 's' : ''} importés.`,
      })
    } catch {
      setBackupNotice({
        ok: false,
        message: 'Impossible de lire le fichier de sauvegarde sélectionné.',
      })
    }
  }

  const handleHistoryChange = useCallback((state: WhiteboardHistoryState) => {
    setHistoryState(state)
  }, [])

  const handleStrokesChange = useCallback(
    (nextStrokes: VectorStroke[]) => {
      if (!activePageId) return
      schedulePageSave(activePageId, { strokes: nextStrokes })
      notifyCanvasUpdated()
    },
    [activePageId, notifyCanvasUpdated, schedulePageSave],
  )

  const activePageRef = useRef<AtelierPage | null>(null)
  useEffect(() => {
    activePageRef.current = activePage
  }, [activePage])

  // Register lightweight JPEG (max 1024px, q 0.7) canvas snapshot provider for Live Mentor
  useEffect(() => {
    registerCanvasSnapshotProvider(async () => {
      const page = activePageRef.current
      if (!page) return null
      const liveStrokes = whiteboardRef.current?.getStrokes() ?? page.strokes
      const rendered = await renderAtelierPageToDataUrl(
        {
          ...page,
          strokes: liveStrokes,
          background,
          paperColor,
        },
        {
          format: 'jpeg',
          maxDimension: 1024,
          targetScale: 1.5,
          jpegQuality: 0.7,
        },
      )
      return rendered.dataUrl
    })
    return () => registerCanvasSnapshotProvider(null)
  }, [background, paperColor, registerCanvasSnapshotProvider])

  const handleImagesChange = useCallback(
    (nextImages: CanvasImage[]) => {
      if (!activePageId) return
      schedulePageSave(activePageId, { images: nextImages })
    },
    [activePageId, schedulePageSave],
  )

  const insertImageBlobOnCanvas = useCallback(async (blob: Blob) => {
    try {
      const compressed = await compressImageToDataUrl(blob, 1600)
      setTool('lasso')
      whiteboardRef.current?.insertImage(compressed)
      setAnalysisError(null)
    } catch (err) {
      console.error('[Tafakkur Lab] Erreur import image:', err)
      setAnalysisError(
        "Format d'image non supporté par le navigateur (ex. HEIC). Essayez une image JPG, PNG ou WebP.",
      )
    }
  }, [])

  // Support Ctrl+V image paste directly onto the active sheet
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile()
          if (blob) {
            event.preventDefault()
            void insertImageBlobOnCanvas(blob)
            return
          }
        }
      }
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [insertImageBlobOnCanvas])

  const handleBackgroundChange = (nextBg: PageBackground) => {
    setBackground(nextBg)
    if (activePageId) {
      schedulePageSave(activePageId, { background: nextBg })
    }
  }

  const handlePaperColorChange = (nextPaper: PaperColor) => {
    setPaperColor(nextPaper)
    if (activePageId) {
      schedulePageSave(activePageId, { paperColor: nextPaper })
    }
    // Auto-adapt default black/white ink on slot 0 so writing stays immediately legible
    const nextIsDark = PAPER_THEMES[nextPaper].isDark
    setPenSlots((prev) => {
      const first = prev[0].toUpperCase()
      if (!nextIsDark && (first === '#F8FAFC' || first === '#FFFFFF' || first === '#F1F5F9')) {
        const updated: [string, string, string, string] = ['#111827', prev[1], prev[2], prev[3]]
        persistPalette('pen', updated)
        return updated
      }
      if (nextIsDark && (first === '#111827' || first === '#000000' || first === '#0F172A')) {
        const updated: [string, string, string, string] = ['#F8FAFC', prev[1], prev[2], prev[3]]
        persistPalette('pen', updated)
        return updated
      }
      return prev
    })
  }

  const handleSelectColorSlot = (index: number) => {
    if (isHighlighterTool) {
      setHighlighterSlotIndex(index)
    } else {
      setPenSlotIndex(index)
      if (tool !== 'shape') {
        setTool('pen')
      }
    }
  }

  const handleUpdateColorSlot = (index: number, hexColor: string) => {
    if (isHighlighterTool) {
      setHighlighterSlots((prev) => {
        const next = [...prev] as [string, string, string, string]
        next[index] = hexColor
        persistPalette('highlighter', next)
        return next
      })
    } else {
      setPenSlots((prev) => {
        const next = [...prev] as [string, string, string, string]
        next[index] = hexColor
        persistPalette('pen', next)
        return next
      })
    }
  }

  const handleCopySelection = useCallback((strokes: VectorStroke[]) => {
    setClipboardStrokes(strokes)
    setCopyToast(true)
    window.setTimeout(() => setCopyToast(false), 1800)
  }, [])

  const handlePasteClipboard = async () => {
    setAnalysisError(null)
    // 1. Si le presse-papiers interne de l'Atelier contient des traits copiés au Lasso
    if (clipboardStrokes.length > 0) {
      setTool('lasso')
      whiteboardRef.current?.pasteStrokes(clipboardStrokes)
      return
    }

    // 2. Sinon, lit le presse-papiers système (image ou texte/LaTeX)
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read()
        for (const item of items) {
          const imageType = item.types.find((t) => t.startsWith('image/'))
          if (imageType) {
            const blob = await item.getType(imageType)
            await insertImageBlobOnCanvas(blob)
            return
          }
        }
        for (const item of items) {
          if (item.types.includes('text/plain')) {
            const blob = await item.getType('text/plain')
            const text = (await blob.text()).trim()
            if (text) {
              const isDark = PAPER_THEMES[paperColor].isDark
              const rendered = await renderLatexBlockToPng(text, isDark)
              whiteboardRef.current?.insertImage(rendered)
              setTool('lasso')
              return
            }
          }
        }
      }
    } catch {
      // Fallback vers readText() ci-dessous si read() est restreint
    }

    try {
      const text = (await navigator.clipboard?.readText?.())?.trim()
      if (text) {
        const isDark = PAPER_THEMES[paperColor].isDark
        const rendered = await renderLatexBlockToPng(text, isDark)
        whiteboardRef.current?.insertImage(rendered)
        setTool('lasso')
        return
      }
      setAnalysisError('Presse-papiers vide : copie une image, un graphique ou un texte avant de coller.')
    } catch {
      setAnalysisError(
        'Accès au presse-papiers bloqué par le navigateur. Autorise le collage ou utilise "Importer photo" / "Tampons / LaTeX".',
      )
    }
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    const hasImageExt = /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(file.name)
    if (file.type && !file.type.startsWith('image/') && !hasImageExt) {
      setAnalysisError('Veuillez sélectionner un fichier image (PNG, JPG, WebP…).')
      return
    }

    void insertImageBlobOnCanvas(file)
  }

  const triggerPdfImport = (target: 'new-notebook' | 'append-active') => {
    pdfImportTargetRef.current = target
    setIsPdfMenuOpen(false)
    pdfInputRef.current?.click()
  }

  const handlePdfFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setAnalysisError(null)
    setPdfStatus('Lecture du fichier PDF…')
    try {
      await flushPendingSave()
      const renderedPages = await importPdfToPages(file, (cur, total) => {
        setPdfStatus(`Importation page ${cur} / ${total}…`)
      })

      if (renderedPages.length === 0) {
        setAnalysisError('Ce fichier PDF ne contient aucune page lisible.')
        return
      }

      if (pdfImportTargetRef.current === 'new-notebook' || !activeNotebookId) {
        const cleanTitle = file.name.replace(/\.pdf$/i, '').trim() || 'Cours PDF'
        const { notebook, pages: createdPages } = await createNotebookFromPdf(
          cleanTitle,
          renderedPages,
          NOTEBOOK_COLORS[1],
        )
        setNotebooks((prev) => [...prev, notebook])
        setActiveNotebookId(notebook.id)
        setPages(createdPages)
        if (createdPages[0]) {
          setActivePageId(createdPages[0].id)
          syncPageAppearance(createdPages[0])
        }
      } else {
        const prevCount = pages.length
        const updatedPages = await appendPdfPagesToNotebook(
          activeNotebookId,
          renderedPages,
        )
        setPages(updatedPages)
        const firstNew = updatedPages[prevCount] ?? updatedPages[0]
        if (firstNew) {
          setActivePageId(firstNew.id)
          syncPageAppearance(firstNew)
        }
      }
    } catch (err) {
      console.error('[Tafakkur Lab] Erreur import PDF:', err)
      setAnalysisError(
        "Impossible d'importer ce PDF. Vérifiez qu'il n'est pas protégé par mot de passe ou corrompu.",
      )
    } finally {
      setPdfStatus(null)
    }
  }

  const handleExportPdf = async (scope: 'current' | 'notebook') => {
    setIsPdfMenuOpen(false)
    if (!activePage || !activeNotebook) return

    setAnalysisError(null)
    setPdfStatus('Préparation du PDF…')
    try {
      await flushPendingSave()
      const freshPages = await listPages(activeNotebook.id)
      const targetPages =
        scope === 'current'
          ? freshPages.filter((p) => p.id === activePage.id)
          : freshPages

      if (targetPages.length === 0) return

      const exportTitle =
        scope === 'current'
          ? `${activeNotebook.title}_Page_${activePageIndex + 1}`
          : activeNotebook.title

      await exportPagesToPdf(exportTitle, targetPages, (cur, total) => {
        setPdfStatus(`Exportation PDF : page ${cur} / ${total}…`)
      })
    } catch (err) {
      console.error('[Tafakkur Lab] Erreur export PDF:', err)
      setAnalysisError("Erreur lors de la génération du fichier PDF.")
    } finally {
      setPdfStatus(null)
    }
  }

  const handleExportImages = async (scope: 'current' | 'notebook') => {
    setIsPdfMenuOpen(false)
    if (!activePage || !activeNotebook) return

    setAnalysisError(null)
    setPdfStatus('Génération des images HD…')
    try {
      await flushPendingSave()
      const freshPages = await listPages(activeNotebook.id)
      const targetPages =
        scope === 'current'
          ? freshPages.filter((p) => p.id === activePage.id)
          : freshPages

      if (targetPages.length === 0) return

      const startNumber = scope === 'current' ? activePageIndex + 1 : 1
      await exportPagesToImages(
        activeNotebook.title,
        targetPages,
        startNumber,
        (cur, total) => {
          setPdfStatus(`Exportation PNG HD : page ${cur} / ${total}…`)
        },
      )
    } catch (err) {
      console.error('[Tafakkur Lab] Erreur export image:', err)
      setAnalysisError("Erreur lors de l'exportation en image PNG.")
    } finally {
      setPdfStatus(null)
    }
  }

  const runVisionAnalysis = async (options: {
    imageBase64: string
    mimeType: string
    source: 'tableau' | 'photo' | 'lasso'
    actionMode: VisionActionMode
  }) => {
    if (isAnalyzing) return
    setAnalysisError(null)

    if (!getApiKey()) {
      setAnalysisError(
        'Aucune clé API Gemini configurée. Rendez-vous dans Paramètres pour activer l’analyse Vision.',
      )
      if (isFullscreen) setIsMentorDrawerOpen(true)
      return
    }

    const challengeContext =
      usingChallenge && activeSession
        ? `Sujet : ${activeSession.title}\nDéfi : ${activeSession.challenge.title}\nÉnoncé :\n${activeSession.challenge.statementMarkdown}`
        : undefined

    if (isFullscreen) {
      setIsMentorDrawerOpen(true)
    }

    setIsAnalyzing(true)
    try {
      const result = await analyzeDemonstration({
        imageBase64: options.imageBase64,
        mimeType: options.mimeType,
        challengeContext,
        userNote: userNote.trim() || undefined,
        actionMode: options.actionMode,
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
          source: options.source,
          actionMode: options.actionMode,
        },
        ...prev,
      ])
    } finally {
      setIsAnalyzing(false)
    }
  }

  const handleAnalyzeFull = async () => {
    const imageBase64 = whiteboardRef.current?.exportPngBase64() ?? null

    if (!imageBase64) {
      setAnalysisError(
        'Le tableau est vide. Écrivez une équation ou un schéma, ou collez une photo sur la feuille.',
      )
      if (isFullscreen) setIsMentorDrawerOpen(true)
      return
    }

    await runVisionAnalysis({
      imageBase64,
      mimeType: 'image/png',
      source: 'tableau',
      actionMode: 'full',
    })
  }

  const handleAnalyzeImageRegion = useCallback(
    async (imageBase64: string) => {
      await runVisionAnalysis({
        imageBase64,
        mimeType: 'image/png',
        source: 'photo',
        actionMode: 'full',
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isFullscreen, usingChallenge, activeSession, userNote],
  )

  const handleLassoAiAction = useCallback(
    async (action: LassoAiAction, selectedIds: string[]) => {
      const imageBase64 =
        whiteboardRef.current?.exportSelectionPngBase64(selectedIds) ?? null
      if (!imageBase64) {
        setAnalysisError('Impossible d’exporter la sélection.')
        if (isFullscreen) setIsMentorDrawerOpen(true)
        return
      }
      await runVisionAnalysis({
        imageBase64,
        mimeType: 'image/png',
        source: 'lasso',
        actionMode: action,
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isFullscreen, usingChallenge, activeSession, userNote],
  )

  const handleCopyLatex = async (feedback: AnalysisFeedback) => {
    const latex = extractLatexForCopy(feedback.markdown)
    try {
      await navigator.clipboard.writeText(latex)
      setCopiedFeedbackId(feedback.id)
      window.setTimeout(() => setCopiedFeedbackId(null), 2000)
    } catch {
      // Ignore clipboard failure
    }
  }

  const handlePinLatexToCanvas = async (feedback: AnalysisFeedback) => {
    if (isPinningLatex) return
    const latex = extractLatexForCopy(feedback.markdown)
    if (!latex) return
    setIsPinningLatex(true)
    try {
      const isDark = PAPER_THEMES[paperColor].isDark
      const rendered = await renderLatexBlockToPng(latex, isDark)
      whiteboardRef.current?.insertImage(rendered)
      setTool('lasso')
      setPinnedFeedbackId(feedback.id)
      window.setTimeout(() => setPinnedFeedbackId(null), 2200)
    } catch {
      setAnalysisError('Impossible d’épingler cette équation sur la feuille.')
    } finally {
      setIsPinningLatex(false)
    }
  }

  const handleInsertCustomLatexBlock = async () => {
    const trimmed = customLatexInput.trim()
    if (!trimmed || isPinningLatex) return
    setIsPinningLatex(true)
    try {
      const isDark = PAPER_THEMES[paperColor].isDark
      const rendered = await renderLatexBlockToPng(trimmed, isDark)
      whiteboardRef.current?.insertImage(rendered)
      setTool('lasso')
      setCustomLatexInput('')
      setIsStampMenuOpen(false)
    } catch {
      setAnalysisError('Impossible de générer le bloc Texte / LaTeX.')
    } finally {
      setIsPinningLatex(false)
    }
  }

  const captureCompressedSheetForPythonLab = useCallback(async (): Promise<
    string | null
  > => {
    const page = activePageRef.current
    if (page) {
      try {
        const rendered = await renderAtelierPageToDataUrl(page, {
          maxDimension: 1280,
          targetScale: 1.5,
          format: 'jpeg',
          jpegQuality: 0.75,
        })
        const idx = rendered.dataUrl.indexOf(',')
        return idx !== -1 ? rendered.dataUrl.slice(idx + 1) : rendered.dataUrl
      } catch {
        // Fallback to direct canvas export
      }
    }
    const raw = whiteboardRef.current?.exportPngBase64() ?? null
    if (!raw) return null
    const idx = raw.indexOf(',')
    return idx !== -1 ? raw.slice(idx + 1) : raw
  }, [])

  const handleInsertScientificStamp = (stampId: ScientificStampId) => {
    try {
      const isDark = PAPER_THEMES[paperColor].isDark
      const rendered = renderScientificStampToPng(stampId, isDark)
      whiteboardRef.current?.insertImage(rendered)
      setTool('lasso')
      setIsStampMenuOpen(false)
    } catch {
      setAnalysisError('Impossible d’insérer ce tampon scientifique.')
    }
  }

  const handleSendMentorChat = async () => {
    const text = mentorChatInput.trim()
    if (!text || isSendingMentorChat) return

    setAnalysisError(null)
    const nowTime = new Date().toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit',
    })
    const includeSheet = attachSheetToChat
    const userMsg: AtelierChatMessage = {
      id: `chat-u-${Date.now()}`,
      role: 'user',
      text,
      withSheet: includeSheet,
      timestamp: nowTime,
    }
    const nextHistory = [...mentorChatMessages, userMsg]
    setMentorChatMessages(nextHistory)
    setMentorChatInput('')
    setIsSendingMentorChat(true)

    window.setTimeout(() => {
      mentorChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }, 40)

    try {
      let imageBase64: string | undefined
      if (includeSheet) {
        const exported = whiteboardRef.current?.exportPngBase64()
        if (exported) {
          imageBase64 = exported
        }
      }

      const contextLines: string[] = []
      if (usingChallenge && activeSession) {
        contextLines.push(`Concept actif : ${activeSession.title}`)
        if (activeSession.sourceDigest) {
          contextLines.push(`Digest du cours : ${activeSession.sourceDigest.slice(0, 600)}`)
        }
        contextLines.push(`Défi : ${activeSession.challenge.statementMarkdown.slice(0, 500)}`)
      }
      if (feedbacks[0]) {
        contextLines.push(
          `Dernière analyse Vision de la feuille :\n${feedbacks[0].markdown.slice(0, 900)}`,
        )
      }
      if (mentorChatMessages.length > 0) {
        const recent = mentorChatMessages
          .slice(-6)
          .map((m) => `${m.role === 'user' ? 'Élève' : 'Mentor'} : ${m.text}`)
          .join('\n')
        contextLines.push(`Échanges récents :\n${recent}`)
      }
      contextLines.push(`Message actuel de l'élève : ${text}`)

      const res = await callGemini({
        prompt: contextLines.join('\n\n'),
        systemInstruction: `Tu es le Mentor pédagogique de Tafakkur Lab dans l'Atelier stylet.
Réponds en français clair, concis et bienveillant (avec LaTeX propre $...$ / $$...$$ si besoin).
Si une image de la feuille est jointe, lis attentivement ce qui est écrit ou tracé et réponds précisément à la question de l'élève.`,
        imageBase64,
        mimeType: imageBase64 ? 'image/png' : undefined,
        maxOutputTokens: 1200,
        timeoutMs: 35000,
      })

      if (!res.ok || !res.text) {
        setAnalysisError(res.error || 'Le Mentor n’a pas pu répondre.')
        return
      }

      const modelMsg: AtelierChatMessage = {
        id: `chat-m-${Date.now()}`,
        role: 'model',
        text: res.text,
        timestamp: new Date().toLocaleTimeString('fr-FR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      }
      setMentorChatMessages((prev) => [...prev, modelMsg])
      window.setTimeout(() => {
        mentorChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
      }, 60)
    } finally {
      setIsSendingMentorChat(false)
    }
  }

  const persistAtelierJourneyUpdate = useCallback(
    (updater: (prev: CognitiveJourney) => CognitiveJourney) => {
      if (!activeSession || !onUpdateSession) return
      const base: CognitiveJourney = activeSession.cognitiveJourney ?? {
        currentStep: 3,
        completedSteps: [],
        masteryScore: 0,
      }
      const updatedSession: ExplorationSession = {
        ...activeSession,
        cognitiveJourney: updater(base),
      }
      onUpdateSession(updatedSession)
    },
    [activeSession, onUpdateSession],
  )

  const handleValidateStep3Manually = useCallback(() => {
    persistAtelierJourneyUpdate((prev) => ({
      ...prev,
      currentStep: Math.max(prev.currentStep, 4) as CognitiveStep,
      completedSteps: Array.from(new Set([...prev.completedSteps, 3])),
      masteryScore: Math.max(prev.masteryScore ?? 0, 65),
      atelierRecall: {
        bestScore: Math.max(prev.atelierRecall?.bestScore ?? 0, 70),
        attempts: Math.max(prev.atelierRecall?.attempts ?? 0, 1),
        lastFeedback: prev.atelierRecall?.lastFeedback,
        completedAt: prev.atelierRecall?.completedAt ?? Date.now(),
      },
    }))
  }, [persistAtelierJourneyUpdate])

  const handleCreateBlankTestPage = async () => {
    if (!activeNotebookId) return
    await flushPendingSave()
    const created = await createPage(activeNotebookId, 'blank', 'white')
    setPages((prev) => [...prev, created])
    setActivePageId(created.id)
    syncPageAppearance(created)
  }

  const handleEvaluateActiveRecall = async () => {
    if (!activeSession || isEvaluatingRecall) return
    setRecallError(null)
    if (isFullscreen) {
      setIsMentorDrawerOpen(true)
    }

    const imageBase64 = whiteboardRef.current?.exportPngBase64()
    if (!imageBase64) {
      setRecallError('Impossible de capturer la feuille actuelle.')
      return
    }

    setIsEvaluatingRecall(true)
    try {
      const res = await evaluateActiveRecallSheet({
        imageBase64,
        mimeType: 'image/png',
        conceptTitle: activeSession.title,
        visualChallenge: activeSession.visualChallenge,
        demoChallenge: activeSession.challenge.statementMarkdown,
        isBlankSheetMode,
      })

      if (!res.ok || !res.feedback) {
        setRecallError(
          res.error || 'L’évaluation du rappel actif a échoué.',
        )
        return
      }

      const fb = res.feedback
      setLatestRecallFeedback(fb)

      persistAtelierJourneyUpdate((prev) => {
        const prevRecall = prev.atelierRecall
        const passed = fb.score >= 70
        const nextCompleted = passed
          ? Array.from(new Set([...prev.completedSteps, 3]))
          : prev.completedSteps
        const nextStep = passed
          ? (Math.max(prev.currentStep, 4) as CognitiveStep)
          : (Math.max(prev.currentStep, 3) as CognitiveStep)
        const nextMastery = Math.max(
          prev.masteryScore ?? 0,
          Math.min(75, Math.round(35 + fb.score * 0.4)),
        )

        return {
          ...prev,
          currentStep: nextStep,
          completedSteps: nextCompleted,
          masteryScore: nextMastery,
          atelierRecall: {
            bestScore: Math.max(prevRecall?.bestScore ?? 0, fb.score),
            attempts: (prevRecall?.attempts ?? 0) + 1,
            lastFeedback: fb,
            completedAt: passed
              ? prevRecall?.completedAt ?? Date.now()
              : prevRecall?.completedAt,
          },
        }
      })
    } finally {
      setIsEvaluatingRecall(false)
    }
  }

  const step3Completed = Boolean(
    activeSession?.cognitiveJourney?.completedSteps.includes(3),
  )
  const displayedRecallFeedback =
    latestRecallFeedback ??
    activeSession?.cognitiveJourney?.atelierRecall?.lastFeedback ??
    null
  const recallAttempts =
    activeSession?.cognitiveJourney?.atelierRecall?.attempts ?? 0
  const recallBestScore =
    activeSession?.cognitiveJourney?.atelierRecall?.bestScore ?? 0

  const renderMissionBody = () => {
    if (!activeSession) return null
    if (isBlankSheetMode) {
      return (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-400/35 bg-violet-500/12 px-3 py-2">
            <div className="flex items-center gap-2 text-xs text-violet-200">
              <Brain className="h-3.5 w-3.5 shrink-0 text-violet-300" />
              <span className="font-semibold">Mode Feuille Blanche actif</span>
              <span className="hidden text-violet-200/80 sm:inline">
                — indices &amp; formules masqués pour un rappel actif pur
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCreateBlankTestPage()}
              disabled={!dbReady}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/35 bg-[#0B0F17]/80 px-2.5 py-1 text-[11px] font-medium text-violet-200 transition-colors hover:bg-violet-500/20 disabled:opacity-50"
            >
              <FilePlus2 className="h-3 w-3" />
              + Page vierge de test
            </button>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            Objectif minimal : restitue de mémoire le schéma clé et les relations
            fondamentales de{' '}
            <strong className="text-slate-100">{activeSession.title}</strong>, puis
            clique sur{' '}
            <strong className="text-violet-300">
              Évaluer ma restitution de mémoire
            </strong>
            .
          </p>
        </div>
      )
    }

    const hasVisual = Boolean(activeSession.visualChallenge)
    return (
      <div className="space-y-3">
        {hasVisual && (
          <div className="inline-flex rounded-xl border border-white/10 bg-[#0B0F17] p-0.5">
            <button
              type="button"
              onClick={() => setMissionTab('schema')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                missionTab === 'schema'
                  ? 'bg-sky-500/20 text-sky-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              1. Schéma (Double codage)
            </button>
            <button
              type="button"
              onClick={() => setMissionTab('demo')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                missionTab === 'demo'
                  ? 'bg-amber-400/20 text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              2. Démo (Calcul)
            </button>
          </div>
        )}

        {hasVisual && missionTab === 'schema' ? (
          <div className="rounded-xl border border-sky-400/20 bg-sky-500/6 p-3.5 text-sm">
            <MathMarkdown content={activeSession.visualChallenge ?? ''} />
          </div>
        ) : (
          <MathMarkdown content={activeSession.challenge.statementMarkdown} />
        )}

        <input
          type="text"
          value={userNote}
          onChange={(e) => setUserNote(e.target.value)}
          placeholder="Note optionnelle pour le Mentor (ex. Je doute sur le signe de l'étape 2…)"
          className="w-full rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs text-slate-200 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
        />
      </div>
    )
  }

  const renderMentorPanelContent = () => (
    <>
      <div className="mb-3 flex items-center justify-between gap-2 border-b border-white/10 pb-3">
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

        <div className="flex items-center gap-2">
          {(feedbacks.length > 0 || mentorChatMessages.length > 0) && (
            <button
              type="button"
              onClick={() => {
                setFeedbacks([])
                setMentorChatMessages([])
              }}
              className="text-xs text-slate-400 transition-colors hover:text-slate-200"
            >
              Effacer
            </button>
          )}
          {isFullscreen && (
            <button
              type="button"
              aria-label="Fermer le panneau Mentor"
              onClick={() => setIsMentorDrawerOpen(false)}
              className="rounded-lg border border-white/10 bg-[#0B0F17] p-1.5 text-slate-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {analysisError && (
        <div
          role="alert"
          className="mb-3 flex items-start gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3.5 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{analysisError}</span>
        </div>
      )}

      {isAnalyzing && (
        <div
          role="status"
          className="mb-3 flex items-center gap-3 rounded-xl border border-emerald-400/25 bg-emerald-500/8 p-4"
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

      <div className="flex-1 space-y-3 overflow-y-auto pr-1">
        {/* Verdict Rappel Actif (Sprint 12) */}
        {activeSession && (isEvaluatingRecall || recallError || displayedRecallFeedback) && (
          <div className="space-y-2.5 rounded-xl border border-violet-400/30 bg-gradient-to-br from-[#16192B] via-[#131A26] to-[#0F1722] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Brain className="h-4 w-4 text-violet-300" />
                <span className="text-xs font-semibold text-violet-200">
                  Verdict Rappel Actif
                </span>
              </div>
              {recallAttempts > 0 && (
                <span className="rounded-full border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[10px] text-slate-400">
                  Essai #{recallAttempts} · Max {recallBestScore}/100
                </span>
              )}
            </div>

            {recallError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{recallError}</span>
              </div>
            )}

            {isEvaluatingRecall && (
              <div className="flex items-center gap-2.5 rounded-lg border border-violet-400/25 bg-violet-500/10 p-3 text-xs text-violet-200">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-300" />
                <span>Évaluation de ta restitution et de ton schéma…</span>
              </div>
            )}

            {displayedRecallFeedback && !isEvaluatingRecall && (
              <div className="space-y-3">
                {/* Jauge Score / 100 */}
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11px] font-medium text-slate-400">
                      Score de maîtrise sur la feuille
                    </span>
                    <span
                      className={`font-mono text-lg font-bold ${
                        displayedRecallFeedback.score >= 70
                          ? 'text-emerald-300'
                          : displayedRecallFeedback.score >= 45
                            ? 'text-amber-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {displayedRecallFeedback.score}/100
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all ${
                        displayedRecallFeedback.score >= 70
                          ? 'bg-emerald-400'
                          : displayedRecallFeedback.score >= 45
                            ? 'bg-amber-400'
                            : 'bg-rose-400'
                      }`}
                      style={{ width: `${displayedRecallFeedback.score}%` }}
                    />
                  </div>
                </div>

                {/* Bien ancré */}
                {displayedRecallFeedback.validatedPoints.length > 0 && (
                  <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/8 p-2.5">
                    <p className="mb-1 text-[10px] font-semibold tracking-wide text-emerald-300 uppercase">
                      Bien ancré
                    </p>
                    <ul className="space-y-1 text-xs text-slate-200">
                      {displayedRecallFeedback.validatedPoints.map((pt, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                          <MathMarkdown content={pt} className="text-xs" />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* À consolider */}
                {displayedRecallFeedback.missingPoints.length > 0 && (
                  <div className="rounded-lg border border-amber-400/25 bg-amber-400/8 p-2.5">
                    <p className="mb-1 text-[10px] font-semibold tracking-wide text-amber-300 uppercase">
                      À consolider
                    </p>
                    <ul className="space-y-1 text-xs text-slate-200">
                      {displayedRecallFeedback.missingPoints.map((pt, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                          <MathMarkdown content={pt} className="text-xs" />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Piste ciblée */}
                {displayedRecallFeedback.targetedHint && (
                  <div className="rounded-lg border border-sky-400/25 bg-sky-500/8 p-2.5">
                    <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-sky-300 uppercase">
                      <Lightbulb className="h-3 w-3" />
                      Piste ciblée
                    </p>
                    <MathMarkdown
                      content={displayedRecallFeedback.targetedHint}
                      className="text-xs"
                    />
                  </div>
                )}

                {/* Validation Étape 3 -> Étape 4 */}
                {step3Completed ? (
                  <button
                    type="button"
                    onClick={() => openFeynmanChallenge(activeSession)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Étape 3 validée ✓ — Préparer l&apos;oral (Étape 4)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleValidateStep3Manually}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Valider l&apos;étape Atelier
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {feedbacks.length === 0 &&
        mentorChatMessages.length === 0 &&
        !isAnalyzing &&
        !displayedRecallFeedback &&
        !isEvaluatingRecall ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/50 p-5 text-center">
            <p className="text-sm font-medium text-slate-200">
              Prêt pour votre première tentative
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              Écrivez sur la toile, entourez une étape au{' '}
              <strong className="text-amber-300">Lasso IA</strong>, cliquez sur{' '}
              <strong className="text-emerald-300">Analyser</strong> ou posez
              directement une question écrite ci-dessous.
            </p>
          </div>
        ) : (
          feedbacks.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-white/10 bg-[#0B0F17]/80 p-4"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    #{item.attemptNumber}
                  </span>
                  <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {ACTION_BADGE_LABELS[item.actionMode]}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {item.timestamp}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {item.actionMode === 'latex' && (
                    <>
                      <button
                        type="button"
                        disabled={isPinningLatex}
                        onClick={() => void handlePinLatexToCanvas(item)}
                        title="Poser cette équation proprement sur la feuille (objet déplaçable)"
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        <Pin className="h-3 w-3" />
                        {pinnedFeedbackId === item.id
                          ? 'Épinglé ✓'
                          : 'Épingler sur la feuille'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyLatex(item)}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-400/20"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedFeedbackId === item.id ? 'Copié ✓' : 'Copier'}
                      </button>
                    </>
                  )}
                  {item.modelUsed && (
                    <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                      {item.modelUsed}
                    </span>
                  )}
                </div>
              </div>

              <MathMarkdown content={item.markdown} className="text-sm" />
            </article>
          ))
        )}

        {/* Fil de discussion écrite avec le Mentor */}
        {mentorChatMessages.length > 0 && (
          <div className="space-y-2.5 border-t border-white/10 pt-3">
            {mentorChatMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-xl border p-3 text-xs ${
                  msg.role === 'user'
                    ? 'ml-4 border-emerald-400/25 bg-emerald-500/10 text-slate-100'
                    : 'mr-2 border-white/10 bg-[#0B0F17]/85 text-slate-200'
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span
                    className={`text-[10px] font-semibold uppercase ${
                      msg.role === 'user' ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {msg.role === 'user' ? 'Vous' : 'Mentor'}
                  </span>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                    {msg.withSheet && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-medium text-sky-300">
                        + Feuille
                      </span>
                    )}
                    <span>{msg.timestamp}</span>
                  </div>
                </div>
                <MathMarkdown content={msg.text} className="text-xs" />
              </div>
            ))}
            {isSendingMentorChat && (
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17]/80 p-3 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                <span>Le Mentor réfléchit…</span>
              </div>
            )}
          </div>
        )}
        <div ref={mentorChatEndRef} />
      </div>

      {/* Zone de discussion écrite (compatible micro/dictée du clavier tablette) */}
      <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setAttachSheetToChat((prev) => !prev)}
            aria-pressed={attachSheetToChat}
            title="Joindre automatiquement une capture de votre feuille au message"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
              attachSheetToChat
                ? 'border-sky-400/40 bg-sky-500/15 text-sky-200'
                : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
            }`}
          >
            <Eye className="h-3 w-3" />
            <span>{attachSheetToChat ? 'Feuille jointe ✓' : 'Texte seul (0 Vision)'}</span>
          </button>
          <span className="text-[10px] text-slate-500">
            Entrée pour envoyer
          </span>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={mentorChatInput}
            onChange={(e) => setMentorChatInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void handleSendMentorChat()
              }
            }}
            disabled={isSendingMentorChat}
            placeholder="Pose une question ou demande au Mentor de vérifier ta feuille…"
            className="min-w-0 flex-1 resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:outline-none disabled:opacity-60"
          />
          <button
            type="button"
            disabled={isSendingMentorChat || !mentorChatInput.trim()}
            onClick={() => void handleSendMentorChat()}
            aria-label="Envoyer au Mentor"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {isSendingMentorChat ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>
    </>
  )

  // Shared drawing tools toolbar items
  const renderDrawingToolbarItems = (compact: boolean) => {
    const activeShapeMeta =
      SHAPE_OPTIONS.find((s) => s.id === shapeType) ?? SHAPE_OPTIONS[0]
    const ActiveShapeIcon = activeShapeMeta.icon
    const activeBgMeta =
      BACKGROUNDS.find((b) => b.id === background) ?? BACKGROUNDS[0]
    const ActiveBgIcon = activeBgMeta.icon
    const currentPaperTheme = PAPER_THEMES[paperColor]

    return (
      <>
        {/* Outils principaux : Stylo, Surligneur, Formes, Lasso, Gomme */}
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
          <button
            type="button"
            title="Stylo"
            aria-label="Stylo"
            onClick={() => {
              setTool('pen')
              setIsShapeMenuOpen(false)
            }}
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
            title="Surligneur (rendu sous l'encre)"
            aria-label="Surligneur"
            onClick={() => {
              setTool('highlighter')
              setIsShapeMenuOpen(false)
            }}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
              tool === 'highlighter'
                ? 'bg-amber-400/20 text-amber-300'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Highlighter className="h-3.5 w-3.5" />
          </button>

          {/* Formes vectorielles avec sous-menu */}
          <div ref={shapeMenuRef} className="relative">
            <button
              type="button"
              title={`Formes (${activeShapeMeta.label})`}
              aria-label="Formes géométriques"
              onClick={() => {
                setTool('shape')
                setIsShapeMenuOpen((prev) => !prev)
                setIsPaperMenuOpen(false)
              }}
              className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
                tool === 'shape'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {tool === 'shape' ? (
                <ActiveShapeIcon className="h-3.5 w-3.5" />
              ) : (
                <Shapes className="h-3.5 w-3.5" />
              )}
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>

            {isShapeMenuOpen && (
              <div className="absolute top-9 left-0 z-50 w-44 rounded-xl border border-white/15 bg-[#0E1420] p-1.5 shadow-2xl backdrop-blur-md">
                {SHAPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon
                  const isActive = tool === 'shape' && shapeType === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setShapeType(opt.id)
                        setTool('shape')
                        setIsShapeMenuOpen(false)
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                        isActive
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            title="Lasso / Sélecteur (cliquer une forme ou entourer des traits)"
            aria-label="Lasso"
            onClick={() => {
              setTool('lasso')
              setIsShapeMenuOpen(false)
            }}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
              tool === 'lasso'
                ? 'bg-violet-500/25 text-violet-300'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Lasso className="h-3.5 w-3.5" />
          </button>

          {/* Gomme avec double mode (Trait entier / Gomme partielle) */}
          <div ref={eraserMenuRef} className="relative">
            <button
              type="button"
              title={
                eraserMode === 'partial'
                  ? 'Gomme partielle (coupe un morceau d’axe ou de courbe) — cliquer pour changer de mode'
                  : 'Gomme trait entier (efface tout le trait touché) — cliquer pour changer de mode'
              }
              aria-label="Gomme"
              onClick={() => {
                if (tool === 'eraser') {
                  setIsEraserMenuOpen((prev) => !prev)
                } else {
                  setTool('eraser')
                }
                setIsShapeMenuOpen(false)
                setIsPaperMenuOpen(false)
              }}
              className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
                tool === 'eraser'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {eraserMode === 'partial' ? (
                <Scissors className="h-3.5 w-3.5" />
              ) : (
                <Eraser className="h-3.5 w-3.5" />
              )}
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>

            {isEraserMenuOpen && (
              <div className="absolute top-9 right-0 z-50 w-56 rounded-xl border border-white/15 bg-[#0E1420] p-1.5 shadow-2xl backdrop-blur-md sm:left-0 sm:right-auto">
                <button
                  type="button"
                  onClick={() => {
                    setEraserMode('stroke')
                    setTool('eraser')
                    setIsEraserMenuOpen(false)
                    try {
                      localStorage.setItem('atelier_eraser_mode', 'stroke')
                    } catch {
                      // ignore storage error
                    }
                  }}
                  className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    eraserMode === 'stroke'
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <Eraser className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div>
                    <div className="font-medium">Trait entier</div>
                    <div className="text-[10px] text-slate-400">
                      Efface tout le trait touché (rapide)
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setEraserMode('partial')
                    setTool('eraser')
                    setIsEraserMenuOpen(false)
                    try {
                      localStorage.setItem('atelier_eraser_mode', 'partial')
                    } catch {
                      // ignore storage error
                    }
                  }}
                  className={`mt-1 flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    eraserMode === 'partial'
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <Scissors className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div>
                    <div className="font-medium">Gomme partielle</div>
                    <div className="text-[10px] text-slate-400">
                      Coupe un morceau d&apos;axe ou de courbe
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Palette 4 slots personnalisables (Stylo/Formes vs Surligneur) */}
        <ColorSlotsControl
          slots={isHighlighterTool ? highlighterSlots : penSlots}
          activeSlotIndex={isHighlighterTool ? highlighterSlotIndex : penSlotIndex}
          isHighlighter={isHighlighterTool}
          isToolColorActive={
            tool === 'pen' || tool === 'highlighter' || tool === 'shape'
          }
          onSelectSlot={handleSelectColorSlot}
          onUpdateSlotColor={handleUpdateColorSlot}
        />

        {/* Épaisseur chiffrée + popover (mémoire séparée Stylo vs Surligneur) */}
        <StrokeSizeControl
          value={activeSize}
          min={isHighlighterTool ? 6 : 1}
          max={isHighlighterTool ? 48 : 24}
          presets={isHighlighterTool ? HIGHLIGHTER_SIZE_PRESETS : PEN_SIZE_PRESETS}
          label={isHighlighterTool ? 'Surligneur' : 'Stylo'}
          color={activeColor}
          onChange={(next) => {
            if (isHighlighterTool) {
              setHighlighterSize(next)
            } else {
              setPenSize(next)
            }
          }}
        />

        {/* Undo / Redo / Effacer */}
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
          <button
            type="button"
            title="Annuler"
            aria-label="Annuler"
            disabled={!historyState.canUndo}
            onClick={() => whiteboardRef.current?.undo()}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Rétablir"
            aria-label="Rétablir"
            disabled={!historyState.canRedo}
            onClick={() => whiteboardRef.current?.redo()}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          {!compact && (
            <button
              type="button"
              title="Effacer les annotations (conserve les pages PDF et photos)"
              aria-label="Effacer les annotations"
              disabled={historyState.isEmpty}
              onClick={() => whiteboardRef.current?.clear()}
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Instruments de géométrie : Règle & Rapporteur */}
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
          <button
            type="button"
            title="Règle interactive (guidage magnétique & angle en degrés)"
            aria-label="Règle"
            aria-pressed={showRuler}
            onClick={() => setShowRuler((prev) => !prev)}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
              showRuler
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <Ruler className="h-3.5 w-3.5" />
            {!compact && <span className="hidden 2xl:inline">Règle</span>}
          </button>

          <button
            type="button"
            title="Rapporteur interactif (180° / 360° + marquer un angle)"
            aria-label="Rapporteur"
            aria-pressed={showProtractor}
            onClick={() => setShowProtractor((prev) => !prev)}
            className={`flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors ${
              showProtractor
                ? 'bg-sky-500/20 text-sky-300'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            <DraftingCompass className="h-3.5 w-3.5" />
            {!compact && <span className="hidden 2xl:inline">Rapporteur</span>}
          </button>
        </div>

        {/* Popover Blocs Texte / LaTeX & Tampons scientifiques 1-clic */}
        <div ref={stampMenuRef} className="relative">
          <button
            type="button"
            title="Blocs Texte / LaTeX & Tampons scientifiques 1-clic"
            aria-label="Tampons et LaTeX"
            onClick={() => {
              setIsStampMenuOpen((prev) => !prev)
              setIsPaperMenuOpen(false)
              setIsShapeMenuOpen(false)
              setIsEraserMenuOpen(false)
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
              isStampMenuOpen
                ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-emerald-400/35 hover:text-emerald-200'
            }`}
          >
            <Sigma className="h-3.5 w-3.5 text-emerald-400" />
            {!compact && <span className="hidden xl:inline">Tampons / LaTeX</span>}
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>

          {isStampMenuOpen && (
            <div className="fixed top-20 left-1/2 z-[65] max-h-[76dvh] w-[min(92vw,340px)] -translate-x-1/2 overflow-y-auto rounded-2xl border border-white/15 bg-[#0E1420] p-3.5 shadow-2xl backdrop-blur-md">
              {/* Bloc Texte / LaTeX rapide */}
              <p className="mb-1.5 text-[11px] font-semibold text-emerald-300 uppercase">
                Épingler Texte / LaTeX
              </p>
              <div className="mb-3 space-y-2">
                <textarea
                  rows={2}
                  value={customLatexInput}
                  onChange={(e) => setCustomLatexInput(e.target.value)}
                  placeholder="Ex. \frac{d^2 u_C}{dt^2} + \omega_0^2 u_C = 0 ou Théorème : $E = mc^2$"
                  className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-2.5 py-2 font-mono text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!customLatexInput.trim() || isPinningLatex}
                  onClick={() => void handleInsertCustomLatexBlock()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-45"
                >
                  {isPinningLatex ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Pin className="h-3.5 w-3.5" />
                  )}
                  Poser sur la feuille
                </button>
              </div>

              {/* Tampons scientifiques 1-clic */}
              <div className="border-t border-white/10 pt-2.5">
                <p className="mb-1.5 text-[11px] font-semibold text-sky-300 uppercase">
                  Tampons scientifiques (1-clic)
                </p>
                <div className="space-y-1">
                  {SCIENTIFIC_STAMPS.map((stamp) => (
                    <button
                      key={stamp.id}
                      type="button"
                      onClick={() => handleInsertScientificStamp(stamp.id)}
                      className="flex w-full flex-col rounded-xl border border-transparent px-2.5 py-1.5 text-left transition-colors hover:border-sky-400/30 hover:bg-sky-500/10"
                    >
                      <span className="text-xs font-medium text-slate-100">
                        {stamp.label}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {stamp.subtitle}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bouton Coller universel (toujours visible sur tablette : traits copiés, image ou texte/LaTeX du presse-papiers) */}
        <button
          type="button"
          onClick={() => void handlePasteClipboard()}
          title={
            clipboardStrokes.length > 0
              ? 'Coller la sélection Lasso copiée sur cette page'
              : 'Coller une image ou un texte/LaTeX depuis le presse-papiers sur la feuille'
          }
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
            clipboardStrokes.length > 0
              ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
              : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-emerald-400/35 hover:text-emerald-200'
          }`}
        >
          <ClipboardPaste className="h-3.5 w-3.5 text-emerald-400" />
          {!compact && <span>Coller</span>}
        </button>

        {/* Popover Feuille : Motif (Points/Grille/Ligné/Vierge) + Couleur de feuille */}
        <div ref={paperMenuRef} className="relative">
          <button
            type="button"
            title={`Feuille : ${activeBgMeta.label} · ${currentPaperTheme.label}`}
            onClick={() => {
              setIsPaperMenuOpen((prev) => !prev)
              setIsShapeMenuOpen(false)
            }}
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
              isPaperMenuOpen
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-white/20'
            }`}
          >
            <span
              className="h-3.5 w-3.5 rounded-sm border border-slate-400/50"
              style={{ backgroundColor: currentPaperTheme.bg }}
            />
            <ActiveBgIcon className="h-3.5 w-3.5 text-slate-300" />
            {!compact && <span className="hidden xl:inline">Feuille</span>}
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>

          {isPaperMenuOpen && (
            <div className="fixed top-20 left-1/2 z-[65] max-h-[76dvh] w-[min(92vw,280px)] -translate-x-1/2 overflow-y-auto rounded-2xl border border-white/15 bg-[#0E1420] p-3 shadow-2xl backdrop-blur-md">
              <p className="mb-2 text-[11px] font-medium text-slate-400">
                Motif de la page
              </p>
              <div className="mb-3 grid grid-cols-2 gap-1.5">
                {BACKGROUNDS.map((bg) => {
                  const Icon = bg.icon
                  const selected = background === bg.id
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => handleBackgroundChange(bg.id)}
                      className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{bg.label}</span>
                    </button>
                  )
                })}
              </div>

              <p className="mb-2 border-t border-white/10 pt-2.5 text-[11px] font-medium text-slate-400">
                Couleur de feuille
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {PAPER_COLOR_OPTIONS.map((pc) => {
                  const theme = PAPER_THEMES[pc]
                  const selected = paperColor === pc
                  return (
                    <button
                      key={pc}
                      type="button"
                      onClick={() => handlePaperColorChange(pc)}
                      className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <span
                        className="h-4 w-4 shrink-0 rounded-full border border-slate-400/60"
                        style={{ backgroundColor: theme.bg }}
                      />
                      <span className="truncate">{theme.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Toggle Mode Stylet seul */}
        <button
          type="button"
          onClick={() => setPenOnly((prev) => !prev)}
          aria-pressed={penOnly}
          title="Stylet seul : le stylet écrit, 1 doigt déplace la feuille"
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
            penOnly
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
              : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/20'
          }`}
        >
          <Shield className="h-3.5 w-3.5" />
          {!compact && <span>Stylet seul</span>}
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              penOnly ? 'bg-emerald-400' : 'bg-slate-600'
            }`}
          />
        </button>

        {/* Bouton latéral du stylet / gomme arrière -> Gomme ou Lasso temporaire */}
        <button
          type="button"
          onClick={() => {
            const next: StylusButtonAction =
              stylusButtonAction === 'eraser' ? 'lasso' : 'eraser'
            setStylusButtonAction(next)
            try {
              localStorage.setItem('atelier_stylus_button_action', next)
            } catch {
              // ignore storage error
            }
          }}
          title={`Bouton latéral du stylet / gomme arrière : passe temporairement en ${
            stylusButtonAction === 'eraser' ? 'Gomme' : 'Lasso'
          } tant qu'il est maintenu (cliquer pour basculer)`}
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
            stylusButtonAction === 'eraser'
              ? 'border-rose-400/35 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
              : 'border-violet-400/35 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'
          }`}
        >
          {stylusButtonAction === 'eraser' ? (
            <Eraser className="h-3.5 w-3.5" />
          ) : (
            <Lasso className="h-3.5 w-3.5" />
          )}
          {!compact && (
            <span className="hidden xl:inline">
              Bouton : {stylusButtonAction === 'eraser' ? 'Gomme' : 'Lasso'}
            </span>
          )}
        </button>
      </>
    )
  }

  // =========================================================================
  // MODE PLEIN ÉCRAN (FOCUS TABLETTE — 100vw × 100dvh)
  // =========================================================================
  if (isFullscreen) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#0B0F17] md:flex-row">
        {/* Volet côte à côte (Split-Screen 30 % / 70 % sur tablette paysage) */}
        {isFullscreenMissionOpen && (
          <FullscreenSplitPane
            activeSession={activeSession}
            usingChallenge={usingChallenge}
            missionContent={renderMissionBody()}
            notebooks={notebooks}
            activeNotebook={activeNotebook}
            pages={pages}
            activePageId={activePageId}
            onSelectPage={(id) => void handleSelectPageById(id)}
            onOpenNotebookPage={(nbId, pgId) =>
              void handleOpenNotebookPage(nbId, pgId)
            }
            onClose={() => setIsFullscreenMissionOpen(false)}
          />
        )}

        <div className="relative min-h-0 min-w-0 flex-1">
          {activePage ? (
            <WhiteboardCanvas
              ref={whiteboardRef}
              pageId={activePage.id}
              initialStrokes={activePage.strokes}
              initialImages={activePage.images ?? []}
              tool={tool}
              color={activeColor}
              size={activeSize}
              shapeType={shapeType}
              background={background}
              paperColor={paperColor}
              penOnly={penOnly}
              eraserMode={eraserMode}
              stylusButtonAction={stylusButtonAction}
              showRuler={showRuler}
              showProtractor={showProtractor}
              onHistoryChange={handleHistoryChange}
              onStrokesChange={handleStrokesChange}
              onImagesChange={handleImagesChange}
              onLassoAiAction={(action, ids) => void handleLassoAiAction(action, ids)}
              onAnalyzeImageRegion={(b64) => void handleAnalyzeImageRegion(b64)}
              onCopySelection={handleCopySelection}
              className="rounded-none"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-xs text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
              Ouverture du cahier…
            </div>
          )}

          {copyToast && (
            <div className="pointer-events-none fixed bottom-16 left-1/2 z-40 -translate-x-1/2 rounded-full border border-emerald-400/35 bg-[#0E1420]/95 px-3.5 py-1.5 text-xs font-medium text-emerald-300 shadow-lg backdrop-blur-md">
              Sélection copiée — changez de page et cliquez sur Coller
            </div>
          )}

          {/* Barre d'outils flottante centrée sur la feuille */}
          <div className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center px-3">
            {isFloatingToolbarCollapsed ? (
              <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-white/15 bg-[#0E1420]/90 px-3 py-1.5 shadow-xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => setIsFloatingToolbarCollapsed(false)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-emerald-300"
                >
                  <ChevronDown className="h-4 w-4" />
                  Outils ({activePageIndex + 1}/{Math.max(1, pages.length)})
                </button>
                <span className="h-4 w-px bg-white/15" />
                <button
                  type="button"
                  onClick={() => toggleFullscreenWithBrowser(false)}
                  title="Quitter le plein écran (Échap / F)"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-300 hover:bg-white/10"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-[#0E1420]/92 px-2.5 py-2 shadow-2xl backdrop-blur-md">
                {renderDrawingToolbarItems(true)}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  title="Coller une photo sur la feuille (ou Ctrl+V)"
                  aria-label="Importer photo"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#0B0F17] text-amber-300 transition-colors hover:border-amber-400/35 hover:bg-amber-400/10"
                >
                  <ImagePlus className="h-4 w-4" />
                </button>

                {/* Sélecteur de page compact */}
                <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1">
                  <button
                    type="button"
                    aria-label="Page précédente"
                    disabled={activePageIndex <= 0}
                    onClick={() => void handleSwitchPage(activePageIndex - 1)}
                    className="flex h-7 w-6 items-center justify-center rounded-lg text-slate-300 hover:bg-white/5 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Vue miniatures des pages"
                    aria-label="Vue miniatures des pages"
                    disabled={!dbReady}
                    onClick={async () => {
                      await flushPendingSave()
                      setIsThumbnailsOpen(true)
                    }}
                    className="flex items-center gap-1 rounded-lg px-1.5 py-1 font-mono text-[11px] text-slate-200 transition-colors hover:bg-white/10 hover:text-emerald-300"
                  >
                    <LayoutGrid className="h-3 w-3 text-emerald-400" />
                    <span>
                      {activePageIndex >= 0 ? activePageIndex + 1 : 1}/
                      {Math.max(1, pages.length)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Page suivante"
                    disabled={activePageIndex < 0 || activePageIndex >= pages.length - 1}
                    onClick={() => void handleSwitchPage(activePageIndex + 1)}
                    className="flex h-7 w-6 items-center justify-center rounded-lg text-slate-300 hover:bg-white/5 disabled:opacity-35"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Nouvelle page"
                    aria-label="Nouvelle page"
                    disabled={!dbReady}
                    onClick={() => void handleAddPage()}
                    className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Volet côte à côte (Cours / Consigne / PDF Réf) */}
                <button
                  type="button"
                  onClick={() => setIsFullscreenMissionOpen((prev) => !prev)}
                  title="Volet côte à côte : Cours, Consigne ou PDF de référence"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                    isFullscreenMissionOpen
                      ? 'border-sky-400/45 bg-sky-500/20 text-sky-200'
                      : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-sky-400/35 hover:text-sky-200'
                  }`}
                >
                  <PanelLeft className="h-3.5 w-3.5 text-sky-300" />
                  <span className="hidden sm:inline">
                    {usingChallenge && activeSession ? 'Cours / Mission' : 'PDF / Réf'}
                  </span>
                </button>

                {/* Labo Python (Pyodide) */}
                <button
                  type="button"
                  onClick={() => {
                    setIsPythonLabOpen((prev) => !prev)
                    setIsMentorDrawerOpen(false)
                  }}
                  title="Ouvrir le Labo Python (Pyodide : schémas & exos 0 token)"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                    isPythonLabOpen
                      ? 'border-amber-400/45 bg-amber-400/20 text-amber-200'
                      : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-amber-400/35 hover:text-amber-200'
                  }`}
                >
                  <span aria-hidden="true">🐍</span>
                  <span className="hidden sm:inline">Labo Python</span>
                </button>

                {/* Calculatrice NumWorks virtuelle */}
                <button
                  type="button"
                  onClick={() => setIsNumWorksOpen((prev) => !prev)}
                  title="Ouvrir la calculatrice NumWorks flottante (0 token)"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                    isNumWorksOpen
                      ? 'border-[#FFB734]/60 bg-[#FFB734]/20 text-[#FFD07A]'
                      : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-[#FFB734]/45 hover:text-[#FFD07A]'
                  }`}
                >
                  <span aria-hidden="true">🧮</span>
                  <span className="hidden sm:inline">NumWorks</span>
                </button>

                {/* Mode Feuille Blanche (quand lié à une fiche) */}
                {usingChallenge && activeSession && (
                  <button
                    type="button"
                    onClick={() => setIsBlankSheetMode((prev) => !prev)}
                    aria-pressed={isBlankSheetMode}
                    title="Mode Feuille Blanche (Test de mémoire sans formules)"
                    className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                      isBlankSheetMode
                        ? 'border-violet-400/45 bg-violet-500/20 text-violet-200'
                        : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-violet-400/35 hover:text-violet-200'
                    }`}
                  >
                    <EyeOff className="h-3.5 w-3.5 text-violet-300" />
                    <span className="hidden lg:inline">Feuille blanche</span>
                  </button>
                )}

                {/* Analyser / Évaluer + Tiroir Mentor */}
                {usingChallenge && activeSession && isBlankSheetMode ? (
                  <button
                    type="button"
                    disabled={isEvaluatingRecall}
                    onClick={() => void handleEvaluateActiveRecall()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-violet-500 px-3 text-xs font-semibold text-white transition-colors hover:bg-violet-400 disabled:opacity-60"
                  >
                    {isEvaluatingRecall ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Brain className="h-3.5 w-3.5" />
                    )}
                    <span>Évaluer</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={isAnalyzing}
                      onClick={() => void handleAnalyzeFull()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>Analyser</span>
                    </button>

                    {usingChallenge && activeSession && (
                      <button
                        type="button"
                        disabled={isEvaluatingRecall}
                        onClick={() => void handleEvaluateActiveRecall()}
                        title="Noter ma feuille (Rappel Actif /100)"
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-violet-400/40 bg-violet-500/15 px-2.5 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/25 disabled:opacity-60"
                      >
                        {isEvaluatingRecall ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Brain className="h-3.5 w-3.5" />
                        )}
                        <span className="hidden sm:inline">Noter</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onClick={() => openLiveDock(true)}
                  title="Ouvrir le Mentor Live vocal"
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                    isLiveActive
                      ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-emerald-400/35 hover:text-emerald-200'
                  }`}
                >
                  <Radio
                    className={`h-3.5 w-3.5 ${
                      isLiveActive ? 'animate-pulse text-emerald-400' : 'text-emerald-400'
                    }`}
                  />
                  <span>Live</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsMentorDrawerOpen((prev) => !prev)}
                  title="Afficher / Masquer le panneau Mentor"
                  className={`relative inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                    isMentorDrawerOpen
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-white/25'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  {feedbacks.length > 0 && (
                    <span className="rounded-full bg-emerald-500/25 px-1.5 text-[10px] font-semibold text-emerald-300">
                      {feedbacks.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  title="Replier la barre"
                  aria-label="Replier la barre"
                  onClick={() => setIsFloatingToolbarCollapsed(true)}
                  className="flex h-9 w-8 items-center justify-center rounded-xl border border-white/10 bg-[#0B0F17] text-slate-400 hover:text-slate-100"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  title="Quitter le plein écran (Échap / F)"
                  aria-label="Quitter le plein écran"
                  onClick={() => toggleFullscreenWithBrowser(false)}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] px-2.5 text-xs font-medium text-slate-200 hover:border-amber-400/35 hover:text-amber-200"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Quitter</span>
                </button>
              </div>
            )}
          </div>

          {/* Tiroir coulissant Retour du Mentor */}
          {isMentorDrawerOpen && (
            <aside className="fixed inset-x-0 bottom-0 z-40 flex h-[52dvh] flex-col rounded-t-2xl border-t border-white/15 bg-[#131A26]/95 p-4 shadow-2xl backdrop-blur-md md:inset-y-0 md:right-0 md:left-auto md:h-auto md:w-[400px] md:rounded-t-none md:rounded-l-2xl md:border-t-0 md:border-l">
              {renderMentorPanelContent()}
            </aside>
          )}
        </div>

        {isNumWorksOpen && (
          <NumWorksCalculator
            onClose={() => setIsNumWorksOpen(false)}
            onOpenPythonLab={() => {
              setIsPythonLabOpen(true)
              setIsMentorDrawerOpen(false)
            }}
            onInsertGraphImage={(img) => {
              whiteboardRef.current?.insertImage(img)
              setTool('lasso')
            }}
          />
        )}

        {isPythonLabOpen && (
          <PythonLabDrawer
            contextNote={
              usingChallenge && activeSession
                ? `${activeSession.title} — ${activeSession.challenge.title}`
                : userNote
            }
            onCaptureSheet={captureCompressedSheetForPythonLab}
            onInsertImage={(img) => {
              whiteboardRef.current?.insertImage(img)
              setTool('lasso')
            }}
            onClose={() => setIsPythonLabOpen(false)}
          />
        )}

        {isThumbnailsOpen && activeNotebook && (
          <PageThumbnailsModal
            notebookTitle={activeNotebook.title}
            pages={pages}
            activePageId={activePageId}
            onSelectPage={(id) => void handleSelectPageById(id)}
            onAddPage={() => void handleAddPage()}
            onDuplicatePage={(id) => void handleDuplicatePageById(id)}
            onReorderPages={(ids) => void handleReorderPages(ids)}
            onDeletePage={(id) => void handleDeletePageById(id)}
            onClose={() => setIsThumbnailsOpen(false)}
          />
        )}
      </div>
    )
  }

  // =========================================================================
  // MODE NORMAL (AVEC NAVIGATION APP)
  // =========================================================================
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

      {/* Bandeau de liaison directe avec une fiche Explorer */}
      {activeSession && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/25 bg-emerald-500/8 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-xs text-emerald-200">
            <Link2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="shrink-0 font-medium text-emerald-300/90">Lié à :</span>
            <span className="truncate font-semibold text-slate-100">
              {activeSession.title}
            </span>
          </div>
          {onBackToExplore && (
            <button
              type="button"
              onClick={onBackToExplore}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-[#0B0F17]/80 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-400/50 hover:bg-emerald-500/15"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Retour à la fiche
            </button>
          )}
        </div>
      )}

      {/* Barre compacte Cahiers & Multi-pages */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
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
              <button
                type="button"
                title="Ouvrir la grille des miniatures"
                aria-label="Ouvrir la grille des miniatures"
                disabled={!dbReady}
                onClick={async () => {
                  await flushPendingSave()
                  setIsThumbnailsOpen(true)
                }}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-mono text-xs text-slate-200 transition-colors hover:bg-white/10 hover:text-emerald-300"
              >
                <LayoutGrid className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  Page {activePageIndex >= 0 ? activePageIndex + 1 : 1} /{' '}
                  {Math.max(1, pages.length)}
                </span>
              </button>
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

            <button
              type="button"
              onClick={() => setIsPythonLabOpen((prev) => !prev)}
              title="Labo Python (Pyodide : schémas & exos 0 token)"
              className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                isPythonLabOpen
                  ? 'border-amber-400/45 bg-amber-400/20 text-amber-200'
                  : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-amber-400/35 hover:text-amber-200'
              }`}
            >
              <span aria-hidden="true">🐍</span>
              <span>Labo Python</span>
            </button>

            <button
              type="button"
              onClick={() => setIsNumWorksOpen((prev) => !prev)}
              title="Calculatrice NumWorks flottante (0 token)"
              className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                isNumWorksOpen
                  ? 'border-[#FFB734]/60 bg-[#FFB734]/20 text-[#FFD07A]'
                  : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-[#FFB734]/45 hover:text-[#FFD07A]'
              }`}
            >
              <span aria-hidden="true">🧮</span>
              <span>NumWorks</span>
            </button>

            <button
              type="button"
              onClick={() => toggleFullscreenWithBrowser(true)}
              title="Passer en mode Plein écran (touche F)"
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Plein écran</span>
            </button>

            {/* Menu PDF : Importer / Exporter */}
            <input
              ref={pdfInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => void handlePdfFileChange(e)}
              className="hidden"
            />
            <div ref={pdfMenuRef} className="relative">
              <button
                type="button"
                disabled={!dbReady || Boolean(pdfStatus)}
                onClick={() => setIsPdfMenuOpen((prev) => !prev)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  isPdfMenuOpen
                    ? 'border-sky-400/45 bg-sky-500/15 text-sky-200'
                    : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-sky-400/35 hover:text-sky-200'
                }`}
              >
                <FileUp className="h-3.5 w-3.5 text-sky-300" />
                <span>PDF</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              {isPdfMenuOpen && (
                <div className="absolute top-10 right-0 z-50 w-60 rounded-2xl border border-white/15 bg-[#0E1420] p-2 shadow-2xl backdrop-blur-md">
                  <p className="px-2 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Importer un cours / TD
                  </p>
                  <button
                    type="button"
                    onClick={() => triggerPdfImport('new-notebook')}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/5"
                  >
                    <FileUp className="h-3.5 w-3.5 text-sky-300" />
                    <span>Nouveau cahier depuis un PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerPdfImport('append-active')}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/5"
                  >
                    <Plus className="h-3.5 w-3.5 text-emerald-300" />
                    <span>Ajouter au cahier actif</span>
                  </button>

                  <p className="mt-1.5 border-t border-white/10 px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Exporter en PDF (HD)
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleExportPdf('current')}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/5"
                  >
                    <FileDown className="h-3.5 w-3.5 text-amber-300" />
                    <span>Page actuelle (.pdf)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPdf('notebook')}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/5"
                  >
                    <FileDown className="h-3.5 w-3.5 text-emerald-300" />
                    <span>Tout le cahier ({pages.length} p.)</span>
                  </button>

                  <p className="mt-1.5 border-t border-white/10 px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Exporter en Image (PNG HD)
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleExportImages('current')}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/5"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-sky-300" />
                    <span>Page actuelle (.png)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportImages('notebook')}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-slate-200 transition-colors hover:bg-white/5"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-violet-300" />
                    <span>Toutes les pages ({pages.length} .png)</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Barre de progression Import / Export PDF */}
        {pdfStatus && (
          <div
            role="status"
            className="flex items-center gap-2.5 border-t border-sky-400/20 bg-sky-500/10 px-4 py-2 text-xs font-medium text-sky-200"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300" />
            <span>{pdfStatus}</span>
          </div>
        )}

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

            {/* Sauvegarde globale de tous les cahiers (Export / Import JSON) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
              <span className="text-[11px] text-slate-400">
                Sauvegarde complète IndexedDB (traits vectoriels + photos/PDF) :
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={backupInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleImportAtelierBackup(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => void handleExportAtelierBackup()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20"
                >
                  <FileDown className="h-3.5 w-3.5" />
                  Exporter tous les cahiers (.json)
                </button>
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:text-amber-200"
                >
                  <FileUp className="h-3.5 w-3.5 text-amber-300" />
                  Restaurer une sauvegarde (.json)
                </button>
              </div>
            </div>

            {backupNotice && (
              <div
                role="status"
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  backupNotice.ok
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                <span>{backupNotice.message}</span>
                <button
                  type="button"
                  onClick={() => setBackupNotice(null)}
                  className="shrink-0 underline opacity-80 hover:opacity-100"
                >
                  Fermer
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bandeau de contexte repliable */}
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
                  : userNote.trim() ||
                    'Mode libre — cliquez pour préciser un contexte optionnel'}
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
            <div className="flex flex-wrap items-center gap-2">
              {usingChallenge && (
                <button
                  type="button"
                  onClick={() => {
                    setIsBlankSheetMode((prev) => !prev)
                    setIsContextExpanded(true)
                  }}
                  aria-pressed={isBlankSheetMode}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    isBlankSheetMode
                      ? 'border-violet-400/45 bg-violet-500/20 text-violet-200'
                      : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-violet-400/35 hover:text-violet-200'
                  }`}
                >
                  <EyeOff className="h-3.5 w-3.5 text-violet-300" />
                  {isBlankSheetMode
                    ? 'Quitter Feuille Blanche'
                    : 'Mode Feuille Blanche (Test de mémoire)'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsFreeMode((prev) => !prev)}
                className="rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-slate-100"
              >
                {usingChallenge ? 'Passer en mode libre' : 'Revenir au défi actif'}
              </button>
            </div>
          )}
        </div>

        {isContextExpanded && (
          <div className="border-t border-white/10 px-4 py-3">
            {usingChallenge && activeSession ? (
              renderMissionBody()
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
        <section className="flex flex-col rounded-2xl border border-white/10 bg-[#131A26]">
          {/* Barre d'outils compacte (overflow-visible pour les popovers) */}
          <div className="flex flex-wrap items-center gap-2 rounded-t-2xl border-b border-white/10 bg-[#0E1420] px-3 py-2.5">
            {renderDrawingToolbarItems(false)}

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

          {/* Zone d'ardoise */}
          <div className="relative h-[440px] sm:h-[520px] lg:h-[580px]">
            <div className="h-full w-full">
              {activePage ? (
                <WhiteboardCanvas
                  ref={whiteboardRef}
                  pageId={activePage.id}
                  initialStrokes={activePage.strokes}
                  initialImages={activePage.images ?? []}
                  tool={tool}
                  color={activeColor}
                  size={activeSize}
                  shapeType={shapeType}
                  background={background}
                  paperColor={paperColor}
                  penOnly={penOnly}
                  eraserMode={eraserMode}
                  stylusButtonAction={stylusButtonAction}
                  showRuler={showRuler}
                  showProtractor={showProtractor}
                  onHistoryChange={handleHistoryChange}
                  onStrokesChange={handleStrokesChange}
                  onImagesChange={handleImagesChange}
                  onLassoAiAction={(action, ids) =>
                    void handleLassoAiAction(action, ids)
                  }
                  onAnalyzeImageRegion={(b64) => void handleAnalyzeImageRegion(b64)}
                  onCopySelection={handleCopySelection}
                  className="rounded-none"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#0B0F17] text-xs text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
                  Ouverture du cahier…
                </div>
              )}
            </div>

            {copyToast && (
              <div className="pointer-events-none absolute bottom-12 left-1/2 z-30 -translate-x-1/2 rounded-full border border-emerald-400/35 bg-[#0E1420]/95 px-3.5 py-1.5 text-xs font-medium text-emerald-300 shadow-lg backdrop-blur-md">
                Sélection copiée — cliquez sur Coller sur n&apos;importe quelle page
              </div>
            )}

            {activePage && historyState.isEmpty && (
              <div className="pointer-events-none absolute inset-x-0 bottom-12 flex justify-center px-4 sm:bottom-4">
                <span className="rounded-full border border-white/10 bg-[#0B0F17]/85 px-3.5 py-1.5 text-center text-xs text-slate-300 backdrop-blur-sm">
                  {penOnly
                    ? 'Stylet seul : écrivez au stylet · 1 doigt déplace · 2 doigts zooment'
                    : 'Cliquez sur Plein écran (F), ou collez une photo (Ctrl+V) pour annoter autour'}
                </span>
              </div>
            )}
          </div>

          {/* Barre d'action inférieure */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-white/10 bg-[#0E1420] px-4 py-3">
            <p className="text-xs text-slate-400">
              Source active : page complète (photos + annotations incluses) ou sélection au Lasso IA
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              {usingChallenge && activeSession && (
                <button
                  type="button"
                  disabled={isEvaluatingRecall}
                  onClick={() => void handleEvaluateActiveRecall()}
                  className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 ${
                    isBlankSheetMode
                      ? 'bg-violet-500 text-white hover:bg-violet-400'
                      : 'border border-violet-400/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25'
                  }`}
                >
                  {isEvaluatingRecall ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Évaluation en cours…
                    </>
                  ) : (
                    <>
                      <Brain className="h-4 w-4" />
                      {isBlankSheetMode
                        ? 'Évaluer ma restitution de mémoire'
                        : 'Évaluer (Rappel Actif /100)'}
                    </>
                  )}
                </button>
              )}

              {(!usingChallenge || !isBlankSheetMode) && (
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => void handleAnalyzeFull()}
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
              )}
            </div>
          </div>
        </section>

        {/* Colonne droite : Panneau Retour du Mentor */}
        <section className="flex flex-col rounded-2xl border border-white/10 bg-[#131A26] p-4 sm:p-5 lg:max-h-[700px]">
          {renderMentorPanelContent()}
        </section>
      </div>

      {isNumWorksOpen && (
        <NumWorksCalculator
          onClose={() => setIsNumWorksOpen(false)}
          onOpenPythonLab={() => {
            setIsPythonLabOpen(true)
            setIsMentorDrawerOpen(false)
          }}
          onInsertGraphImage={(img) => {
            whiteboardRef.current?.insertImage(img)
            setTool('lasso')
          }}
        />
      )}

      {isPythonLabOpen && (
        <PythonLabDrawer
          contextNote={
            usingChallenge && activeSession
              ? `${activeSession.title} — ${activeSession.challenge.title}`
              : userNote
          }
          onCaptureSheet={captureCompressedSheetForPythonLab}
          onInsertImage={(img) => {
            whiteboardRef.current?.insertImage(img)
            setTool('lasso')
          }}
          onClose={() => setIsPythonLabOpen(false)}
        />
      )}

      {isThumbnailsOpen && activeNotebook && (
        <PageThumbnailsModal
          notebookTitle={activeNotebook.title}
          pages={pages}
          activePageId={activePageId}
          onSelectPage={(id) => void handleSelectPageById(id)}
          onAddPage={() => void handleAddPage()}
          onDuplicatePage={(id) => void handleDuplicatePageById(id)}
          onReorderPages={(ids) => void handleReorderPages(ids)}
          onDeletePage={(id) => void handleDeletePageById(id)}
          onClose={() => setIsThumbnailsOpen(false)}
        />
      )}
    </div>
  )
}

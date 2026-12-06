import { useEffect, useMemo, useRef, useState } from 'react'
import html2canvas from 'html2canvas'
import {
  AlertCircle,
  BookMarked,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Code2,
  Copy,
  Dices,
  Eye,
  EyeOff,
  Loader2,
  Move3d,
  Pin,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  getPyodideStatus,
  runPythonScript,
  subscribePyodideStatus,
  updatePyodide3dView,
  type PyodideRuntimeStatus,
  type PythonExecutionResult,
} from '../services/pyodideService'
import {
  fixPythonLabScript,
  generatePythonLabScript,
  refinePythonLabScript,
  type PythonLabAiMode,
} from '../services/pythonLabAiService'
import {
  BUILTIN_PYTHON_TEMPLATES,
  deletePythonTemplate,
  getAllPythonTemplates,
  savePythonTemplate,
  type PythonLabTemplate,
  type PythonTemplateKind,
} from '../services/pythonTemplatesStorage'
import { MathMarkdown } from './MathMarkdown'

export interface PythonLabDrawerProps {
  contextNote?: string
  onCaptureSheet?: () => Promise<string | null>
  onInsertImage: (img: { src: string; width: number; height: number }) => void
  onClose: () => void
}

/**
 * Convertit proprement les balises HTML parasites éventuelles en Markdown pur
 * avant le rendu KaTeX pour ne jamais afficher de <br> ou <i> brut.
 */
function cleanExerciseMarkdown(raw: string): string {
  if (!raw) return ''
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/gi, '*$1*')
    .replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, '**$1**')
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<\/?[a-z][a-z0-9]*(?:\s+[^>]*)?>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function measurePngDataUrl(
  dataUrl: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const maxWorldWidth = 560
      const ratio =
        img.naturalWidth > maxWorldWidth ? maxWorldWidth / img.naturalWidth : 1
      resolve({
        width: Math.max(180, Math.round(img.naturalWidth * ratio)),
        height: Math.max(100, Math.round(img.naturalHeight * ratio)),
      })
    }
    img.onerror = () => resolve({ width: 480, height: 320 })
    img.src = dataUrl
  })
}

export function PythonLabDrawer({
  contextNote,
  onCaptureSheet,
  onInsertImage,
  onClose,
}: PythonLabDrawerProps) {
  const [activeTab, setActiveTab] = useState<'studio' | 'simulator' | 'templates'>(
    'studio',
  )
  const [pyStatus, setPyStatus] = useState<PyodideRuntimeStatus>(() =>
    getPyodideStatus(),
  )
  const [copiedImgIdx, setCopiedImgIdx] = useState<number | null>(null)
  const [simPasteToast, setSimPasteToast] = useState(false)

  // Interactive 3D camera state per figure index
  const [view3dMap, setView3dMap] = useState<
    Record<number, { elev: number; azim: number; zoom: number; origElev: number; origAzim: number }>
  >({})
  const [live3dUrls, setLive3dUrls] = useState<Record<number, string>>({})
  const [isUpdating3dIdx, setIsUpdating3dIdx] = useState<number | null>(null)
  const drag3dRef = useRef<{
    idx: number
    pointerId: number
    startX: number
    startY: number
    startElev: number
    startAzim: number
    lastRenderAt: number
  } | null>(null)

  // AI generation & refinement state
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiMode, setAiMode] = useState<PythonLabAiMode>('graph3d')
  const [noGraphExercise, setNoGraphExercise] = useState(false)
  const [useSheetVision, setUseSheetVision] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isRefining, setIsRefining] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)

  // Script & execution state
  const [scriptTitle, setScriptTitle] = useState(
    BUILTIN_PYTHON_TEMPLATES[0].title,
  )
  const [scriptSubject, setScriptSubject] = useState(
    BUILTIN_PYTHON_TEMPLATES[0].subject,
  )
  const [scriptKind, setScriptKind] = useState<PythonTemplateKind>(
    BUILTIN_PYTHON_TEMPLATES[0].kind,
  )
  const [code, setCode] = useState(BUILTIN_PYTHON_TEMPLATES[0].code)
  const [isCodeExpanded, setIsCodeExpanded] = useState(false)
  const [isRunning, setIsRunning] = useState(false)
  const [isFixing, setIsFixing] = useState(false)
  const [result, setResult] = useState<PythonExecutionResult | null>(null)
  const [showSolution, setShowSolution] = useState(false)
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null)
  const [isPinningStatement, setIsPinningStatement] = useState(false)
  const [statementPinnedToast, setStatementPinnedToast] = useState(false)
  const [savedToast, setSavedToast] = useState(false)

  // Hidden crisp light-mode clone node for high-DPI PNG statement capture
  const statementCaptureRef = useRef<HTMLDivElement | null>(null)

  // Templates library state
  const [templates, setTemplates] = useState<PythonLabTemplate[]>(() =>
    getAllPythonTemplates(),
  )
  const [kindFilter, setKindFilter] = useState<'all' | 'schema' | 'exercise'>(
    'all',
  )
  const [subjectFilter, setSubjectFilter] = useState<string>('all')

  useEffect(() => {
    return subscribePyodideStatus(setPyStatus)
  }, [])

  const subjects = useMemo(() => {
    const set = new Set<string>()
    for (const t of templates) {
      if (t.subject) set.add(t.subject)
    }
    return Array.from(set)
  }, [templates])

  const filteredTemplates = useMemo(() => {
    return templates.filter((t) => {
      if (kindFilter !== 'all' && t.kind !== kindFilter) return false
      if (subjectFilter !== 'all' && t.subject !== subjectFilter) return false
      return true
    })
  }, [templates, kindFilter, subjectFilter])

  const cleanStatement = useMemo(
    () => cleanExerciseMarkdown(result?.exerciseData?.statement ?? ''),
    [result?.exerciseData?.statement],
  )
  const cleanSolution = useMemo(
    () => cleanExerciseMarkdown(result?.exerciseData?.solution ?? ''),
    [result?.exerciseData?.solution],
  )

  const executeCode = async (targetCode: string) => {
    if (!targetCode.trim() || isRunning) return
    setIsRunning(true)
    setShowSolution(false)
    setAiError(null)
    try {
      const res = await runPythonScript(targetCode, setPyStatus)
      setResult(res)
      setLive3dUrls({})
      const next3d: Record<
        number,
        { elev: number; azim: number; zoom: number; origElev: number; origAzim: number }
      > = {}
      res.figures?.forEach((fig, idx) => {
        if (fig.is3d) {
          const elev = fig.elev ?? 30
          const azim = fig.azim ?? -60
          next3d[idx] = { elev, azim, zoom: 1, origElev: elev, origAzim: azim }
        }
      })
      setView3dMap(next3d)
    } finally {
      setIsRunning(false)
    }
  }

  const captureSheetIfEnabled = async (): Promise<string | null> => {
    if (!useSheetVision || !onCaptureSheet) return null
    try {
      return await onCaptureSheet()
    } catch {
      return null
    }
  }

  const handleGenerateAi = async () => {
    if ((!aiPrompt.trim() && !useSheetVision) || isGenerating || isRefining) return
    setIsGenerating(true)
    setAiError(null)
    try {
      const sheetImageBase64 = await captureSheetIfEnabled()
      const gen = await generatePythonLabScript({
        prompt: aiPrompt,
        mode: aiMode,
        noGraph: aiMode === 'exercise' ? noGraphExercise : false,
        contextNote,
        sheetImageBase64,
      })
      if (!gen.ok || !gen.code) {
        setAiError(gen.error || 'Impossible de générer le script.')
        return
      }
      setScriptTitle(gen.title || 'Script généré')
      setScriptSubject(gen.subject || 'Sciences')
      setScriptKind(aiMode === 'exercise' ? 'exercise' : 'schema')
      setCode(gen.code)
      setIsCodeExpanded(false)
      setActiveTab('studio')
      await executeCode(gen.code)
    } finally {
      setIsGenerating(false)
    }
  }

  const handleRefineAi = async () => {
    if (!aiPrompt.trim() || !code.trim() || isRefining || isGenerating) return
    setIsRefining(true)
    setAiError(null)
    try {
      const sheetImageBase64 = await captureSheetIfEnabled()
      const refined = await refinePythonLabScript(
        code,
        aiPrompt,
        sheetImageBase64,
      )
      if (!refined.ok || !refined.code) {
        setAiError(refined.error || 'Impossible d’ajuster le script.')
        return
      }
      setCode(refined.code)
      setAiPrompt('')
      await executeCode(refined.code)
    } finally {
      setIsRefining(false)
    }
  }

  const handleAutoFix = async () => {
    if (!result?.error || isFixing) return
    setIsFixing(true)
    setAiError(null)
    try {
      const fixed = await fixPythonLabScript(code, result.error)
      if (!fixed.ok || !fixed.code) {
        setAiError(fixed.error || 'Auto-correction impossible.')
        return
      }
      setCode(fixed.code)
      await executeCode(fixed.code)
    } finally {
      setIsFixing(false)
    }
  }

  const handleSaveTemplate = () => {
    if (!code.trim()) return
    const detectedKind: PythonTemplateKind =
      result?.exerciseData || code.includes('EXERCISE_DATA')
        ? 'exercise'
        : scriptKind
    savePythonTemplate({
      title: scriptTitle,
      kind: detectedKind,
      subject: scriptSubject,
      code,
    })
    setTemplates(getAllPythonTemplates())
    setSavedToast(true)
    window.setTimeout(() => setSavedToast(false), 2200)
  }

  const handleLaunchTemplate = async (tpl: PythonLabTemplate) => {
    setScriptTitle(tpl.title)
    setScriptSubject(tpl.subject)
    setScriptKind(tpl.kind)
    setCode(tpl.code)
    setIsCodeExpanded(false)
    setActiveTab('studio')
    await executeCode(tpl.code)
  }

  const handleDeleteTemplate = (id: string) => {
    setTemplates(deletePythonTemplate(id))
  }

  const handlePinFigure = async (
    dataUrl: string,
    idx: number,
    closeAfter = false,
  ) => {
    const dims = await measurePngDataUrl(dataUrl)
    onInsertImage({ src: dataUrl, width: dims.width, height: dims.height })
    setPinnedIdx(idx)
    window.setTimeout(() => setPinnedIdx(null), 1800)
    if (closeAfter) {
      onClose()
    }
  }

  const handleCopyFigureToClipboard = async (dataUrl: string, idx: number) => {
    try {
      const response = await fetch(dataUrl)
      const blob = await response.blob()
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        setCopiedImgIdx(idx)
        window.setTimeout(() => setCopiedImgIdx(null), 1800)
      }
    } catch {
      setAiError('Copie image non supportée sur ce navigateur (utilise "Coller sur la feuille").')
    }
  }

  const handlePasteCodeFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text.trim()) {
        // Strip markdown ```python fences automatically if copied from ChatGPT/Gemini/Claude
        const match = text.match(/```(?:python|py)?\s*([\s\S]*?)```/i)
        setCode((match?.[1] ?? text).trim())
        setSimPasteToast(true)
        window.setTimeout(() => setSimPasteToast(false), 1800)
      }
    } catch {
      setAiError('Autorise le presse-papiers ou colle directement dans la zone de code.')
    }
  }

  const apply3dViewUpdate = async (
    idx: number,
    elev: number,
    azim: number,
    zoom: number,
    highRes = false,
  ) => {
    setIsUpdating3dIdx(idx)
    try {
      const nextUrl = await updatePyodide3dView(idx, elev, azim, zoom, highRes)
      if (nextUrl) {
        setLive3dUrls((prev) => ({ ...prev, [idx]: nextUrl }))
      }
    } finally {
      setIsUpdating3dIdx((curr) => (curr === idx ? null : curr))
    }
  }

  const handle3dPointerDown = (
    idx: number,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    const cam = view3dMap[idx]
    if (!cam) return
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag3dRef.current = {
      idx,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startElev: cam.elev,
      startAzim: cam.azim,
      lastRenderAt: 0,
    }
  }

  const handle3dPointerMove = (
    idx: number,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    const drag = drag3dRef.current
    if (!drag || drag.idx !== idx || drag.pointerId !== e.pointerId) return
    e.stopPropagation()
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    const nextAzim = Math.round(drag.startAzim - dx * 0.65)
    const nextElev = Math.max(-85, Math.min(89, Math.round(drag.startElev + dy * 0.55)))
    const cam = view3dMap[idx]
    const zoom = cam?.zoom ?? 1

    setView3dMap((prev) => ({
      ...prev,
      [idx]: {
        ...(prev[idx] ?? { origElev: 30, origAzim: -60, zoom: 1 }),
        elev: nextElev,
        azim: nextAzim,
      },
    }))

    const now = performance.now()
    if (now - drag.lastRenderAt > 140) {
      drag.lastRenderAt = now
      void apply3dViewUpdate(idx, nextElev, nextAzim, zoom, false)
    }
  }

  const handle3dPointerUp = (
    idx: number,
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    const drag = drag3dRef.current
    if (!drag || drag.idx !== idx || drag.pointerId !== e.pointerId) return
    drag3dRef.current = null
    const cam = view3dMap[idx]
    if (cam) {
      void apply3dViewUpdate(idx, cam.elev, cam.azim, cam.zoom, true)
    }
  }

  const handle3dZoomStep = (idx: number, factor: number) => {
    const cam = view3dMap[idx]
    if (!cam) return
    const nextZoom = Math.max(0.4, Math.min(5, Number((cam.zoom * factor).toFixed(2))))
    setView3dMap((prev) => ({
      ...prev,
      [idx]: { ...cam, zoom: nextZoom },
    }))
    void apply3dViewUpdate(idx, cam.elev, cam.azim, nextZoom, true)
  }

  const handle3dReset = (idx: number) => {
    const cam = view3dMap[idx]
    if (!cam) return
    setView3dMap((prev) => ({
      ...prev,
      [idx]: { ...cam, elev: cam.origElev, azim: cam.origAzim, zoom: 1 },
    }))
    void apply3dViewUpdate(idx, cam.origElev, cam.origAzim, 1, true)
  }

  const handlePinStatementAsPng = async (closeAfter = false) => {
    const node = statementCaptureRef.current
    if (!node || !result?.exerciseData || isPinningStatement) return
    setIsPinningStatement(true)
    try {
      const canvas = await html2canvas(node, {
        backgroundColor: '#FFFFFF',
        scale: 2,
        logging: false,
        useCORS: true,
      })
      const dataUrl = canvas.toDataURL('image/png')
      const maxWorldWidth = 540
      const logicalW = canvas.width / 2
      const logicalH = canvas.height / 2
      const ratio = logicalW > maxWorldWidth ? maxWorldWidth / logicalW : 1
      const width = Math.max(220, Math.round(logicalW * ratio))
      const height = Math.max(80, Math.round(logicalH * ratio))
      canvas.width = 0
      canvas.height = 0

      onInsertImage({ src: dataUrl, width, height })
      setStatementPinnedToast(true)
      window.setTimeout(() => setStatementPinnedToast(false), 1800)
      if (closeAfter) {
        onClose()
      }
    } catch {
      setAiError('Impossible de capturer la carte d’énoncé en PNG.')
    } finally {
      setIsPinningStatement(false)
    }
  }

  const hasExerciseData = Boolean(
    result?.exerciseData || code.includes('EXERCISE_DATA'),
  )
  const isBusyAi = isGenerating || isRefining

  return (
    <aside
      aria-label="Labo Python (Pyodide)"
      className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-white/15 bg-[#0E1420]/98 shadow-2xl backdrop-blur-md md:w-[42%] lg:w-[38%] md:max-w-[540px]"
    >
      {/* En-tête */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/30 bg-amber-400/12 text-base">
            🐍
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
              Pyodide · 2D/3D · Schémas · Exos 0 token
            </p>
            <h2 className="truncate text-sm font-semibold text-slate-100">
              Labo Python Pro
            </h2>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le Labo Python"
          className="rounded-lg border border-white/10 bg-[#0B0F17] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Onglets */}
      <div className="grid grid-cols-3 gap-1 border-b border-white/10 bg-[#0B0F17]/75 p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('studio')}
          className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-colors ${
            activeTab === 'studio'
              ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
              : 'border border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>IA &amp; Code</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('simulator')}
          className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-colors ${
            activeTab === 'simulator'
              ? 'border border-sky-400/35 bg-sky-500/15 text-sky-200'
              : 'border border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
          <span>Simulateur</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('templates')}
          className={`inline-flex items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium transition-colors ${
            activeTab === 'templates'
              ? 'border border-amber-400/35 bg-amber-400/15 text-amber-200'
              : 'border border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <BookMarked className="h-3.5 w-3.5" />
          <span>Modèles ({templates.length})</span>
        </button>
      </div>

      {/* Contenu scrollable */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
        {activeTab === 'studio' || activeTab === 'simulator' ? (
          <>
            {/* Mode Simulateur libre : coller n'importe quel script Python (ChatGPT, Gemini, Claude...) */}
            {activeTab === 'simulator' && (
              <div className="space-y-2.5 rounded-xl border border-sky-400/30 bg-[#131A26] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold text-sky-200">
                      Simulateur Python libre (0 token)
                    </p>
                    <p className="text-[10px] text-slate-400">
                      Colle n&apos;importe quel code (numpy, scipy, matplotlib 2D/3D, sympy, pandas…)
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handlePasteCodeFromClipboard()}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
                    >
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      {simPasteToast ? 'Collé ✓' : 'Coller le code'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCode('')
                        setResult(null)
                      }}
                      className="rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-1 text-[11px] text-slate-400 hover:text-rose-300"
                    >
                      Vider
                    </button>
                  </div>
                </div>

                <textarea
                  rows={12}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  spellCheck={false}
                  placeholder={`# Colle ici un script Python généré par une IA ou écrit par toi :\nimport numpy as np\nimport matplotlib.pyplot as plt\n...`}
                  className="w-full resize-y rounded-xl border border-white/10 bg-[#0B0F17] p-2.5 font-mono text-[11px] leading-relaxed text-emerald-100 placeholder:text-slate-600 focus:border-sky-400/50 focus:outline-none"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isRunning || !code.trim()}
                    onClick={() => void executeCode(code)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-45"
                  >
                    {isRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    <span>Exécuter la simulation</span>
                  </button>

                  <button
                    type="button"
                    disabled={!code.trim()}
                    onClick={handleSaveTemplate}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs font-medium text-slate-200 hover:border-amber-400/40 hover:text-amber-200 disabled:opacity-45"
                  >
                    <Save className="h-3.5 w-3.5 text-amber-300" />
                    <span>{savedToast ? 'Sauvé ✓' : 'Sauver'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Barre de génération / ajustement IA (onglet IA & Code uniquement) */}
            {activeTab === 'studio' && (
              <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#131A26] p-3">
              {/* 3 Modes : Graphe/3D | Schéma technique | Exo aléatoire */}
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/10 bg-[#0B0F17] p-0.5">
                <button
                  type="button"
                  onClick={() => setAiMode('graph3d')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    aiMode === 'graph3d'
                      ? 'bg-sky-500/20 text-sky-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  📊 Graphe / 3D
                </button>
                <button
                  type="button"
                  onClick={() => setAiMode('schematic')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    aiMode === 'schematic'
                      ? 'bg-violet-500/20 text-violet-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  ⚡ Schéma tech.
                </button>
                <button
                  type="button"
                  onClick={() => setAiMode('exercise')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    aiMode === 'exercise'
                      ? 'bg-amber-400/20 text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  🎲 Exo aléatoire
                </button>
              </div>

              {/* Options compactes : Sans graphique + Vision opt-in */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {aiMode === 'exercise' ? (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={noGraphExercise}
                      onChange={(e) => setNoGraphExercise(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-amber-400"
                    />
                    <span>Sans graphique (calcul pur)</span>
                  </label>
                ) : (
                  <span className="text-[10px] text-slate-500">
                    {aiMode === 'schematic'
                      ? 'Circuits Élec, Thermo, RDM (patches)'
                      : 'Courbes 2D ou surfaces 3D (mplot3d)'}
                  </span>
                )}

                {onCaptureSheet && (
                  <button
                    type="button"
                    onClick={() => setUseSheetVision((prev) => !prev)}
                    aria-pressed={useSheetVision}
                    title="Envoyer une capture légère de ta feuille à Gemini (désactivé par défaut pour économiser les tokens)"
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                      useSheetVision
                        ? 'border-sky-400/45 bg-sky-500/18 text-sky-200'
                        : 'border-white/10 bg-[#0B0F17] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Eye className="h-3 w-3" />
                    <span>
                      {useSheetVision ? 'Feuille vue ✓' : 'Voir ma feuille'}
                    </span>
                  </button>
                )}
              </div>

              {/* Champ texte + Boutons Nouveau / Ajuster */}
              <textarea
                rows={2}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleGenerateAi()
                  }
                }}
                disabled={isBusyAi}
                placeholder={
                  aiMode === 'schematic'
                    ? 'Ex. Circuit RLC série avec flèches U_C, U_L et I… (ou consigne d’ajustement)'
                    : aiMode === 'exercise'
                      ? 'Ex. Exo aléatoire sur une équation différentielle 1er ordre… (ou « rends-le plus dur »)'
                      : 'Ex. Surface 3D potentiel électrique ou diagramme de Bode…'
                }
                className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none disabled:opacity-60"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusyAi || (!aiPrompt.trim() && !useSheetVision)}
                  onClick={() => void handleGenerateAi()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-45"
                >
                  {isGenerating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>Nouveau</span>
                </button>

                {code.trim().length > 0 && (
                  <button
                    type="button"
                    disabled={isBusyAi || !aiPrompt.trim()}
                    onClick={() => void handleRefineAi()}
                    title="Modifier le script actuel de façon ciblée sans tout régénérer"
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25 disabled:opacity-45"
                  >
                    {isRefining ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wrench className="h-3.5 w-3.5" />
                    )}
                    <span>Ajuster ce code</span>
                  </button>
                )}
              </div>
            </div>
            )}

            {aiError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{aiError}</span>
              </div>
            )}

            {/* Titre du script actif + Barre d'action (onglet IA & Code uniquement) */}
            {activeTab === 'studio' && (
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#131A26] p-3">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={scriptTitle}
                  onChange={(e) => setScriptTitle(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-slate-100 focus:outline-none"
                  aria-label="Titre du script"
                />
                <span className="shrink-0 rounded-full border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[10px] text-slate-400">
                  {scriptSubject}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isRunning || isBusyAi}
                  onClick={() => void executeCode(code)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
                >
                  {isRunning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : hasExerciseData ? (
                    <RefreshCw className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {hasExerciseData ? 'Nouvelles valeurs (0 token)' : 'Exécuter'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveTemplate}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-amber-400/40 hover:text-amber-200"
                >
                  {savedToast ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Sauvegardé ✓</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5 text-amber-300" />
                      <span>Sauvegarder</span>
                    </>
                  )}
                </button>

                {result?.error && (
                  <button
                    type="button"
                    disabled={isFixing}
                    onClick={() => void handleAutoFix()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    {isFixing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wrench className="h-3.5 w-3.5" />
                    )}
                    <span>Auto-corriger</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsCodeExpanded((prev) => !prev)}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-400 hover:bg-white/5 hover:text-slate-200"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span>Code</span>
                  {isCodeExpanded ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </div>

              {/* Éditeur de code repliable */}
              {isCodeExpanded && (
                <textarea
                  rows={11}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  spellCheck={false}
                  className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-[#0B0F17] p-2.5 font-mono text-[11px] leading-relaxed text-emerald-100 focus:border-emerald-400/50 focus:outline-none"
                />
              )}
            </div>
            )}

            {/* État d'initialisation Pyodide (1re fois uniquement) */}
            {(pyStatus === 'loading_runtime' || pyStatus === 'loading_packages') && (
              <div className="flex items-center gap-2.5 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-300" />
                <span>
                  {pyStatus === 'loading_runtime'
                    ? 'Initialisation de Python scientifique (1re fois uniquement)…'
                    : 'Chargement de numpy, matplotlib & sympy…'}
                </span>
              </div>
            )}

            {/* Erreur Python */}
            {result?.error && (
              <div className="space-y-1.5 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs text-rose-200">
                <p className="font-semibold text-rose-300">Erreur Python :</p>
                <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-rose-100/90">
                  {result.error}
                </pre>
              </div>
            )}

            {/* Zone Résultats : Figures PNG (2D & 3D interactif) + bouton Coller sur la feuille */}
            {result && result.images.length > 0 && (
              <div className="space-y-3">
                {result.images.map((rawImgUrl, idx) => {
                  const is3d = Boolean(result.figures?.[idx]?.is3d && view3dMap[idx])
                  const cam3d = view3dMap[idx]
                  const imgUrl = live3dUrls[idx] ?? rawImgUrl

                  return (
                    <div
                      key={idx}
                      className="overflow-hidden rounded-xl border border-white/15 bg-white shadow-md"
                    >
                      {is3d && cam3d ? (
                        <div className="relative">
                          {/* Barre HUD 3D interactif */}
                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 bg-slate-100 px-2.5 py-1.5 text-[10px] text-slate-700">
                            <span className="inline-flex items-center gap-1 font-semibold text-sky-700">
                              <Move3d className="h-3.5 w-3.5" />
                              3D interactif · Glisser pour tourner
                            </span>
                            <div className="flex items-center gap-1">
                              <span className="font-mono text-[10px] text-slate-500">
                                {Math.round(cam3d.azim)}° / {Math.round(cam3d.elev)}° · {cam3d.zoom.toFixed(1)}×
                              </span>
                              <button
                                type="button"
                                onClick={() => handle3dZoomStep(idx, 1.35)}
                                title="Zoomer dans la 3D"
                                className="rounded bg-white p-1 text-slate-700 shadow-sm hover:bg-sky-100"
                              >
                                <ZoomIn className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handle3dZoomStep(idx, 0.74)}
                                title="Dézoomer"
                                className="rounded bg-white p-1 text-slate-700 shadow-sm hover:bg-sky-100"
                              >
                                <ZoomOut className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handle3dReset(idx)}
                                title="Réinitialiser la vue 3D"
                                className="rounded bg-white p-1 text-slate-700 shadow-sm hover:bg-amber-100"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div
                            onPointerDown={(e) => handle3dPointerDown(idx, e)}
                            onPointerMove={(e) => handle3dPointerMove(idx, e)}
                            onPointerUp={(e) => handle3dPointerUp(idx, e)}
                            onWheel={(e) => {
                              e.preventDefault()
                              handle3dZoomStep(idx, e.deltaY < 0 ? 1.18 : 0.85)
                            }}
                            style={{ touchAction: 'none' }}
                            className="relative cursor-grab select-none active:cursor-grabbing"
                          >
                            <img
                              src={imgUrl}
                              alt={`Figure 3D interactive ${idx + 1}`}
                              draggable={false}
                              className="block h-auto w-full object-contain"
                            />
                            {isUpdating3dIdx === idx && (
                              <span className="pointer-events-none absolute right-2 bottom-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] text-white backdrop-blur-sm">
                                Mise à jour 3D…
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <img
                          src={imgUrl}
                          alt={`Figure Python ${idx + 1}`}
                          className="block h-auto w-full object-contain"
                        />
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-[#0E1420] px-3 py-2">
                        <span className="text-[11px] text-slate-400">
                          {is3d ? `Vue 3D #${idx + 1}` : `Figure #${idx + 1}`} (PNG 150 DPI)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyFigureToClipboard(imgUrl, idx)}
                            title="Copier l'image dans le presse-papiers"
                            className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-[#131A26] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/40 hover:text-sky-200"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            <span>{copiedImgIdx === idx ? 'Copié ✓' : 'Copier'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePinFigure(imgUrl, idx, false)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                          >
                            <Pin className="h-3.5 w-3.5" />
                            {pinnedIdx === idx
                              ? 'Collé ✓'
                              : is3d
                                ? 'Coller cet angle'
                                : 'Coller sur la feuille'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Sortie HTML / SVG interactive optionnelle (HTML_OUTPUT) */}
            {result?.htmlOutput && (
              <div className="overflow-hidden rounded-xl border border-white/15 bg-white">
                <iframe
                  title="Visualisation HTML/SVG"
                  sandbox="allow-scripts"
                  srcDoc={result.htmlOutput}
                  className="h-72 w-full border-0"
                />
              </div>
            )}

            {/* Carte Exercice aléatoire (EXERCISE_DATA) + Coller l'énoncé en PNG */}
            {result?.exerciseData && (
              <div className="space-y-3 rounded-xl border border-amber-400/25 bg-[#131A26] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Dices className="h-4 w-4 shrink-0 text-amber-300" />
                    <h3 className="text-sm font-semibold text-amber-200">
                      {cleanExerciseMarkdown(result.exerciseData.title)}
                    </h3>
                  </div>
                </div>

                <MathMarkdown
                  content={cleanStatement}
                  className="text-xs text-slate-200"
                />

                {/* Boutons Coller l'énoncé sur la feuille (PNG haute netteté sans correction) */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isPinningStatement}
                    onClick={() => void handlePinStatementAsPng(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {isPinningStatement ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Pin className="h-3.5 w-3.5" />
                    )}
                    {statementPinnedToast
                      ? 'Énoncé collé ✓'
                      : "Coller l'énoncé sur la feuille"}
                  </button>

                  <button
                    type="button"
                    disabled={isPinningStatement}
                    onClick={() => void handlePinStatementAsPng(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/22 disabled:opacity-50"
                  >
                    Coller &amp; travailler
                  </button>
                </div>

                {cleanSolution && (
                  <div className="border-t border-white/10 pt-2.5">
                    <button
                      type="button"
                      onClick={() => setShowSolution((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-3 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20"
                    >
                      {showSolution ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" />
                          Masquer la correction
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          Révéler la correction
                        </>
                      )}
                    </button>

                    {showSolution && (
                      <div className="mt-3 rounded-xl border border-emerald-400/20 bg-[#0B0F17]/80 p-3">
                        <MathMarkdown
                          content={cleanSolution}
                          className="text-xs text-slate-200"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Console stdout */}
            {result?.stdout.trim() && (
              <div className="rounded-xl border border-white/10 bg-[#0B0F17] p-3">
                <p className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  <Terminal className="h-3 w-3 text-emerald-400" />
                  Console stdout
                </p>
                <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-emerald-200">
                  {result.stdout.trim()}
                </pre>
              </div>
            )}
          </>
        ) : (
          /* Onglet 2 : Mes Générateurs (0 token) */
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'schema', 'exercise'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    kindFilter === k
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/10 bg-[#131A26] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {k === 'all'
                    ? 'Tous'
                    : k === 'schema'
                      ? '📊 Schémas / 3D'
                      : '🎲 Exos aléatoires'}
                </button>
              ))}
              {subjects.length > 1 && (
                <select
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                  className="ml-auto rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                >
                  <option value="all">Toutes matières</option>
                  {subjects.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-2.5">
              {filteredTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col gap-2 rounded-xl border border-white/10 bg-[#131A26] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="mb-1 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-white/10 bg-[#0B0F17] px-2 py-0.5 text-[10px] text-slate-300">
                          {tpl.subject}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            tpl.kind === 'exercise'
                              ? 'bg-amber-400/15 text-amber-200'
                              : 'bg-sky-500/15 text-sky-200'
                          }`}
                        >
                          {tpl.kind === 'exercise' ? 'Exo aléatoire' : 'Schéma'}
                        </span>
                        {tpl.isBuiltIn && (
                          <span className="text-[10px] text-emerald-400/80">
                            Intégré · 0 token
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-100">
                        {tpl.title}
                      </p>
                    </div>

                    {!tpl.isBuiltIn && (
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl.id)}
                        aria-label={`Supprimer ${tpl.title}`}
                        className="rounded-lg p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleLaunchTemplate(tpl)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/22"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Lancer maintenant (0 token)
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Nœud hors-écran fond blanc haute netteté pour capturer l'énoncé seul en PNG */}
      {result?.exerciseData && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-9999px',
            top: 0,
            width: '540px',
            pointerEvents: 'none',
          }}
        >
          <div
            ref={statementCaptureRef}
            style={{
              backgroundColor: '#FFFFFF',
              color: '#0F172A',
              border: '1.5px solid #CBD5E1',
              borderRadius: '14px',
              padding: '18px 22px',
              fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
            }}
          >
            <div
              style={{
                fontSize: '15px',
                fontWeight: 700,
                color: '#0F172A',
                marginBottom: '10px',
                paddingBottom: '8px',
                borderBottom: '1px solid #E2E8F0',
              }}
            >
              {cleanExerciseMarkdown(result.exerciseData.title)}
            </div>
            <div style={{ fontSize: '13.5px', lineHeight: 1.55, color: '#1E293B' }}>
              <MathMarkdown
                content={cleanStatement}
                className="text-[13.5px] text-slate-900 [&_*]:text-slate-900"
              />
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}

import { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  BookMarked,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Dices,
  Eye,
  EyeOff,
  Loader2,
  Pin,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import {
  getPyodideStatus,
  runPythonScript,
  subscribePyodideStatus,
  type PyodideRuntimeStatus,
  type PythonExecutionResult,
} from '../services/pyodideService'
import {
  fixPythonLabScript,
  generatePythonLabScript,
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
  onInsertImage: (img: { src: string; width: number; height: number }) => void
  onClose: () => void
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
        height: Math.max(120, Math.round(img.naturalHeight * ratio)),
      })
    }
    img.onerror = () => resolve({ width: 480, height: 320 })
    img.src = dataUrl
  })
}

export function PythonLabDrawer({
  contextNote,
  onInsertImage,
  onClose,
}: PythonLabDrawerProps) {
  const [activeTab, setActiveTab] = useState<'studio' | 'templates'>('studio')
  const [pyStatus, setPyStatus] = useState<PyodideRuntimeStatus>(() =>
    getPyodideStatus(),
  )

  // AI generation state
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiKind, setAiKind] = useState<'schema' | 'exercise'>('schema')
  const [isGenerating, setIsGenerating] = useState(false)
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
  const [savedToast, setSavedToast] = useState(false)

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

  const executeCode = async (targetCode: string) => {
    if (!targetCode.trim() || isRunning) return
    setIsRunning(true)
    setShowSolution(false)
    setAiError(null)
    try {
      const res = await runPythonScript(targetCode, setPyStatus)
      setResult(res)
    } finally {
      setIsRunning(false)
    }
  }

  const handleGenerateAi = async () => {
    if (!aiPrompt.trim() || isGenerating) return
    setIsGenerating(true)
    setAiError(null)
    try {
      const gen = await generatePythonLabScript(aiPrompt, aiKind, contextNote)
      if (!gen.ok || !gen.code) {
        setAiError(gen.error || 'Impossible de générer le script.')
        return
      }
      setScriptTitle(gen.title || 'Script généré')
      setScriptSubject(gen.subject || 'Sciences')
      setScriptKind(aiKind)
      setCode(gen.code)
      setIsCodeExpanded(false)
      setActiveTab('studio')
      await executeCode(gen.code)
    } finally {
      setIsGenerating(false)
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

  const handlePinFigure = async (dataUrl: string, idx: number) => {
    const dims = await measurePngDataUrl(dataUrl)
    onInsertImage({ src: dataUrl, width: dims.width, height: dims.height })
    setPinnedIdx(idx)
    window.setTimeout(() => setPinnedIdx(null), 1800)
  }

  const hasExerciseData = Boolean(
    result?.exerciseData || code.includes('EXERCISE_DATA'),
  )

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
              Pyodide · numpy · matplotlib · sympy
            </p>
            <h2 className="truncate text-sm font-semibold text-slate-100">
              Labo Python &amp; Générateurs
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
      <div className="grid grid-cols-2 gap-1 border-b border-white/10 bg-[#0B0F17]/75 p-1.5">
        <button
          type="button"
          onClick={() => setActiveTab('studio')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === 'studio'
              ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
              : 'border border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Atelier Code &amp; IA</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('templates')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === 'templates'
              ? 'border border-amber-400/35 bg-amber-400/15 text-amber-200'
              : 'border border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <BookMarked className="h-3.5 w-3.5" />
          <span>Mes Générateurs ({templates.length})</span>
        </button>
      </div>

      {/* Contenu scrollable */}
      <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
        {activeTab === 'studio' ? (
          <>
            {/* Barre de génération IA rapide (Éco-Tokens) */}
            <div className="space-y-2 rounded-xl border border-white/10 bg-[#131A26] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-white/10 bg-[#0B0F17] p-0.5">
                  <button
                    type="button"
                    onClick={() => setAiKind('schema')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      aiKind === 'schema'
                        ? 'bg-sky-500/20 text-sky-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    📊 Schéma
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiKind('exercise')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      aiKind === 'exercise'
                        ? 'bg-amber-400/20 text-amber-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    🎲 Exo aléatoire
                  </button>
                </div>
                <span className="text-[10px] text-slate-500">Éco-tokens</span>
              </div>

              <div className="flex items-end gap-2">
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
                  disabled={isGenerating}
                  placeholder={
                    aiKind === 'schema'
                      ? 'Ex. Diagramme de Bode d’un filtre passe-bas 1er ordre f_c = 1 kHz…'
                      : 'Ex. Exo aléatoire sur un circuit RLC série ou une poutre encastrée…'
                  }
                  className="min-w-0 flex-1 resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={isGenerating || !aiPrompt.trim()}
                  onClick={() => void handleGenerateAi()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-45"
                >
                  {isGenerating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>Générer</span>
                </button>
              </div>
            </div>

            {aiError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{aiError}</span>
              </div>
            )}

            {/* Titre du script actif + Barre d'action */}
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
                  disabled={isRunning || isGenerating}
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

            {/* Zone Résultats : Figures PNG + bouton Coller sur la feuille */}
            {result && result.images.length > 0 && (
              <div className="space-y-3">
                {result.images.map((imgUrl, idx) => (
                  <div
                    key={idx}
                    className="overflow-hidden rounded-xl border border-white/15 bg-white shadow-md"
                  >
                    <img
                      src={imgUrl}
                      alt={`Figure Python ${idx + 1}`}
                      className="block h-auto w-full object-contain"
                    />
                    <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-[#0E1420] px-3 py-2">
                      <span className="text-[11px] text-slate-400">
                        Figure #{idx + 1} (PNG 150 DPI)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handlePinFigure(imgUrl, idx)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                      >
                        <Pin className="h-3.5 w-3.5" />
                        {pinnedIdx === idx
                          ? 'Collé sur la feuille ✓'
                          : 'Coller sur la feuille'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Carte Exercice aléatoire (EXERCISE_DATA) */}
            {result?.exerciseData && (
              <div className="space-y-3 rounded-xl border border-amber-400/25 bg-[#131A26] p-4">
                <div className="flex items-center gap-2">
                  <Dices className="h-4 w-4 text-amber-300" />
                  <h3 className="text-sm font-semibold text-amber-200">
                    {result.exerciseData.title}
                  </h3>
                </div>

                <MathMarkdown
                  content={result.exerciseData.statement}
                  className="text-xs text-slate-200"
                />

                {result.exerciseData.solution && (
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
                          content={result.exerciseData.solution}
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
                      ? '📊 Schémas'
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
    </aside>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BatteryFull,
  Calculator,
  Check,
  Copy,
  CornerDownLeft,
  Home,
  Maximize2,
  Minimize2,
  Pin,
  Power,
  X,
} from 'lucide-react'
import {
  binomialCdf,
  binomialPmf,
  computeStatistics,
  evaluateCalculation,
  evaluateRawNumber,
  formatApproxNumber,
  normalBetween,
  normalCdf,
  PHYSICAL_CONSTANTS,
  solveLinearSystem,
  solveNumericEquation,
  solveQuadratic,
  type AngleMode,
} from '../services/numworksEngine'
import { runPythonScript } from '../services/pyodideService'

export interface NumWorksCalculatorProps {
  onClose: () => void
  onOpenPythonLab: () => void
  onInsertGraphImage: (img: { src: string; width: number; height: number }) => void
}

type NumWorksAppId =
  | 'home'
  | 'calc'
  | 'graph'
  | 'stats'
  | 'prob'
  | 'equations'

interface CalcHistoryEntry {
  id: string
  expr: string
  approx: string
  exact?: string
  value?: number
  error?: string
}

const HISTORY_STORAGE_KEY = 'tafakkur_numworks_history_v1'
const VARS_STORAGE_KEY = 'tafakkur_numworks_vars_v1'

const APP_TITLES: Record<NumWorksAppId, string> = {
  home: 'APPLICATIONS',
  calc: 'CALCULS',
  graph: 'GRAPHEUR',
  stats: 'STATISTIQUES',
  prob: 'PROBABILITÉS',
  equations: 'ÉQUATIONS',
}

const HOME_GRID_APPS: Array<{
  id: NumWorksAppId | 'python'
  label: string
  icon: string
}> = [
  { id: 'calc', label: 'Calculs', icon: '+ − × =' },
  { id: 'graph', label: 'Grapheur', icon: '📈' },
  { id: 'python', label: 'Python', icon: '🐍' },
  { id: 'stats', label: 'Statistiques', icon: '📊' },
  { id: 'prob', label: 'Probabilités', icon: '🔔' },
  { id: 'equations', label: 'Équations', icon: 'X=' },
]

function loadSavedHistory(): CalcHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.slice(-40) : []
  } catch {
    return []
  }
}

function loadSavedVars(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(VARS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function NumWorksCalculator({
  onClose,
  onOpenPythonLab,
  onInsertGraphImage,
}: NumWorksCalculatorProps) {
  // Position, drag, size & minimized pill
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: Math.max(12, Math.min(window.innerWidth - 320, window.innerWidth - 336)),
    y: 68,
  }))
  const [isComfortSize, setIsComfortSize] = useState(false)
  const [isMinimized, setIsMinimized] = useState(false)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    origX: number
    origY: number
  } | null>(null)

  // Core NumWorks state
  const [activeApp, setActiveApp] = useState<NumWorksAppId>('calc')
  const [homeFocusIdx, setHomeFocusIdx] = useState(0)
  const [angleMode, setAngleMode] = useState<AngleMode>('DEG')
  const [shiftActive, setShiftActive] = useState(false)
  const [alphaActive, setAlphaActive] = useState(false)
  const [lcdOverlay, setLcdOverlay] = useState<'none' | 'toolbox' | 'vars'>('none')

  // Calc app state
  const [input, setInput] = useState('')
  const [cursorPos, setCursorPos] = useState(0)
  const [history, setHistory] = useState<CalcHistoryEntry[]>(() => loadSavedHistory())
  const [historyNavIdx, setHistoryNavIdx] = useState<number | null>(null)
  const [vars, setVars] = useState<Record<string, number>>(() => loadSavedVars())
  const [copiedToast, setCopiedToast] = useState(false)
  const historyEndRef = useRef<HTMLDivElement | null>(null)

  // Grapher app state
  const [fn1, setFn1] = useState('sin(x)')
  const [fn2, setFn2] = useState('')
  const [graphBounds, setGraphBounds] = useState({
    xMin: -10,
    xMax: 10,
    yMin: -6,
    yMax: 6,
  })
  const [graphPinnedToast, setGraphPinnedToast] = useState(false)
  const graphCanvasRef = useRef<HTMLCanvasElement | null>(null)

  // Equations app state
  const [eqTab, setEqTab] = useState<'quad' | 'sys2' | 'num'>('quad')
  const [qa, setQa] = useState('1')
  const [qb, setQb] = useState('-3')
  const [qc, setQc] = useState('2')
  const [sys2, setSys2] = useState({
    a1: '2',
    b1: '1',
    c1: '5',
    a2: '1',
    b2: '-1',
    c2: '1',
  })
  const [numEq, setNumEq] = useState('cos(x) = x')
  const [numRange, setNumRange] = useState({ min: '-10', max: '10' })
  const [sympyResult, setSympyResult] = useState<string | null>(null)
  const [isRunningSympy, setIsRunningSympy] = useState(false)

  // Stats app state
  const [statsInput, setStatsInput] = useState('12, 15, 14, 18, 16, 15, 19')

  // Probabilities app state
  const [probDist, setProbDist] = useState<'normal' | 'binomial'>('normal')
  const [normMu, setNormMu] = useState('0')
  const [normSigma, setNormSigma] = useState('1')
  const [normA, setNormA] = useState('-1')
  const [normB, setNormB] = useState('1.96')
  const [binomN, setBinomN] = useState('10')
  const [binomP, setBinomP] = useState('0.5')
  const [binomK, setBinomK] = useState('5')

  const lastNumericAns =
    [...history].reverse().find((h) => typeof h.value === 'number')?.value ?? 0

  // Persist history & vars
  useEffect(() => {
    try {
      window.localStorage.setItem(
        HISTORY_STORAGE_KEY,
        JSON.stringify(history.slice(-40)),
      )
    } catch {
      // ignore storage errors
    }
  }, [history])

  useEffect(() => {
    try {
      window.localStorage.setItem(VARS_STORAGE_KEY, JSON.stringify(vars))
    } catch {
      // ignore storage errors
    }
  }, [vars])

  useEffect(() => {
    if (activeApp === 'calc') {
      historyEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [history.length, activeApp])

  // Render Grapher canvas
  useEffect(() => {
    if (activeApp !== 'graph' || isMinimized) return
    const canvas = graphCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = canvas.width
    const h = canvas.height
    const { xMin, xMax, yMin, yMax } = graphBounds
    const toPxX = (x: number) => ((x - xMin) / (xMax - xMin)) * w
    const toPxY = (y: number) => h - ((y - yMin) / (yMax - yMin)) * h

    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)

    // Light grid
    ctx.strokeStyle = '#E2E8F0'
    ctx.lineWidth = 1
    const xStep = Math.pow(10, Math.floor(Math.log10((xMax - xMin) / 4)))
    const yStep = Math.pow(10, Math.floor(Math.log10((yMax - yMin) / 4)))
    for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax; x += xStep) {
      const px = toPxX(x)
      ctx.beginPath()
      ctx.moveTo(px, 0)
      ctx.lineTo(px, h)
      ctx.stroke()
    }
    for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax; y += yStep) {
      const py = toPxY(y)
      ctx.beginPath()
      ctx.moveTo(0, py)
      ctx.lineTo(w, py)
      ctx.stroke()
    }

    // Axes
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 1.5
    if (xMin <= 0 && xMax >= 0) {
      const px0 = toPxX(0)
      ctx.beginPath()
      ctx.moveTo(px0, 0)
      ctx.lineTo(px0, h)
      ctx.stroke()
    }
    if (yMin <= 0 && yMax >= 0) {
      const py0 = toPxY(0)
      ctx.beginPath()
      ctx.moveTo(0, py0)
      ctx.lineTo(w, py0)
      ctx.stroke()
    }

    // Plot helper
    const plotExpr = (expr: string, color: string) => {
      if (!expr.trim()) return
      ctx.strokeStyle = color
      ctx.lineWidth = 2.2
      ctx.beginPath()
      let started = false
      const samples = 260
      for (let i = 0; i <= samples; i += 1) {
        const x = xMin + (i / samples) * (xMax - xMin)
        try {
          const y = evaluateRawNumber(expr, { angleMode, x, vars })
          if (!Number.isFinite(y) || Math.abs(y) > (yMax - yMin) * 20) {
            started = false
            continue
          }
          const px = toPxX(x)
          const py = toPxY(y)
          if (!started) {
            ctx.moveTo(px, py)
            started = true
          } else {
            ctx.lineTo(px, py)
          }
        } catch {
          started = false
        }
      }
      ctx.stroke()
    }

    plotExpr(fn1, '#F97316')
    plotExpr(fn2, '#0284C7')
  }, [activeApp, isMinimized, fn1, fn2, graphBounds, angleMode, vars])

  // Input manipulation helpers
  const insertText = useCallback(
    (snippet: string) => {
      if (activeApp !== 'calc') {
        setActiveApp('calc')
      }
      setLcdOverlay('none')
      setHistoryNavIdx(null)
      setInput((prev) => {
        const posClamped = Math.max(0, Math.min(prev.length, cursorPos))
        const next = prev.slice(0, posClamped) + snippet + prev.slice(posClamped)
        setCursorPos(posClamped + snippet.length)
        return next
      })
      setShiftActive(false)
      setAlphaActive(false)
    },
    [activeApp, cursorPos],
  )

  const handleBackspace = useCallback(() => {
    if (shiftActive) {
      setInput('')
      setCursorPos(0)
      setShiftActive(false)
      return
    }
    setInput((prev) => {
      if (cursorPos <= 0) return prev
      const next = prev.slice(0, cursorPos - 1) + prev.slice(cursorPos)
      setCursorPos(cursorPos - 1)
      return next
    })
  }, [cursorPos, shiftActive])

  const handleExecute = useCallback(() => {
    setShiftActive(false)
    setAlphaActive(false)
    setLcdOverlay('none')

    if (activeApp === 'home') {
      const target = HOME_GRID_APPS[homeFocusIdx]
      if (target) {
        if (target.id === 'python') {
          onOpenPythonLab()
        } else {
          setActiveApp(target.id)
        }
      }
      return
    }

    if (activeApp !== 'calc') return
    const trimmed = input.trim()
    if (!trimmed) return

    const res = evaluateCalculation(trimmed, {
      angleMode,
      ans: lastNumericAns,
      vars,
    })

    const entry: CalcHistoryEntry = res.ok
      ? {
          id: `nw-${Date.now()}`,
          expr: trimmed,
          approx: res.approx ?? '0',
          exact: res.exact,
          value: res.value,
        }
      : {
          id: `nw-${Date.now()}`,
          expr: trimmed,
          approx: '',
          error: res.error || 'Erreur',
        }

    setHistory((prev) => [...prev.slice(-39), entry])
    setInput('')
    setCursorPos(0)
    setHistoryNavIdx(null)
  }, [activeApp, angleMode, homeFocusIdx, input, lastNumericAns, onOpenPythonLab, vars])

  // Physical keyboard support (only when not focused in a form input/textarea)
  useEffect(() => {
    if (isMinimized) return
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (activeApp !== 'calc') return

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault()
        insertText(e.key)
      } else if (e.key === '+' || e.key === '-' || e.key === '(' || e.key === ')' || e.key === '.' || e.key === '^' || e.key === ',') {
        e.preventDefault()
        insertText(e.key === '-' ? '−' : e.key)
      } else if (e.key === '*') {
        e.preventDefault()
        insertText('×')
      } else if (e.key === '/') {
        e.preventDefault()
        insertText('÷')
      } else if (e.key === 'Enter') {
        e.preventDefault()
        handleExecute()
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        handleBackspace()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setCursorPos((p) => Math.max(0, p - 1))
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        setCursorPos((p) => Math.min(input.length, p + 1))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isMinimized, activeApp, insertText, handleExecute, handleBackspace, input.length])

  // Drag handlers (PointerEvents -> works with mouse, finger, and stylus without touching canvas underneath)
  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    }
  }

  const handleDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return
    e.stopPropagation()
    const dx = e.clientX - dragRef.current.startX
    const dy = e.clientY - dragRef.current.startY
    const width = isMinimized ? 150 : isComfortSize ? 360 : 304
    const nextX = Math.max(6, Math.min(window.innerWidth - width - 6, dragRef.current.origX + dx))
    const nextY = Math.max(6, Math.min(window.innerHeight - 70, dragRef.current.origY + dy))
    setPos({ x: nextX, y: nextY })
  }

  const handleDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null
    }
  }

  // D-Pad actions
  const handleDpad = (dir: 'left' | 'right' | 'up' | 'down') => {
    if (activeApp === 'home') {
      setHomeFocusIdx((idx) => {
        if (dir === 'left') return (idx + 5) % 6
        if (dir === 'right') return (idx + 1) % 6
        if (dir === 'up') return (idx + 3) % 6
        return (idx + 3) % 6
      })
      return
    }
    if (activeApp === 'graph') {
      setGraphBounds((b) => {
        const dx = (b.xMax - b.xMin) * 0.15
        const dy = (b.yMax - b.yMin) * 0.15
        if (dir === 'left') return { ...b, xMin: b.xMin - dx, xMax: b.xMax - dx }
        if (dir === 'right') return { ...b, xMin: b.xMin + dx, xMax: b.xMax + dx }
        if (dir === 'up') return { ...b, yMin: b.yMin + dy, yMax: b.yMax + dy }
        return { ...b, yMin: b.yMin - dy, yMax: b.yMax - dy }
      })
      return
    }
    if (activeApp === 'calc') {
      if (dir === 'left') setCursorPos((p) => Math.max(0, p - 1))
      if (dir === 'right') setCursorPos((p) => Math.min(input.length, p + 1))
      if (dir === 'up' && history.length > 0) {
        const nextIdx =
          historyNavIdx === null
            ? history.length - 1
            : Math.max(0, historyNavIdx - 1)
        setHistoryNavIdx(nextIdx)
        const expr = history[nextIdx]?.expr ?? ''
        setInput(expr)
        setCursorPos(expr.length)
      }
      if (dir === 'down' && historyNavIdx !== null) {
        if (historyNavIdx >= history.length - 1) {
          setHistoryNavIdx(null)
          setInput('')
          setCursorPos(0)
        } else {
          const nextIdx = historyNavIdx + 1
          setHistoryNavIdx(nextIdx)
          const expr = history[nextIdx]?.expr ?? ''
          setInput(expr)
          setCursorPos(expr.length)
        }
      }
    }
  }

  const handleCopyLastResult = async () => {
    const last = [...history].reverse().find((h) => !h.error && h.approx)
    if (!last) return
    try {
      await navigator.clipboard.writeText(last.approx)
      setCopiedToast(true)
      window.setTimeout(() => setCopiedToast(false), 1600)
    } catch {
      // ignore clipboard error
    }
  }

  const handlePinGraphToSheet = () => {
    const canvas = graphCanvasRef.current
    if (!canvas) return
    const src = canvas.toDataURL('image/png')
    onInsertGraphImage({ src, width: 420, height: 260 })
    setGraphPinnedToast(true)
    window.setTimeout(() => setGraphPinnedToast(false), 1800)
  }

  const handleSympySolve = async () => {
    if (isRunningSympy || !numEq.trim()) return
    setIsRunningSympy(true)
    setSympyResult(null)
    try {
      const parts = numEq.split('=')
      const lhs = (parts[0] ?? '').trim().replace(/\^/g, '**')
      const rhs = (parts[1] ?? '0').trim().replace(/\^/g, '**')
      const pyCode = `import sympy as sp
x = sp.Symbol('x')
eq = sp.Eq(${lhs}, ${rhs})
sols = sp.solve(eq, x)
print("Solutions SymPy :", sols if sols else "Aucune solution analytique trouvée")`
      const res = await runPythonScript(pyCode)
      setSympyResult(res.ok ? res.stdout.trim() || 'Terminé' : res.error || 'Erreur SymPy')
    } finally {
      setIsRunningSympy(false)
    }
  }

  // Minimized pill view
  if (isMinimized) {
    return (
      <div
        style={{ left: pos.x, top: pos.y }}
        onPointerDown={(e) => e.stopPropagation()}
        className="fixed z-[55] flex items-center gap-2 rounded-full border border-slate-300 bg-[#F7F7F5] px-3 py-1.5 text-slate-900 shadow-xl"
      >
        <div
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerUp}
          style={{ touchAction: 'none' }}
          className="flex cursor-grab items-center gap-1.5 select-none active:cursor-grabbing"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-[#FFB734]" />
          <Calculator className="h-3.5 w-3.5 text-slate-800" />
          <span className="text-[11px] font-bold tracking-wider">NUMWORKS</span>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="rounded-full bg-[#FFB734] px-2 py-0.5 text-[10px] font-bold text-slate-950 hover:bg-[#F5A623]"
        >
          Ouvrir
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer NumWorks"
          className="rounded-full p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    )
  }

  // Parsed stats & equations memos
  const statsSummary = (() => {
    if (activeApp !== 'stats') return null
    const entries = statsInput
      .split(/[;,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((token) => {
        const [v, f] = token.split(':')
        return { value: Number(v), freq: f ? Number(f) : 1 }
      })
      .filter((e) => Number.isFinite(e.value))
    return computeStatistics(entries)
  })()

  const quadSol =
    activeApp === 'equations' && eqTab === 'quad'
      ? solveQuadratic(Number(qa) || 0, Number(qb) || 0, Number(qc) || 0)
      : null

  const sys2Sol =
    activeApp === 'equations' && eqTab === 'sys2'
      ? solveLinearSystem(
          [
            [Number(sys2.a1) || 0, Number(sys2.b1) || 0],
            [Number(sys2.a2) || 0, Number(sys2.b2) || 0],
          ],
          [Number(sys2.c1) || 0, Number(sys2.c2) || 0],
        )
      : null

  const numSol =
    activeApp === 'equations' && eqTab === 'num'
      ? solveNumericEquation(
          numEq,
          Number(numRange.min) || -10,
          Number(numRange.max) || 10,
          angleMode,
        )
      : null

  const widthClass = isComfortSize ? 'w-[360px]' : 'w-[304px]'

  return (
    <div
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      className={`fixed z-[55] ${widthClass} select-none rounded-[26px] border border-slate-300/95 bg-[#F6F6F3] p-3 text-slate-900 shadow-[0_24px_60px_rgba(0,0,0,0.48)]`}
    >
      {/* En-tête déplaçable (Drag Handle) */}
      <div
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerUp}
        style={{ touchAction: 'none' }}
        className="mb-2 flex cursor-grab items-center justify-between px-1 active:cursor-grabbing"
      >
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setIsComfortSize((v) => !v)}
          title={isComfortSize ? 'Taille compacte' : 'Taille confort'}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-200/80 hover:text-slate-700"
        >
          {isComfortSize ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>

        <span className="text-[11px] font-bold tracking-[0.26em] text-slate-500">
          NUMWORKS
        </span>

        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onClose}
          title="Fermer la calculatrice"
          aria-label="Fermer la calculatrice"
          className="rounded-md p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* ÉCRAN LCD 320×240 */}
      <div className="relative overflow-hidden rounded-xl border-[3px] border-[#1F242D] bg-white shadow-inner">
        {/* Barre d'état orange NumWorks */}
        <div className="flex items-center justify-between bg-[#FFB734] px-2 py-1 text-[10px] font-bold text-white">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                setAngleMode((m) => (m === 'DEG' ? 'RAD' : 'DEG'))
              }
              title="Basculer Degrés / Radians"
              className="rounded bg-black/15 px-1.5 py-0.5 uppercase hover:bg-black/25"
            >
              {angleMode.toLowerCase()}
            </button>
            {shiftActive && (
              <span className="rounded bg-slate-900 px-1 py-0.5 text-[9px] text-[#FFB734]">
                SHIFT
              </span>
            )}
            {alphaActive && (
              <span className="rounded bg-slate-700 px-1 py-0.5 text-[9px] text-white">
                α
              </span>
            )}
          </div>

          <span className="tracking-wider">{APP_TITLES[activeApp]}</span>

          <div className="flex items-center gap-1">
            <BatteryFull className="h-3.5 w-3.5" />
          </div>
        </div>

        {/* Zone d'affichage principale */}
        <div
          className={`relative overflow-y-auto bg-white text-slate-900 ${
            isComfortSize ? 'h-[235px]' : 'h-[195px]'
          }`}
        >
          {/* OVERLAY TOOLBOX / VARS */}
          {lcdOverlay === 'toolbox' && (
            <div className="absolute inset-0 z-20 overflow-y-auto bg-white/98 p-2 text-[11px]">
              <div className="mb-1.5 flex items-center justify-between border-b border-slate-200 pb-1">
                <span className="font-bold text-slate-700">🧰 Boîte à outils</span>
                <button
                  type="button"
                  onClick={() => setLcdOverlay('none')}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mb-2 flex flex-wrap gap-1">
                {['abs(', 'round(', 'nCr(', 'nPr(', '!'].map((fn) => (
                  <button
                    key={fn}
                    type="button"
                    onClick={() => insertText(fn)}
                    className="rounded bg-slate-100 px-2 py-1 font-mono text-[10px] font-semibold text-slate-800 hover:bg-[#FFB734]/30"
                  >
                    {fn}
                  </button>
                ))}
              </div>
              <p className="mb-1 text-[9px] font-bold tracking-wider text-slate-400 uppercase">
                Constantes physiques
              </p>
              <div className="space-y-1">
                {PHYSICAL_CONSTANTS.map((c) => (
                  <button
                    key={c.symbol}
                    type="button"
                    onClick={() => insertText(c.insert)}
                    className="flex w-full items-center justify-between rounded px-1.5 py-1 text-left hover:bg-[#FFB734]/20"
                  >
                    <span className="font-mono font-bold text-slate-800">
                      {c.symbol}{' '}
                      <span className="font-sans font-normal text-slate-500">
                        ({c.label})
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-600">
                      {c.insert} {c.unit}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {lcdOverlay === 'vars' && (
            <div className="absolute inset-0 z-20 overflow-y-auto bg-white/98 p-2 text-[11px]">
              <div className="mb-1.5 flex items-center justify-between border-b border-slate-200 pb-1">
                <span className="font-bold text-slate-700">
                  Variables (Ans = {formatApproxNumber(lastNumericAns)})
                </span>
                <button
                  type="button"
                  onClick={() => setLcdOverlay('none')}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {['A', 'B', 'C', 'D', 'F'].map((v) => (
                  <div
                    key={v}
                    className="flex items-center justify-between rounded bg-slate-50 px-2 py-1"
                  >
                    <button
                      type="button"
                      onClick={() => insertText(v)}
                      className="font-mono font-bold text-slate-800 hover:text-[#E59200]"
                    >
                      {v} = {v in vars ? formatApproxNumber(vars[v]) : '—'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setVars((prev) => ({ ...prev, [v]: lastNumericAns }))
                      }
                      className="rounded bg-[#FFB734]/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-[#FFB734]/45"
                    >
                      Stocker Ans
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* APP 0 : MENU APPLICATIONS (GRILLE 2×3) */}
          {activeApp === 'home' && (
            <div className="grid h-full grid-cols-3 grid-rows-2 gap-1.5 p-2.5">
              {HOME_GRID_APPS.map((app, idx) => {
                const focused = idx === homeFocusIdx
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => {
                      setHomeFocusIdx(idx)
                      if (app.id === 'python') {
                        onOpenPythonLab()
                      } else {
                        setActiveApp(app.id)
                      }
                    }}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl border p-1.5 transition-all ${
                      focused
                        ? 'border-[#FFB734] bg-[#FFB734]/15 shadow-sm'
                        : 'border-transparent hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-lg leading-none font-bold text-slate-800">
                      {app.icon}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-700">
                      {app.label}
                    </span>
                  </button>
                )
              })}
            </div>
          )}

          {/* APP 1 : CALCULS */}
          {activeApp === 'calc' && (
            <div className="flex h-full flex-col">
              <div className="flex-1 space-y-1.5 overflow-y-auto px-2 py-1.5 text-xs">
                {history.length === 0 ? (
                  <p className="py-6 text-center text-[11px] text-slate-400">
                    Tape un calcul puis appuie sur EXE
                  </p>
                ) : (
                  history.map((item) => (
                    <div
                      key={item.id}
                      className="border-b border-slate-100 pb-1 last:border-b-0"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setInput(item.expr)
                          setCursorPos(item.expr.length)
                        }}
                        className="block w-full truncate text-left font-mono text-[11px] text-slate-600 hover:text-slate-900"
                      >
                        {item.expr}
                      </button>
                      {item.error ? (
                        <p className="text-right text-[10px] font-medium text-rose-600">
                          {item.error}
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={() => insertText(item.approx)}
                          className="flex w-full items-baseline justify-end gap-2 font-mono text-right"
                        >
                          {item.exact && (
                            <span className="text-[11px] font-semibold text-slate-500">
                              {item.exact} ≈
                            </span>
                          )}
                          <span className="text-[13px] font-bold text-slate-900">
                            {item.approx}
                          </span>
                        </button>
                      )}
                    </div>
                  ))
                )}
                <div ref={historyEndRef} />
              </div>

              {/* Ligne de saisie active avec curseur visible + bouton Copier */}
              <div className="flex items-center justify-between gap-1 border-t border-slate-200 bg-slate-50 px-2 py-1.5">
                <div className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[13px] font-semibold text-slate-900">
                  <span>{input.slice(0, cursorPos)}</span>
                  <span className="inline-block h-3.5 w-[2px] animate-pulse bg-[#FFB734] align-middle" />
                  <span>{input.slice(cursorPos)}</span>
                </div>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleCopyLastResult()}
                    title="Copier le dernier résultat"
                    className="inline-flex shrink-0 items-center gap-0.5 rounded bg-slate-200/80 px-1.5 py-0.5 text-[9px] font-semibold text-slate-700 hover:bg-[#FFB734]/40"
                  >
                    {copiedToast ? (
                      <Check className="h-3 w-3 text-emerald-700" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{copiedToast ? 'Copié' : 'Copier'}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* APP 2 : GRAPHEUR */}
          {activeApp === 'graph' && (
            <div className="flex h-full flex-col p-1.5 text-[10px]">
              <div className="mb-1 grid grid-cols-2 gap-1">
                <label className="flex items-center gap-1 rounded border border-orange-300 bg-orange-50/50 px-1.5 py-0.5">
                  <span className="font-bold text-orange-600">f(x)=</span>
                  <input
                    type="text"
                    value={fn1}
                    onChange={(e) => setFn1(e.target.value)}
                    className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-slate-900 focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1 rounded border border-sky-300 bg-sky-50/50 px-1.5 py-0.5">
                  <span className="font-bold text-sky-600">g(x)=</span>
                  <input
                    type="text"
                    value={fn2}
                    onChange={(e) => setFn2(e.target.value)}
                    placeholder="optionnel"
                    className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-slate-900 focus:outline-none"
                  />
                </label>
              </div>

              <canvas
                ref={graphCanvasRef}
                width={320}
                height={150}
                className="min-h-0 w-full flex-1 rounded border border-slate-200 bg-white"
              />

              <div className="mt-1 flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setGraphBounds((b) => ({
                        xMin: b.xMin * 0.7,
                        xMax: b.xMax * 0.7,
                        yMin: b.yMin * 0.7,
                        yMax: b.yMax * 0.7,
                      }))
                    }
                    className="rounded bg-slate-100 px-1.5 py-0.5 font-bold hover:bg-slate-200"
                  >
                    Zoom +
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setGraphBounds((b) => ({
                        xMin: b.xMin * 1.4,
                        xMax: b.xMax * 1.4,
                        yMin: b.yMin * 1.4,
                        yMax: b.yMax * 1.4,
                      }))
                    }
                    className="rounded bg-slate-100 px-1.5 py-0.5 font-bold hover:bg-slate-200"
                  >
                    Zoom −
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handlePinGraphToSheet}
                  className="inline-flex items-center gap-1 rounded bg-[#FFB734] px-2 py-0.5 text-[10px] font-bold text-slate-950 hover:bg-[#F5A623]"
                >
                  <Pin className="h-3 w-3" />
                  <span>{graphPinnedToast ? 'Collé ✓' : 'Coller sur feuille'}</span>
                </button>
              </div>
            </div>
          )}

          {/* APP 3 : ÉQUATIONS */}
          {activeApp === 'equations' && (
            <div className="space-y-2 p-2 text-[11px]">
              <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 p-0.5 text-[10px] font-semibold">
                <button
                  type="button"
                  onClick={() => setEqTab('quad')}
                  className={`rounded py-0.5 ${
                    eqTab === 'quad' ? 'bg-[#FFB734] text-slate-950' : 'text-slate-600'
                  }`}
                >
                  ax²+bx+c
                </button>
                <button
                  type="button"
                  onClick={() => setEqTab('sys2')}
                  className={`rounded py-0.5 ${
                    eqTab === 'sys2' ? 'bg-[#FFB734] text-slate-950' : 'text-slate-600'
                  }`}
                >
                  Système 2×2
                </button>
                <button
                  type="button"
                  onClick={() => setEqTab('num')}
                  className={`rounded py-0.5 ${
                    eqTab === 'num' ? 'bg-[#FFB734] text-slate-950' : 'text-slate-600'
                  }`}
                >
                  f(x)=g(x)
                </button>
              </div>

              {eqTab === 'quad' && quadSol && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      { l: 'a', v: qa, s: setQa },
                      { l: 'b', v: qb, s: setQb },
                      { l: 'c', v: qc, s: setQc },
                    ].map((f) => (
                      <label
                        key={f.l}
                        className="flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5"
                      >
                        <span className="font-bold text-slate-500">{f.l}=</span>
                        <input
                          type="number"
                          step="any"
                          value={f.v}
                          onChange={(e) => f.s(e.target.value)}
                          className="w-full font-mono text-[11px] focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                  <div className="rounded bg-slate-50 p-2 font-mono text-[11px]">
                    {quadSol.steps.map((st, i) => (
                      <p key={i} className="text-[10px] text-slate-500">
                        {st}
                      </p>
                    ))}
                    <div className="mt-1 space-y-0.5 font-bold text-slate-900">
                      {quadSol.roots.map((r, i) => (
                        <p key={i}>{r}</p>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {eqTab === 'sys2' && sys2Sol && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-3 gap-1 text-[10px]">
                    <input
                      type="number"
                      value={sys2.a1}
                      onChange={(e) => setSys2({ ...sys2, a1: e.target.value })}
                      className="rounded border px-1 py-0.5 font-mono"
                      placeholder="a1"
                    />
                    <input
                      type="number"
                      value={sys2.b1}
                      onChange={(e) => setSys2({ ...sys2, b1: e.target.value })}
                      className="rounded border px-1 py-0.5 font-mono"
                      placeholder="b1"
                    />
                    <input
                      type="number"
                      value={sys2.c1}
                      onChange={(e) => setSys2({ ...sys2, c1: e.target.value })}
                      className="rounded border px-1 py-0.5 font-mono"
                      placeholder="= c1"
                    />
                    <input
                      type="number"
                      value={sys2.a2}
                      onChange={(e) => setSys2({ ...sys2, a2: e.target.value })}
                      className="rounded border px-1 py-0.5 font-mono"
                      placeholder="a2"
                    />
                    <input
                      type="number"
                      value={sys2.b2}
                      onChange={(e) => setSys2({ ...sys2, b2: e.target.value })}
                      className="rounded border px-1 py-0.5 font-mono"
                      placeholder="b2"
                    />
                    <input
                      type="number"
                      value={sys2.c2}
                      onChange={(e) => setSys2({ ...sys2, c2: e.target.value })}
                      className="rounded border px-1 py-0.5 font-mono"
                      placeholder="= c2"
                    />
                  </div>
                  <div className="rounded bg-slate-50 p-2 font-mono font-bold">
                    {sys2Sol.ok ? (
                      sys2Sol.formatted?.map((line, i) => <p key={i}>{line}</p>)
                    ) : (
                      <p className="text-rose-600">{sys2Sol.error}</p>
                    )}
                  </div>
                </div>
              )}

              {eqTab === 'num' && (
                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={numEq}
                    onChange={(e) => setNumEq(e.target.value)}
                    placeholder="Ex. cos(x) = x"
                    className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
                  />
                  <div className="flex items-center gap-1 text-[10px]">
                    <span>Intervalle :</span>
                    <input
                      type="number"
                      value={numRange.min}
                      onChange={(e) =>
                        setNumRange({ ...numRange, min: e.target.value })
                      }
                      className="w-14 rounded border px-1 py-0.5 font-mono"
                    />
                    <span>à</span>
                    <input
                      type="number"
                      value={numRange.max}
                      onChange={(e) =>
                        setNumRange({ ...numRange, max: e.target.value })
                      }
                      className="w-14 rounded border px-1 py-0.5 font-mono"
                    />
                  </div>
                  <div className="rounded bg-slate-50 p-1.5 font-mono text-[10px]">
                    {numSol?.ok ? (
                      numSol.roots.length > 0 ? (
                        numSol.roots.map((r, i) => (
                          <p key={i} className="font-bold text-slate-900">
                            x ≈ {formatApproxNumber(r)}
                          </p>
                        ))
                      ) : (
                        <p className="text-slate-500">Aucune racine sur cet intervalle</p>
                      )
                    ) : (
                      <p className="text-rose-600">{numSol?.error}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isRunningSympy}
                    onClick={() => void handleSympySolve()}
                    className="w-full rounded bg-slate-800 py-1 text-[10px] font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
                  >
                    {isRunningSympy
                      ? 'Calcul SymPy…'
                      : 'Résolution symbolique (SymPy)'}
                  </button>
                  {sympyResult && (
                    <p className="rounded bg-amber-50 p-1.5 font-mono text-[10px] text-amber-950">
                      {sympyResult}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* APP 4 : STATISTIQUES */}
          {activeApp === 'stats' && (
            <div className="space-y-1.5 p-2 text-[10px]">
              <textarea
                rows={2}
                value={statsInput}
                onChange={(e) => setStatsInput(e.target.value)}
                placeholder="Valeurs séparées par virgule (ex: 12, 15, 18 ou 12:2, 15:3)"
                className="w-full resize-none rounded border border-slate-300 px-1.5 py-1 font-mono text-[10px]"
              />
              {statsSummary ? (
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 rounded bg-slate-50 p-2 font-mono">
                  <span>n = {statsSummary.count}</span>
                  <span>Σx = {formatApproxNumber(statsSummary.sum)}</span>
                  <span className="font-bold">x̄ = {formatApproxNumber(statsSummary.mean)}</span>
                  <span>σ = {formatApproxNumber(statsSummary.stdPop)}</span>
                  <span>s = {formatApproxNumber(statsSummary.stdSample)}</span>
                  <span>Var = {formatApproxNumber(statsSummary.variancePop)}</span>
                  <span>Min = {formatApproxNumber(statsSummary.min)}</span>
                  <span>Max = {formatApproxNumber(statsSummary.max)}</span>
                  <span>Q1 = {formatApproxNumber(statsSummary.q1)}</span>
                  <span>Méd = {formatApproxNumber(statsSummary.median)}</span>
                  <span>Q3 = {formatApproxNumber(statsSummary.q3)}</span>
                </div>
              ) : (
                <p className="text-slate-400">Saisis des valeurs numériques.</p>
              )}
            </div>
          )}

          {/* APP 5 : PROBABILITÉS */}
          {activeApp === 'prob' && (
            <div className="space-y-1.5 p-2 text-[10px]">
              <div className="grid grid-cols-2 gap-1 rounded bg-slate-100 p-0.5 font-semibold">
                <button
                  type="button"
                  onClick={() => setProbDist('normal')}
                  className={`rounded py-0.5 ${
                    probDist === 'normal' ? 'bg-[#FFB734] text-slate-950' : 'text-slate-600'
                  }`}
                >
                  Normale N(μ, σ)
                </button>
                <button
                  type="button"
                  onClick={() => setProbDist('binomial')}
                  className={`rounded py-0.5 ${
                    probDist === 'binomial' ? 'bg-[#FFB734] text-slate-950' : 'text-slate-600'
                  }`}
                >
                  Binomiale B(n, p)
                </button>
              </div>

              {probDist === 'normal' ? (
                <>
                  <div className="grid grid-cols-2 gap-1">
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>μ=</span>
                      <input type="number" step="any" value={normMu} onChange={(e) => setNormMu(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>σ=</span>
                      <input type="number" step="any" value={normSigma} onChange={(e) => setNormSigma(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>a=</span>
                      <input type="number" step="any" value={normA} onChange={(e) => setNormA(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>b=</span>
                      <input type="number" step="any" value={normB} onChange={(e) => setNormB(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                  </div>
                  <div className="space-y-0.5 rounded bg-slate-50 p-2 font-mono">
                    <p>
                      P(X ≤ b) ={' '}
                      <strong>
                        {normalCdf(Number(normB) || 0, Number(normMu) || 0, Number(normSigma) || 1).toFixed(5)}
                      </strong>
                    </p>
                    <p>
                      P(a ≤ X ≤ b) ={' '}
                      <strong>
                        {normalBetween(Number(normA) || 0, Number(normB) || 0, Number(normMu) || 0, Number(normSigma) || 1).toFixed(5)}
                      </strong>
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-1">
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>n=</span>
                      <input type="number" value={binomN} onChange={(e) => setBinomN(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>p=</span>
                      <input type="number" step="0.05" value={binomP} onChange={(e) => setBinomP(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                    <label className="flex items-center gap-1 rounded border px-1.5 py-0.5">
                      <span>k=</span>
                      <input type="number" value={binomK} onChange={(e) => setBinomK(e.target.value)} className="w-full font-mono focus:outline-none" />
                    </label>
                  </div>
                  <div className="space-y-0.5 rounded bg-slate-50 p-2 font-mono">
                    <p>
                      P(X = k) ={' '}
                      <strong>
                        {binomialPmf(Number(binomK) || 0, Number(binomN) || 1, Number(binomP) || 0.5).toFixed(5)}
                      </strong>
                    </p>
                    <p>
                      P(X ≤ k) ={' '}
                      <strong>
                        {binomialCdf(Number(binomK) || 0, Number(binomN) || 1, Number(binomP) || 0.5).toFixed(5)}
                      </strong>
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* BLOC NAVIGATION CENTRAL (Croix | Home/Power | OK/Retour) */}
      <div className="my-2.5 flex items-center justify-between px-2">
        {/* Croix directionnelle */}
        <div className="grid h-16 w-16 grid-cols-3 grid-rows-3 items-center justify-items-center rounded-2xl bg-[#2F343D] p-1 text-white shadow-inner">
          <span />
          <button type="button" onClick={() => handleDpad('up')} aria-label="Haut" className="text-[10px] hover:text-[#FFB734]">▲</button>
          <span />
          <button type="button" onClick={() => handleDpad('left')} aria-label="Gauche" className="text-[10px] hover:text-[#FFB734]">◀</button>
          <span className="h-2 w-2 rounded-full bg-slate-600" />
          <button type="button" onClick={() => handleDpad('right')} aria-label="Droite" className="text-[10px] hover:text-[#FFB734]">▶</button>
          <span />
          <button type="button" onClick={() => handleDpad('down')} aria-label="Bas" className="text-[10px] hover:text-[#FFB734]">▼</button>
          <span />
        </div>

        {/* Home (jaune/orange) & Power (noir) */}
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setLcdOverlay('none')
              setActiveApp('home')
            }}
            title="Menu Applications (Home)"
            aria-label="Home"
            className="flex h-7 w-12 items-center justify-center rounded-full bg-[#FFB734] text-white shadow hover:bg-[#F5A623] active:scale-95"
          >
            <Home className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            title="Réduire en pastille"
            aria-label="Réduire"
            className="flex h-6 w-10 items-center justify-center rounded-full bg-[#2B303A] text-white shadow hover:bg-slate-700 active:scale-95"
          >
            <Power className="h-3 w-3" />
          </button>
        </div>

        {/* OK & Retour */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExecute}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 bg-white text-[11px] font-bold text-slate-800 shadow-sm hover:bg-slate-50 active:scale-95"
          >
            OK
          </button>
          <button
            type="button"
            onClick={() => {
              if (lcdOverlay !== 'none') {
                setLcdOverlay('none')
              } else if (activeApp !== 'home') {
                setActiveApp('home')
              }
            }}
            title="Retour"
            aria-label="Retour"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-700 shadow-sm hover:bg-slate-50 active:scale-95"
          >
            <CornerDownLeft className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* CLAVIER SCIENTIFIQUE (3 rangées × 6 touches pilules) */}
      <div className="mb-2 grid grid-cols-6 gap-1">
        {[
          { label: 'shift', shift: '', isShift: true, onClick: () => setShiftActive((s) => !s) },
          { label: 'alpha', shift: '', onClick: () => setAlphaActive((a) => !a) },
          { label: 'x,n,t', shift: '', onClick: () => insertText('x') },
          { label: 'var', shift: '', onClick: () => setLcdOverlay((o) => (o === 'vars' ? 'none' : 'vars')) },
          { label: '🧰', shift: '', onClick: () => setLcdOverlay((o) => (o === 'toolbox' ? 'none' : 'toolbox')) },
          { label: '⌫', shift: 'clear', onClick: handleBackspace },

          { label: 'eˣ', shift: '', onClick: () => insertText('exp(') },
          { label: 'ln', shift: '', onClick: () => insertText('ln(') },
          { label: 'log', shift: '', onClick: () => insertText('log(') },
          { label: 'i', shift: '', onClick: () => insertText('i') },
          { label: ',', shift: '', onClick: () => insertText(',') },
          { label: 'xʸ', shift: '', onClick: () => insertText('^') },

          { label: 'sin', shift: 'asin', onClick: () => insertText(shiftActive ? 'asin(' : 'sin(') },
          { label: 'cos', shift: 'acos', onClick: () => insertText(shiftActive ? 'acos(' : 'cos(') },
          { label: 'tan', shift: 'atan', onClick: () => insertText(shiftActive ? 'atan(' : 'tan(') },
          { label: 'π', shift: '=', onClick: () => insertText(shiftActive ? '=' : 'π') },
          { label: '√', shift: '', onClick: () => insertText('√(') },
          { label: 'x²', shift: '', onClick: () => insertText('²') },
        ].map((k, i) => (
          <div key={i} className="flex flex-col items-center">
            <span className="h-3 text-[8px] font-bold text-[#E59200]">
              {k.shift}
            </span>
            <button
              type="button"
              onClick={k.onClick}
              className={`flex h-7 w-full items-center justify-center rounded-full text-[10px] font-bold shadow-sm transition-transform active:scale-95 ${
                k.isShift
                  ? shiftActive
                    ? 'bg-[#FFB734] text-slate-950'
                    : 'bg-[#363B44] text-[#FFB734]'
                  : 'bg-[#363B44] text-white hover:bg-[#454C57]'
              }`}
            >
              {k.label}
            </button>
          </div>
        ))}
      </div>

      {/* PAVÉ NUMÉRIQUE (4 rangées × 5 touches pilules plus larges) */}
      <div className="grid grid-cols-5 gap-1.5">
        {[
          { l: '7', fn: () => insertText('7'), num: true },
          { l: '8', fn: () => insertText('8'), num: true },
          { l: '9', fn: () => insertText('9'), num: true },
          { l: '(', fn: () => insertText('(') },
          { l: ')', fn: () => insertText(')') },

          { l: '4', fn: () => insertText('4'), num: true },
          { l: '5', fn: () => insertText('5'), num: true },
          { l: '6', fn: () => insertText('6'), num: true },
          { l: '×', fn: () => insertText('×') },
          { l: '÷', fn: () => insertText('÷') },

          { l: '1', fn: () => insertText('1'), num: true },
          { l: '2', fn: () => insertText('2'), num: true },
          { l: '3', fn: () => insertText('3'), num: true },
          { l: '+', fn: () => insertText('+') },
          { l: '−', fn: () => insertText('−') },

          { l: '0', fn: () => insertText('0'), num: true },
          { l: '.', fn: () => insertText('.'), num: true },
          { l: '×10ˣ', fn: () => insertText('×10^') },
          { l: 'Ans', fn: () => insertText('Ans') },
          { l: 'EXE', fn: handleExecute, exe: true },
        ].map((k, idx) => (
          <button
            key={idx}
            type="button"
            onClick={k.fn}
            className={`flex h-8 items-center justify-center rounded-full text-xs font-bold shadow-sm transition-transform active:scale-95 ${
              k.exe
                ? 'bg-[#2B303A] text-[#FFB734] hover:bg-slate-800'
                : k.num
                  ? 'border border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                  : 'bg-[#D6D8DC] text-slate-800 hover:bg-[#C7CACF]'
            }`}
          >
            {k.l}
          </button>
        ))}
      </div>
    </div>
  )
}

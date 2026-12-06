import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'
import { getStroke } from 'perfect-freehand'

export type WhiteboardTool = 'pen' | 'eraser'
export type WhiteboardBackground = 'dots' | 'grid' | 'plain'

export interface WhiteboardHistoryState {
  canUndo: boolean
  canRedo: boolean
  isEmpty: boolean
}

export interface WhiteboardCanvasProps {
  tool: WhiteboardTool
  color: string
  size: number
  background: WhiteboardBackground
  penOnly: boolean
  onHistoryChange?: (state: WhiteboardHistoryState) => void
  className?: string
}

export interface WhiteboardCanvasHandle {
  exportPngBase64: () => string | null
  undo: () => void
  redo: () => void
  clear: () => void
}

interface StrokePoint {
  x: number
  y: number
  pressure: number
}

interface VectorStroke {
  points: StrokePoint[]
  color: string
  size: number
}

const CANVAS_BG_COLOR = '#0B0F17'

function average(a: number, b: number): number {
  return (a + b) / 2
}

function drawFreehandStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
): void {
  if (stroke.points.length === 0) return

  const inputPoints = stroke.points.map((pt) => [pt.x, pt.y, pt.pressure])
  const outline = getStroke(inputPoints, {
    size: stroke.size,
    thinning: 0.55,
    smoothing: 0.5,
    streamline: 0.45,
    easing: (t) => t,
    simulatePressure: false,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
  })

  if (outline.length === 0) return

  ctx.fillStyle = stroke.color
  ctx.beginPath()

  if (outline.length === 1) {
    const [x, y] = outline[0]
    ctx.arc(x, y, stroke.size / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  let [firstX, firstY] = outline[0]
  ctx.moveTo(firstX, firstY)

  for (let i = 0; i < outline.length; i += 1) {
    const [x0, y0] = outline[i]
    const [x1, y1] = outline[(i + 1) % outline.length]
    ctx.quadraticCurveTo(x0, y0, average(x0, x1), average(y0, y1))
  }

  ctx.closePath()
  ctx.fill()
}

function drawBackgroundPattern(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  background: WhiteboardBackground,
): void {
  ctx.fillStyle = CANVAS_BG_COLOR
  ctx.fillRect(0, 0, width, height)

  if (background === 'plain') return

  const spacing = 28

  if (background === 'dots') {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.22)'
    for (let x = spacing; x < width; x += spacing) {
      for (let y = spacing; y < height; y += spacing) {
        ctx.beginPath()
        ctx.arc(x, y, 1.15, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    return
  }

  if (background === 'grid') {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = spacing; x < width; x += spacing) {
      ctx.moveTo(x + 0.5, 0)
      ctx.lineTo(x + 0.5, height)
    }
    for (let y = spacing; y < height; y += spacing) {
      ctx.moveTo(0, y + 0.5)
      ctx.lineTo(width, y + 0.5)
    }
    ctx.stroke()
  }
}

function distToSegmentSquared(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) {
    const ox = px - x1
    const oy = py - y1
    return ox * ox + oy * oy
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  const projX = x1 + t * dx
  const projY = y1 + t * dy
  const ox = px - projX
  const oy = py - projY
  return ox * ox + oy * oy
}

function strokeHitTest(
  stroke: VectorStroke,
  x: number,
  y: number,
  radius: number,
): boolean {
  const hitRadius = radius + stroke.size * 0.65
  const hitRadiusSq = hitRadius * hitRadius
  const pts = stroke.points

  if (pts.length === 0) return false
  if (pts.length === 1) {
    const dx = x - pts[0].x
    const dy = y - pts[0].y
    return dx * dx + dy * dy <= hitRadiusSq
  }

  for (let i = 0; i < pts.length - 1; i += 1) {
    const dSq = distToSegmentSquared(
      x,
      y,
      pts[i].x,
      pts[i].y,
      pts[i + 1].x,
      pts[i + 1].y,
    )
    if (dSq <= hitRadiusSq) return true
  }
  return false
}

export const WhiteboardCanvas = forwardRef<
  WhiteboardCanvasHandle,
  WhiteboardCanvasProps
>(function WhiteboardCanvas(
  { tool, color, size, background, penOnly, onHistoryChange, className = '' },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const strokesRef = useRef<VectorStroke[]>([])
  const undoStackRef = useRef<VectorStroke[][]>([])
  const redoStackRef = useRef<VectorStroke[][]>([])
  const activeStrokeRef = useRef<VectorStroke | null>(null)
  const activePointerIdRef = useRef<number | null>(null)
  const isErasingRef = useRef<boolean>(false)
  const eraseSnapshotRef = useRef<VectorStroke[] | null>(null)
  const erasedAnythingRef = useRef<boolean>(false)
  const dimensionsRef = useRef<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const backgroundRef = useRef<WhiteboardBackground>(background)

  const emitHistory = useCallback(() => {
    onHistoryChange?.({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
      isEmpty: strokesRef.current.length === 0,
    })
  }, [onHistoryChange])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const { width, height } = dimensionsRef.current
    if (width <= 0 || height <= 0) return

    const dpr = window.devicePixelRatio || 1
    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    drawBackgroundPattern(ctx, width, height, backgroundRef.current)

    for (const stroke of strokesRef.current) {
      drawFreehandStroke(ctx, stroke)
    }

    if (activeStrokeRef.current) {
      drawFreehandStroke(ctx, activeStrokeRef.current)
    }

    ctx.restore()
  }, [])

  useEffect(() => {
    backgroundRef.current = background
    redraw()
  }, [background, redraw])

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    const syncSize = () => {
      const rect = container.getBoundingClientRect()
      const width = Math.max(1, Math.floor(rect.width))
      const height = Math.max(1, Math.floor(rect.height))
      const dpr = window.devicePixelRatio || 1

      dimensionsRef.current = { width, height }
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`

      redraw()
    }

    syncSize()

    const observer = new ResizeObserver(() => {
      syncSize()
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
    }
  }, [redraw])

  useImperativeHandle(
    ref,
    () => ({
      exportPngBase64: () => {
        if (strokesRef.current.length === 0) {
          return null
        }
        const { width, height } = dimensionsRef.current
        if (width <= 0 || height <= 0) return null

        const exportScale = Math.min(window.devicePixelRatio || 1, 2)
        const offscreen = document.createElement('canvas')
        offscreen.width = Math.floor(width * exportScale)
        offscreen.height = Math.floor(height * exportScale)

        const ctx = offscreen.getContext('2d')
        if (!ctx) return null

        ctx.setTransform(exportScale, 0, 0, exportScale, 0, 0)
        ctx.fillStyle = CANVAS_BG_COLOR
        ctx.fillRect(0, 0, width, height)

        for (const stroke of strokesRef.current) {
          drawFreehandStroke(ctx, stroke)
        }

        const dataUrl = offscreen.toDataURL('image/png')
        const commaIndex = dataUrl.indexOf(',')
        return commaIndex !== -1 ? dataUrl.slice(commaIndex + 1) : dataUrl
      },
      undo: () => {
        if (undoStackRef.current.length === 0) return
        const previous = undoStackRef.current.pop()!
        redoStackRef.current.push([...strokesRef.current])
        strokesRef.current = previous
        redraw()
        emitHistory()
      },
      redo: () => {
        if (redoStackRef.current.length === 0) return
        const next = redoStackRef.current.pop()!
        undoStackRef.current.push([...strokesRef.current])
        strokesRef.current = next
        redraw()
        emitHistory()
      },
      clear: () => {
        if (strokesRef.current.length === 0) return
        undoStackRef.current.push([...strokesRef.current])
        redoStackRef.current = []
        strokesRef.current = []
        activeStrokeRef.current = null
        redraw()
        emitHistory()
      },
    }),
    [emitHistory, redraw],
  )

  const getPointerPosition = (
    event: React.PointerEvent<HTMLCanvasElement>,
  ): StrokePoint => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const pressure =
      event.pointerType === 'pen' && event.pressure > 0
        ? event.pressure
        : 0.5
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      pressure,
    }
  }

  const eraseAt = (x: number, y: number) => {
    const eraserRadius = Math.max(14, size * 2.2)
    const beforeCount = strokesRef.current.length
    const remaining = strokesRef.current.filter(
      (stroke) => !strokeHitTest(stroke, x, y, eraserRadius),
    )
    if (remaining.length !== beforeCount) {
      strokesRef.current = remaining
      erasedAnythingRef.current = true
      redraw()
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (penOnly && event.pointerType !== 'pen') return
    if (event.pointerType === 'mouse' && event.button !== 0) return

    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    activePointerIdRef.current = event.pointerId

    const point = getPointerPosition(event)

    if (tool === 'eraser') {
      isErasingRef.current = true
      eraseSnapshotRef.current = [...strokesRef.current]
      erasedAnythingRef.current = false
      eraseAt(point.x, point.y)
      return
    }

    activeStrokeRef.current = {
      points: [point],
      color,
      size,
    }
    redraw()
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== event.pointerId) return
    if (penOnly && event.pointerType !== 'pen') return

    event.preventDefault()
    const point = getPointerPosition(event)

    if (isErasingRef.current) {
      eraseAt(point.x, point.y)
      return
    }

    if (!activeStrokeRef.current) return
    activeStrokeRef.current.points.push(point)
    redraw()
  }

  const finishPointerInteraction = (
    event: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    if (activePointerIdRef.current !== event.pointerId) return

    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture already released
    }
    activePointerIdRef.current = null

    if (isErasingRef.current) {
      isErasingRef.current = false
      if (erasedAnythingRef.current && eraseSnapshotRef.current) {
        undoStackRef.current.push(eraseSnapshotRef.current)
        redoStackRef.current = []
        emitHistory()
      }
      eraseSnapshotRef.current = null
      erasedAnythingRef.current = false
      return
    }

    if (activeStrokeRef.current) {
      undoStackRef.current.push([...strokesRef.current])
      redoStackRef.current = []
      strokesRef.current = [...strokesRef.current, activeStrokeRef.current]
      activeStrokeRef.current = null
      redraw()
      emitHistory()
    }
  }

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden rounded-xl bg-[#0B0F17] ${className}`.trim()}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerInteraction}
        onPointerCancel={finishPointerInteraction}
        className={`block h-full w-full touch-none select-none ${
          tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'
        }`}
      />
    </div>
  )
})

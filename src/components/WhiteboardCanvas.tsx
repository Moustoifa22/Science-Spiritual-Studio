import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { RotateCcw } from 'lucide-react'
import { getStroke } from 'perfect-freehand'
import type {
  PageBackground,
  StrokePoint,
  VectorStroke,
} from '../services/atelierDb'

export type WhiteboardTool = 'pen' | 'eraser'
export type WhiteboardBackground = PageBackground

export interface WhiteboardHistoryState {
  canUndo: boolean
  canRedo: boolean
  isEmpty: boolean
}

export interface WhiteboardCanvasProps {
  pageId: string
  initialStrokes: VectorStroke[]
  tool: WhiteboardTool
  color: string
  size: number
  background: WhiteboardBackground
  penOnly: boolean
  wheelZoom?: boolean
  onHistoryChange?: (state: WhiteboardHistoryState) => void
  onStrokesChange?: (strokes: VectorStroke[]) => void
  className?: string
}

export interface WhiteboardCanvasHandle {
  exportPngBase64: () => string | null
  getStrokes: () => VectorStroke[]
  resetView: () => void
  undo: () => void
  redo: () => void
  clear: () => void
}

interface CameraState {
  scale: number
  offsetX: number
  offsetY: number
}

interface PointerEntry {
  x: number
  y: number
  pointerType: string
}

interface PinchSnapshot {
  midX: number
  midY: number
  dist: number
  scale: number
  offsetX: number
  offsetY: number
}

const CANVAS_BG_COLOR = '#0B0F17'
const MIN_SCALE = 0.5
const MAX_SCALE = 3

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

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

  const [firstX, firstY] = outline[0]
  ctx.moveTo(firstX, firstY)

  for (let i = 0; i < outline.length; i += 1) {
    const [x0, y0] = outline[i]
    const [x1, y1] = outline[(i + 1) % outline.length]
    ctx.quadraticCurveTo(x0, y0, average(x0, x1), average(y0, y1))
  }

  ctx.closePath()
  ctx.fill()
}

function drawWorldBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  background: WhiteboardBackground,
): void {
  // Fill screen background in screen space
  ctx.save()
  ctx.fillStyle = CANVAS_BG_COLOR
  ctx.fillRect(0, 0, width, height)
  ctx.restore()

  if (background === 'blank') return

  const { scale, offsetX, offsetY } = camera
  const worldLeft = -offsetX / scale
  const worldTop = -offsetY / scale
  const worldRight = (width - offsetX) / scale
  const worldBottom = (height - offsetY) / scale

  ctx.save()
  ctx.translate(offsetX, offsetY)
  ctx.scale(scale, scale)

  if (background === 'dots') {
    const spacing = 28
    const startX = Math.floor(worldLeft / spacing) * spacing
    const startY = Math.floor(worldTop / spacing) * spacing
    const radius = Math.max(0.8, 1.15 / Math.sqrt(scale))

    ctx.fillStyle = 'rgba(148, 163, 184, 0.24)'
    for (let x = startX; x <= worldRight; x += spacing) {
      for (let y = startY; y <= worldBottom; y += spacing) {
        ctx.beginPath()
        ctx.arc(x, y, radius, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
    return
  }

  if (background === 'grid') {
    const spacing = 28
    const startX = Math.floor(worldLeft / spacing) * spacing
    const startY = Math.floor(worldTop / spacing) * spacing

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)'
    ctx.lineWidth = 1 / scale
    ctx.beginPath()
    for (let x = startX; x <= worldRight; x += spacing) {
      ctx.moveTo(x, worldTop)
      ctx.lineTo(x, worldBottom)
    }
    for (let y = startY; y <= worldBottom; y += spacing) {
      ctx.moveTo(worldLeft, y)
      ctx.lineTo(worldRight, y)
    }
    ctx.stroke()
    ctx.restore()
    return
  }

  if (background === 'lined') {
    const lineSpacing = 32
    const startY = Math.floor(worldTop / lineSpacing) * lineSpacing

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'
    ctx.lineWidth = 1 / scale
    ctx.beginPath()
    for (let y = startY; y <= worldBottom; y += lineSpacing) {
      ctx.moveTo(worldLeft, y)
      ctx.lineTo(worldRight, y)
    }
    ctx.stroke()

    // Subtle vertical margin line at x = 64
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.18)'
    ctx.beginPath()
    ctx.moveTo(64, worldTop)
    ctx.lineTo(64, worldBottom)
    ctx.stroke()
    ctx.restore()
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
  {
    pageId,
    initialStrokes,
    tool,
    color,
    size,
    background,
    penOnly,
    wheelZoom = false,
    onHistoryChange,
    onStrokesChange,
    className = '',
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const strokesRef = useRef<VectorStroke[]>([])
  const undoStackRef = useRef<VectorStroke[][]>([])
  const redoStackRef = useRef<VectorStroke[][]>([])
  const activeStrokeRef = useRef<VectorStroke | null>(null)

  // Camera state (kept in ref for 60fps drawing, synced to zoomPercent for UI pill)
  const cameraRef = useRef<CameraState>({ scale: 1, offsetX: 0, offsetY: 0 })
  const [zoomPercent, setZoomPercent] = useState(100)
  const [isViewMoved, setIsViewMoved] = useState(false)
  const [spacePressed, setSpacePressed] = useState(false)

  // Multi-pointer & gesture tracking
  const activePointersRef = useRef<Map<number, PointerEntry>>(new Map())
  const drawPointerIdRef = useRef<number | null>(null)
  const panPointerIdRef = useRef<number | null>(null)
  const lastPanPosRef = useRef<{ x: number; y: number } | null>(null)
  const pinchSnapshotRef = useRef<PinchSnapshot | null>(null)
  const spacePressedRef = useRef(false)
  const wheelZoomRef = useRef(wheelZoom)

  const isErasingRef = useRef(false)
  const eraseSnapshotRef = useRef<VectorStroke[] | null>(null)
  const erasedAnythingRef = useRef(false)

  const dimensionsRef = useRef<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const backgroundRef = useRef<WhiteboardBackground>(background)

  const syncCameraUi = useCallback(() => {
    const cam = cameraRef.current
    setZoomPercent(Math.round(cam.scale * 100))
    setIsViewMoved(
      Math.abs(cam.scale - 1) > 0.01 ||
        Math.abs(cam.offsetX) > 2 ||
        Math.abs(cam.offsetY) > 2,
    )
  }, [])

  const emitHistory = useCallback(() => {
    onHistoryChange?.({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
      isEmpty: strokesRef.current.length === 0,
    })
  }, [onHistoryChange])

  const emitStrokes = useCallback(() => {
    onStrokesChange?.([...strokesRef.current])
  }, [onStrokesChange])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const { width, height } = dimensionsRef.current
    if (width <= 0 || height <= 0) return

    const dpr = window.devicePixelRatio || 1
    const cam = cameraRef.current

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    drawWorldBackground(ctx, width, height, cam, backgroundRef.current)

    ctx.translate(cam.offsetX, cam.offsetY)
    ctx.scale(cam.scale, cam.scale)

    for (const stroke of strokesRef.current) {
      drawFreehandStroke(ctx, stroke)
    }

    if (activeStrokeRef.current) {
      drawFreehandStroke(ctx, activeStrokeRef.current)
    }

    ctx.restore()
  }, [])

  const resetView = useCallback(() => {
    cameraRef.current = { scale: 1, offsetX: 0, offsetY: 0 }
    syncCameraUi()
    redraw()
  }, [redraw, syncCameraUi])

  // Keep refs updated
  useEffect(() => {
    backgroundRef.current = background
    redraw()
  }, [background, redraw])

  useEffect(() => {
    wheelZoomRef.current = wheelZoom
  }, [wheelZoom])

  // Load page strokes whenever pageId changes
  useEffect(() => {
    strokesRef.current = initialStrokes.map((s) => ({
      ...s,
      points: s.points.map((p) => ({ ...p })),
    }))
    undoStackRef.current = []
    redoStackRef.current = []
    activeStrokeRef.current = null
    drawPointerIdRef.current = null
    panPointerIdRef.current = null
    pinchSnapshotRef.current = null
    activePointersRef.current.clear()
    isErasingRef.current = false
    eraseSnapshotRef.current = null
    erasedAnythingRef.current = false
    cameraRef.current = { scale: 1, offsetX: 0, offsetY: 0 }
    syncCameraUi()
    redraw()
    emitHistory()
    // Only reset when pageId switches
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId])

  // Spacebar pan listener (PC)
  useEffect(() => {
    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isEditableTarget(event.target)) {
        if (!spacePressedRef.current) {
          spacePressedRef.current = true
          setSpacePressed(true)
        }
        event.preventDefault()
      }
    }

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        spacePressedRef.current = false
        setSpacePressed(false)
      }
    }

    const handleBlur = () => {
      spacePressedRef.current = false
      setSpacePressed(false)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleBlur)
    }
  }, [])

  // Native non-passive wheel listener for smooth Ctrl+Wheel (or wheelZoom) zoom toward cursor
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const handleWheel = (event: WheelEvent) => {
      const shouldZoom =
        event.ctrlKey || event.metaKey || wheelZoomRef.current
      if (!shouldZoom) return

      event.preventDefault()

      const rect = canvas.getBoundingClientRect()
      const sx = event.clientX - rect.left
      const sy = event.clientY - rect.top
      const cam = cameraRef.current

      const zoomFactor = Math.exp(-event.deltaY * 0.0018)
      const nextScale = clamp(cam.scale * zoomFactor, MIN_SCALE, MAX_SCALE)
      const worldX = (sx - cam.offsetX) / cam.scale
      const worldY = (sy - cam.offsetY) / cam.scale

      cameraRef.current = {
        scale: nextScale,
        offsetX: sx - worldX * nextScale,
        offsetY: sy - worldY * nextScale,
      }
      syncCameraUi()
      redraw()
    }

    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      canvas.removeEventListener('wheel', handleWheel)
    }
  }, [redraw, syncCameraUi])

  // ResizeObserver for crisp HiDPI rendering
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

        // Compute full world bounding box across ALL strokes (independent of zoom/pan)
        let minX = Infinity
        let minY = Infinity
        let maxX = -Infinity
        let maxY = -Infinity

        for (const stroke of strokesRef.current) {
          const pad = stroke.size
          for (const pt of stroke.points) {
            if (pt.x - pad < minX) minX = pt.x - pad
            if (pt.y - pad < minY) minY = pt.y - pad
            if (pt.x + pad > maxX) maxX = pt.x + pad
            if (pt.y + pad > maxY) maxY = pt.y + pad
          }
        }

        if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
          return null
        }

        const margin = 48
        const viewW = Math.max(dimensionsRef.current.width, 640)
        const viewH = Math.max(dimensionsRef.current.height, 420)

        const contentMinX = Math.min(0, minX - margin)
        const contentMinY = Math.min(0, minY - margin)
        const contentMaxX = Math.max(viewW, maxX + margin)
        const contentMaxY = Math.max(viewH, maxY + margin)

        const worldW = Math.max(1, contentMaxX - contentMinX)
        const worldH = Math.max(1, contentMaxY - contentMinY)

        // Cap max output dimension to 2048px for crisp, fast Gemini Vision uploads
        const maxDim = 2048
        const baseScale = Math.min(window.devicePixelRatio || 1, 2)
        const scaleDown = Math.min(1, maxDim / Math.max(worldW, worldH))
        const exportScale = Math.max(0.5, baseScale * scaleDown)

        const offscreen = document.createElement('canvas')
        offscreen.width = Math.max(1, Math.floor(worldW * exportScale))
        offscreen.height = Math.max(1, Math.floor(worldH * exportScale))

        const ctx = offscreen.getContext('2d')
        if (!ctx) return null

        ctx.setTransform(exportScale, 0, 0, exportScale, 0, 0)
        ctx.fillStyle = CANVAS_BG_COLOR
        ctx.fillRect(0, 0, worldW, worldH)

        ctx.translate(-contentMinX, -contentMinY)
        for (const stroke of strokesRef.current) {
          drawFreehandStroke(ctx, stroke)
        }

        const dataUrl = offscreen.toDataURL('image/png')
        const commaIndex = dataUrl.indexOf(',')
        return commaIndex !== -1 ? dataUrl.slice(commaIndex + 1) : dataUrl
      },
      getStrokes: () => [...strokesRef.current],
      resetView,
      undo: () => {
        if (undoStackRef.current.length === 0) return
        const previous = undoStackRef.current.pop()!
        redoStackRef.current.push([...strokesRef.current])
        strokesRef.current = previous
        redraw()
        emitHistory()
        emitStrokes()
      },
      redo: () => {
        if (redoStackRef.current.length === 0) return
        const next = redoStackRef.current.pop()!
        undoStackRef.current.push([...strokesRef.current])
        strokesRef.current = next
        redraw()
        emitHistory()
        emitStrokes()
      },
      clear: () => {
        if (strokesRef.current.length === 0) return
        undoStackRef.current.push([...strokesRef.current])
        redoStackRef.current = []
        strokesRef.current = []
        activeStrokeRef.current = null
        redraw()
        emitHistory()
        emitStrokes()
      },
    }),
    [emitHistory, emitStrokes, redraw, resetView],
  )

  const getScreenPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    }
  }

  const screenToWorld = (
    sx: number,
    sy: number,
    pressure: number,
  ): StrokePoint => {
    const cam = cameraRef.current
    return {
      x: (sx - cam.offsetX) / cam.scale,
      y: (sy - cam.offsetY) / cam.scale,
      pressure,
    }
  }

  const cancelInProgressDraw = () => {
    activeStrokeRef.current = null
    drawPointerIdRef.current = null
    if (isErasingRef.current) {
      if (eraseSnapshotRef.current && erasedAnythingRef.current) {
        strokesRef.current = eraseSnapshotRef.current
      }
      isErasingRef.current = false
      eraseSnapshotRef.current = null
      erasedAnythingRef.current = false
    }
  }

  const startPinchIfTwoPointers = () => {
    if (activePointersRef.current.size !== 2) return
    const [p1, p2] = Array.from(activePointersRef.current.values())
    const midX = (p1.x + p2.x) / 2
    const midY = (p1.y + p2.y) / 2
    const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y))
    const cam = cameraRef.current

    cancelInProgressDraw()
    panPointerIdRef.current = null
    lastPanPosRef.current = null

    pinchSnapshotRef.current = {
      midX,
      midY,
      dist,
      scale: cam.scale,
      offsetX: cam.offsetX,
      offsetY: cam.offsetY,
    }
    redraw()
  }

  const eraseAtWorld = (wx: number, wy: number) => {
    const eraserRadius = Math.max(14, size * 2.2) / cameraRef.current.scale
    const beforeCount = strokesRef.current.length
    const remaining = strokesRef.current.filter(
      (stroke) => !strokeHitTest(stroke, wx, wy, eraserRadius),
    )
    if (remaining.length !== beforeCount) {
      strokesRef.current = remaining
      erasedAnythingRef.current = true
      redraw()
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1) {
      return
    }

    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)

    const screenPos = getScreenPoint(event)
    activePointersRef.current.set(event.pointerId, {
      x: screenPos.x,
      y: screenPos.y,
      pointerType: event.pointerType,
    })

    // 2 simultaneous pointers -> pinch-to-zoom + pan (cancel any in-progress stroke)
    if (activePointersRef.current.size === 2) {
      startPinchIfTwoPointers()
      return
    }

    if (activePointersRef.current.size > 2) {
      cancelInProgressDraw()
      return
    }

    // Middle mouse button or Space + mouse drag -> pan
    const isMiddleMouse = event.pointerType === 'mouse' && event.button === 1
    const isSpacePan = event.pointerType === 'mouse' && spacePressedRef.current
    // Pen-only mode: 1 finger touch pans the sheet, while pen draws!
    const isTouchPanInPenOnly = penOnly && event.pointerType === 'touch'

    if (isMiddleMouse || isSpacePan || isTouchPanInPenOnly) {
      panPointerIdRef.current = event.pointerId
      lastPanPosRef.current = screenPos
      return
    }

    // In pen-only mode, ignore non-pen mouse clicks for drawing
    if (penOnly && event.pointerType !== 'pen') {
      return
    }

    drawPointerIdRef.current = event.pointerId
    const pressure =
      event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5
    const worldPt = screenToWorld(screenPos.x, screenPos.y, pressure)

    if (tool === 'eraser') {
      isErasingRef.current = true
      eraseSnapshotRef.current = [...strokesRef.current]
      erasedAnythingRef.current = false
      eraseAtWorld(worldPt.x, worldPt.y)
      return
    }

    activeStrokeRef.current = {
      points: [worldPt],
      color,
      size,
    }
    redraw()
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activePointersRef.current.has(event.pointerId)) return

    event.preventDefault()
    const screenPos = getScreenPoint(event)
    activePointersRef.current.set(event.pointerId, {
      x: screenPos.x,
      y: screenPos.y,
      pointerType: event.pointerType,
    })

    // Pinch-to-zoom + pan with 2 pointers
    if (activePointersRef.current.size === 2 && pinchSnapshotRef.current) {
      const [p1, p2] = Array.from(activePointersRef.current.values())
      const midX = (p1.x + p2.x) / 2
      const midY = (p1.y + p2.y) / 2
      const dist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y))
      const snap = pinchSnapshotRef.current

      const nextScale = clamp(snap.scale * (dist / snap.dist), MIN_SCALE, MAX_SCALE)
      const worldMidX = (snap.midX - snap.offsetX) / snap.scale
      const worldMidY = (snap.midY - snap.offsetY) / snap.scale

      cameraRef.current = {
        scale: nextScale,
        offsetX: midX - worldMidX * nextScale,
        offsetY: midY - worldMidY * nextScale,
      }
      syncCameraUi()
      redraw()
      return
    }

    // Single-pointer pan
    if (panPointerIdRef.current === event.pointerId && lastPanPosRef.current) {
      const dx = screenPos.x - lastPanPosRef.current.x
      const dy = screenPos.y - lastPanPosRef.current.y
      lastPanPosRef.current = screenPos

      cameraRef.current = {
        ...cameraRef.current,
        offsetX: cameraRef.current.offsetX + dx,
        offsetY: cameraRef.current.offsetY + dy,
      }
      syncCameraUi()
      redraw()
      return
    }

    // Drawing / Erasing
    if (drawPointerIdRef.current !== event.pointerId) return
    if (penOnly && event.pointerType !== 'pen') return

    const pressure =
      event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5
    const worldPt = screenToWorld(screenPos.x, screenPos.y, pressure)

    if (isErasingRef.current) {
      eraseAtWorld(worldPt.x, worldPt.y)
      return
    }

    if (!activeStrokeRef.current) return
    activeStrokeRef.current.points.push(worldPt)
    redraw()
  }

  const finishPointerInteraction = (
    event: React.PointerEvent<HTMLCanvasElement>,
  ) => {
    activePointersRef.current.delete(event.pointerId)

    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // Pointer capture already released
    }

    if (pinchSnapshotRef.current && activePointersRef.current.size < 2) {
      pinchSnapshotRef.current = null
    }

    if (panPointerIdRef.current === event.pointerId) {
      panPointerIdRef.current = null
      lastPanPosRef.current = null
      return
    }

    if (drawPointerIdRef.current !== event.pointerId) return
    drawPointerIdRef.current = null

    if (isErasingRef.current) {
      isErasingRef.current = false
      if (erasedAnythingRef.current && eraseSnapshotRef.current) {
        undoStackRef.current.push(eraseSnapshotRef.current)
        redoStackRef.current = []
        emitHistory()
        emitStrokes()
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
      emitStrokes()
    }
  }

  const cursorClass = spacePressed
    ? 'cursor-grab active:cursor-grabbing'
    : tool === 'eraser'
      ? 'cursor-cell'
      : 'cursor-crosshair'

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
        className={`block h-full w-full touch-none select-none ${cursorClass}`}
      />

      {/* Indicateur discret de zoom + reset vue */}
      <div className="pointer-events-auto absolute right-3 bottom-3 z-10 flex items-center gap-1 rounded-xl border border-white/10 bg-[#0E1420]/90 px-2 py-1 text-[11px] text-slate-300 shadow-sm backdrop-blur-sm">
        <span className="min-w-[3.2ch] text-center font-mono">{zoomPercent}%</span>
        {isViewMoved && (
          <button
            type="button"
            onClick={resetView}
            title="Réinitialiser la vue (100%)"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/15"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>
    </div>
  )
})

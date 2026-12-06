import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import {
  CheckCircle2,
  ClipboardCopy,
  Copy,
  HelpCircle,
  Lock,
  RotateCcw,
  Sigma,
  Sparkles,
  Stamp,
  Trash2,
  Unlock,
} from 'lucide-react'
import { getStroke } from 'perfect-freehand'
import {
  buildProtractorMarkStrokes,
  detectRulerEdgeSnap,
  drawProtractorOverlay,
  drawRulerOverlay,
  hitTestProtractor,
  hitTestRuler,
  normalizeAngleDeg,
  projectOntoRulerEdge,
  snapRulerAngleDeg,
  type ProtractorHitPart,
  type ProtractorState,
  type RulerHitPart,
  type RulerState,
} from '../engine/geometryTools'
import type {
  CanvasImage,
  PageBackground,
  PaperColor,
  ShapeKind,
  StrokePoint,
  VectorStroke,
} from '../services/atelierDb'

export type WhiteboardTool = 'pen' | 'highlighter' | 'shape' | 'lasso' | 'eraser'
export type EraserMode = 'stroke' | 'partial'
export type StylusButtonAction = 'eraser' | 'lasso'
export type WhiteboardBackground = PageBackground
export type LassoAiAction = 'verify' | 'explain' | 'latex'

export interface WhiteboardHistoryState {
  canUndo: boolean
  canRedo: boolean
  isEmpty: boolean
}

export interface WhiteboardCanvasProps {
  pageId: string
  initialStrokes: VectorStroke[]
  initialImages?: CanvasImage[]
  tool: WhiteboardTool
  color: string
  size: number
  shapeType?: ShapeKind
  background: WhiteboardBackground
  paperColor: PaperColor
  penOnly: boolean
  eraserMode?: EraserMode
  stylusButtonAction?: StylusButtonAction
  showRuler?: boolean
  showProtractor?: boolean
  wheelZoom?: boolean
  onHistoryChange?: (state: WhiteboardHistoryState) => void
  onStrokesChange?: (strokes: VectorStroke[]) => void
  onImagesChange?: (images: CanvasImage[]) => void
  onLassoAiAction?: (action: LassoAiAction, selectedIds: string[]) => void
  onAnalyzeImageRegion?: (imageBase64: string) => void
  onCopySelection?: (strokes: VectorStroke[]) => void
  className?: string
}

export interface WhiteboardCanvasHandle {
  exportPngBase64: () => string | null
  exportSelectionPngBase64: (selectedIds: string[]) => string | null
  insertImage: (img: { src: string; width: number; height: number }) => void
  pasteStrokes: (strokes: VectorStroke[]) => void
  getStrokes: () => VectorStroke[]
  clearSelection: () => void
  resetView: () => void
  undo: () => void
  redo: () => void
  clear: () => void
}

type ResizeHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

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

interface WorldBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface ResizeSession {
  handle: ResizeHandleId
  startBounds: WorldBounds
  snapshotStrokes: VectorStroke[]
  moved: boolean
}

interface ImageInteraction {
  mode: 'move' | 'resize'
  imageId: string
  handle?: ResizeHandleId
  startWorld: { x: number; y: number }
  startRect: { x: number; y: number; width: number; height: number }
  moved: boolean
}

interface RulerInteraction {
  part: Exclude<RulerHitPart, null>
  startWorld: { x: number; y: number }
  startRuler: RulerState
  startAngleOffset: number
}

interface ProtractorInteraction {
  part: Exclude<ProtractorHitPart, null>
  startWorld: { x: number; y: number }
  startProtractor: ProtractorState
}

export const PAPER_THEMES: Record<
  PaperColor,
  {
    label: string
    bg: string
    dot: string
    grid: string
    line: string
    margin: string
    isDark: boolean
  }
> = {
  dark: {
    label: 'Ardoise sombre',
    bg: '#0F172A',
    dot: 'rgba(148, 163, 184, 0.26)',
    grid: 'rgba(148, 163, 184, 0.13)',
    line: 'rgba(148, 163, 184, 0.16)',
    margin: 'rgba(52, 211, 153, 0.22)',
    isDark: true,
  },
  white: {
    label: 'Blanc',
    bg: '#FFFFFF',
    dot: 'rgba(100, 116, 139, 0.34)',
    grid: 'rgba(148, 163, 184, 0.26)',
    line: 'rgba(148, 163, 184, 0.30)',
    margin: 'rgba(239, 68, 68, 0.30)',
    isDark: false,
  },
  cream: {
    label: 'Crème',
    bg: '#FAF6EE',
    dot: 'rgba(120, 113, 108, 0.32)',
    grid: 'rgba(168, 162, 158, 0.26)',
    line: 'rgba(168, 162, 158, 0.30)',
    margin: 'rgba(217, 119, 6, 0.28)',
    isDark: false,
  },
  slate: {
    label: 'Gris clair',
    bg: '#F1F5F9',
    dot: 'rgba(100, 116, 139, 0.34)',
    grid: 'rgba(148, 163, 184, 0.28)',
    line: 'rgba(148, 163, 184, 0.32)',
    margin: 'rgba(16, 185, 129, 0.30)',
    isDark: false,
  },
}

const MIN_SCALE = 0.5
const MAX_SCALE = 3

function makeStrokeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `st-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeStrokes(strokes: VectorStroke[]): VectorStroke[] {
  return strokes.map((s) => ({
    ...s,
    id: s.id || makeStrokeId(),
    kind: s.kind ?? 'pen',
    points: s.points.map((p) => ({ ...p })),
  }))
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function average(a: number, b: number): number {
  return (a + b) / 2
}

function getHandlePositions(
  bounds: WorldBounds,
): Array<{ id: ResizeHandleId; x: number; y: number }> {
  const cx = (bounds.minX + bounds.maxX) / 2
  const cy = (bounds.minY + bounds.maxY) / 2
  return [
    { id: 'nw', x: bounds.minX, y: bounds.minY },
    { id: 'n', x: cx, y: bounds.minY },
    { id: 'ne', x: bounds.maxX, y: bounds.minY },
    { id: 'e', x: bounds.maxX, y: cy },
    { id: 'se', x: bounds.maxX, y: bounds.maxY },
    { id: 's', x: cx, y: bounds.maxY },
    { id: 'sw', x: bounds.minX, y: bounds.maxY },
    { id: 'w', x: bounds.minX, y: cy },
  ]
}

function hitTestResizeHandle(
  wx: number,
  wy: number,
  bounds: WorldBounds,
  scale: number,
): ResizeHandleId | null {
  const hitRadius = 18 / scale
  const hitRadiusSq = hitRadius * hitRadius
  const handles = getHandlePositions(bounds)
  for (const h of handles) {
    const dx = wx - h.x
    const dy = wy - h.y
    if (dx * dx + dy * dy <= hitRadiusSq) {
      return h.id
    }
  }
  return null
}

function drawFreehandStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
): void {
  if (stroke.points.length === 0) return

  const isHighlighter = stroke.kind === 'highlighter'
  const inputPoints = stroke.points.map((pt) => [pt.x, pt.y, pt.pressure])
  const outline = getStroke(inputPoints, {
    size: stroke.size,
    thinning: isHighlighter ? 0.08 : 0.55,
    smoothing: 0.5,
    streamline: 0.45,
    easing: (t) => t,
    simulatePressure: false,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
  })

  if (outline.length === 0) return

  ctx.save()
  if (isHighlighter) {
    ctx.globalAlpha = stroke.opacity ?? 0.35
  }
  ctx.fillStyle = stroke.color
  ctx.beginPath()

  if (outline.length === 1) {
    const [x, y] = outline[0]
    ctx.arc(x, y, stroke.size / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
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
  ctx.restore()
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  headLength: number,
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX)
  const spread = Math.PI / 7
  ctx.beginPath()
  ctx.moveTo(toX, toY)
  ctx.lineTo(
    toX - headLength * Math.cos(angle - spread),
    toY - headLength * Math.sin(angle - spread),
  )
  ctx.lineTo(
    toX - headLength * Math.cos(angle + spread),
    toY - headLength * Math.sin(angle + spread),
  )
  ctx.closePath()
  ctx.fill()
}

function drawVectorShape(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  isDrawingPreview = false,
): void {
  if (stroke.points.length < 2) return
  const p1 = stroke.points[0]
  const p2 = stroke.points[stroke.points.length - 1]
  const shapeType: ShapeKind = stroke.shapeType ?? 'line'
  const lineWidth = Math.max(1.5, stroke.size * 0.65)

  ctx.save()
  ctx.strokeStyle = stroke.color
  ctx.fillStyle = stroke.color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (shapeType === 'line') {
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.lineTo(p2.x, p2.y)
    ctx.stroke()
    ctx.restore()
    return
  }

  if (shapeType === 'arrow') {
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    const headLen = Math.min(20, Math.max(10, dist * 0.16), lineWidth * 4.5)
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.lineTo(p2.x, p2.y)
    ctx.stroke()
    if (dist > 6) {
      drawArrowHead(ctx, p1.x, p1.y, p2.x, p2.y, headLen)
    }
    ctx.restore()
    return
  }

  if (shapeType === 'rect') {
    const x = Math.min(p1.x, p2.x)
    const y = Math.min(p1.y, p2.y)
    const w = Math.abs(p2.x - p1.x)
    const h = Math.abs(p2.y - p1.y)
    ctx.strokeRect(x, y, w, h)
    ctx.restore()
    return
  }

  // Centered circle: p1 = center (xc, yc), p2 = point on circumference defining radius R
  if (shapeType === 'circle') {
    const cx = p1.x
    const cy = p1.y
    const r = Math.max(1, Math.hypot(p2.x - cx, p2.y - cy))

    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()

    // Discrete central crosshair reticle (always visible to align Mohr circles / origins)
    const cross = 5
    ctx.save()
    ctx.lineWidth = Math.max(1, lineWidth * 0.6)
    ctx.globalAlpha = 0.78
    ctx.beginPath()
    ctx.moveTo(cx - cross, cy)
    ctx.lineTo(cx + cross, cy)
    ctx.moveTo(cx, cy - cross)
    ctx.lineTo(cx, cy + cross)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(cx, cy, 2, 0, Math.PI * 2)
    ctx.fill()

    // Live radius line & readout during drawing
    if (isDrawingPreview && r > 12) {
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(p2.x, p2.y)
      ctx.stroke()
      ctx.setLineDash([])

      const mx = (cx + p2.x) / 2
      const my = (cy + p2.y) / 2
      const radiusGridUnits = (r / 28).toFixed(1)
      ctx.font = '600 11px ui-monospace, monospace'
      ctx.fillText(`R = ${radiusGridUnits} u`, mx + 6, my - 6)
    }
    ctx.restore()

    ctx.restore()
    return
  }

  if (shapeType === 'axes') {
    const minX = Math.min(p1.x, p2.x)
    const maxX = Math.max(p1.x, p2.x)
    const minY = Math.min(p1.y, p2.y)
    const maxY = Math.max(p1.y, p2.y)
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const w = Math.max(40, maxX - minX)
    const h = Math.max(40, maxY - minY)
    const left = cx - w / 2
    const right = cx + w / 2
    const top = cy - h / 2
    const bottom = cy + h / 2
    const headLen = Math.min(14, Math.max(8, Math.min(w, h) * 0.1))

    ctx.beginPath()
    ctx.moveTo(left, cy)
    ctx.lineTo(right, cy)
    ctx.stroke()
    drawArrowHead(ctx, left, cy, right, cy, headLen)

    ctx.beginPath()
    ctx.moveTo(cx, bottom)
    ctx.lineTo(cx, top)
    ctx.stroke()
    drawArrowHead(ctx, cx, bottom, cx, top, headLen)

    const step = 28
    const tickHalf = 4
    ctx.lineWidth = Math.max(1.2, lineWidth * 0.7)
    ctx.beginPath()
    for (let x = cx + step; x < right - headLen; x += step) {
      ctx.moveTo(x, cy - tickHalf)
      ctx.lineTo(x, cy + tickHalf)
    }
    for (let x = cx - step; x > left + 6; x -= step) {
      ctx.moveTo(x, cy - tickHalf)
      ctx.lineTo(x, cy + tickHalf)
    }
    for (let y = cy - step; y > top + headLen; y -= step) {
      ctx.moveTo(cx - tickHalf, y)
      ctx.lineTo(cx + tickHalf, y)
    }
    for (let y = cy + step; y < bottom - 6; y += step) {
      ctx.moveTo(cx - tickHalf, y)
      ctx.lineTo(cx + tickHalf, y)
    }
    ctx.stroke()

    ctx.font = 'italic 600 13px ui-serif, Georgia, serif'
    ctx.fillText('O', cx - 15, cy + 16)
    ctx.fillText('x', right - 12, cy + 16)
    ctx.fillText('y', cx + 10, top + 14)

    ctx.restore()
  }
}

function drawAnyStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  isPreview = false,
): void {
  if (stroke.kind === 'shape') {
    drawVectorShape(ctx, stroke, isPreview)
    return
  }
  drawFreehandStroke(ctx, stroke)
}

function drawStrokeListLayered(
  ctx: CanvasRenderingContext2D,
  strokes: VectorStroke[],
  activeStroke?: VectorStroke | null,
): void {
  for (const stroke of strokes) {
    if (stroke.kind === 'highlighter') {
      drawFreehandStroke(ctx, stroke)
    }
  }
  if (activeStroke && activeStroke.kind === 'highlighter') {
    drawFreehandStroke(ctx, activeStroke)
  }

  for (const stroke of strokes) {
    if (stroke.kind !== 'highlighter') {
      drawAnyStroke(ctx, stroke, false)
    }
  }
  if (activeStroke && activeStroke.kind !== 'highlighter') {
    drawAnyStroke(ctx, activeStroke, true)
  }
}

function drawWorldBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  background: WhiteboardBackground,
  paperColor: PaperColor,
): void {
  const theme = PAPER_THEMES[paperColor] ?? PAPER_THEMES.dark

  ctx.save()
  ctx.fillStyle = theme.bg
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

    ctx.fillStyle = theme.dot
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

    ctx.strokeStyle = theme.grid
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

    ctx.strokeStyle = theme.line
    ctx.lineWidth = 1 / scale
    ctx.beginPath()
    for (let y = startY; y <= worldBottom; y += lineSpacing) {
      ctx.moveTo(worldLeft, y)
      ctx.lineTo(worldRight, y)
    }
    ctx.stroke()

    ctx.strokeStyle = theme.margin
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

  if (stroke.kind === 'shape' && pts.length >= 2) {
    const p1 = pts[0]
    const p2 = pts[pts.length - 1]
    const shapeType = stroke.shapeType ?? 'line'

    if (shapeType === 'line' || shapeType === 'arrow') {
      return distToSegmentSquared(x, y, p1.x, p1.y, p2.x, p2.y) <= hitRadiusSq
    }

    if (shapeType === 'circle') {
      const r = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      const distToCenter = Math.hypot(x - p1.x, y - p1.y)
      return (
        Math.abs(distToCenter - r) <= hitRadius || distToCenter <= hitRadius
      )
    }

    const minX = Math.min(p1.x, p2.x) - hitRadius
    const maxX = Math.max(p1.x, p2.x) + hitRadius
    const minY = Math.min(p1.y, p2.y) - hitRadius
    const maxY = Math.max(p1.y, p2.y) + hitRadius
    if (x < minX || x > maxX || y < minY || y > maxY) return false

    if (shapeType === 'axes') {
      const cx = (p1.x + p2.x) / 2
      const cy = (p1.y + p2.y) / 2
      return (
        distToSegmentSquared(x, y, minX, cy, maxX, cy) <= hitRadiusSq ||
        distToSegmentSquared(x, y, cx, minY, cx, maxY) <= hitRadiusSq
      )
    }

    const inMinX = Math.min(p1.x, p2.x) + hitRadius
    const inMaxX = Math.max(p1.x, p2.x) - hitRadius
    const inMinY = Math.min(p1.y, p2.y) + hitRadius
    const inMaxY = Math.max(p1.y, p2.y) - hitRadius
    const strictlyInside =
      inMaxX > inMinX &&
      inMaxY > inMinY &&
      x > inMinX &&
      x < inMaxX &&
      y > inMinY &&
      y < inMaxY
    return !strictlyInside
  }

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

function isStylusSecondaryOrEraserButton(
  event: React.PointerEvent<HTMLCanvasElement>,
): boolean {
  if (event.pointerType !== 'pen') return false
  return (
    (event.buttons & 2) !== 0 ||
    (event.buttons & 32) !== 0 ||
    event.button === 2 ||
    event.button === 5
  )
}

function clipSegmentOutsideCircle(
  p1: StrokePoint,
  p2: StrokePoint,
  cx: number,
  cy: number,
  r: number,
): Array<[StrokePoint, StrokePoint]> {
  const dx = p2.x - p1.x
  const dy = p2.y - p1.y
  const fx = p1.x - cx
  const fy = p1.y - cy
  const a = dx * dx + dy * dy

  if (a < 1e-8) {
    return fx * fx + fy * fy <= r * r ? [] : [[p1, p2]]
  }

  const b = 2 * (fx * dx + fy * dy)
  const c = fx * fx + fy * fy - r * r
  const disc = b * b - 4 * a * c
  if (disc <= 0) {
    return [[p1, p2]]
  }

  const sqrtDisc = Math.sqrt(disc)
  const t1 = (-b - sqrtDisc) / (2 * a)
  const t2 = (-b + sqrtDisc) / (2 * a)

  if (t2 <= 0 || t1 >= 1) {
    return [[p1, p2]]
  }

  const lerpPt = (t: number): StrokePoint => ({
    x: p1.x + t * dx,
    y: p1.y + t * dy,
    pressure: p1.pressure + t * (p2.pressure - p1.pressure),
  })

  const out: Array<[StrokePoint, StrokePoint]> = []
  if (t1 > 1e-4) {
    out.push([p1, lerpPt(Math.min(1, t1))])
  }
  if (t2 < 1 - 1e-4) {
    out.push([lerpPt(Math.max(0, t2)), p2])
  }
  return out
}

function polylineLength(pts: StrokePoint[]): number {
  let len = 0
  for (let i = 1; i < pts.length; i += 1) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)
  }
  return len
}

function erasePolylinePartial(
  stroke: VectorStroke,
  cx: number,
  cy: number,
  radius: number,
): VectorStroke[] | null {
  const pts = stroke.points
  if (pts.length === 0) return null

  const cutR = radius + stroke.size * 0.35
  if (pts.length === 1) {
    if (Math.hypot(pts[0].x - cx, pts[0].y - cy) <= cutR) {
      return []
    }
    return null
  }

  const chains: StrokePoint[][] = []
  let current: StrokePoint[] | null = null
  let modified = false

  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]
    const b = pts[i + 1]
    const pieces = clipSegmentOutsideCircle(a, b, cx, cy, cutR)
    if (pieces.length !== 1 || pieces[0][0] !== a || pieces[0][1] !== b) {
      modified = true
    }

    if (pieces.length === 0) {
      if (current && current.length >= 2) {
        chains.push(current)
      }
      current = null
      continue
    }

    for (const [pa, pb] of pieces) {
      if (
        current &&
        Math.hypot(
          current[current.length - 1].x - pa.x,
          current[current.length - 1].y - pa.y,
        ) < 1e-3
      ) {
        current.push(pb)
      } else {
        if (current && current.length >= 2) {
          chains.push(current)
        }
        current = [pa, pb]
      }
    }
  }

  if (current && current.length >= 2) {
    chains.push(current)
  }

  if (!modified) return null

  return chains
    .filter((chain) => polylineLength(chain) >= 1.5)
    .map((chain) => ({
      ...stroke,
      id: makeStrokeId(),
      points: chain,
    }))
}

function cutShapeSegment(
  base: VectorStroke,
  a: StrokePoint,
  b: StrokePoint,
  isArrow: boolean,
  cx: number,
  cy: number,
  cutR: number,
): VectorStroke[] | null {
  const pieces = clipSegmentOutsideCircle(a, b, cx, cy, cutR)
  if (pieces.length === 1 && pieces[0][0] === a && pieces[0][1] === b) {
    return null
  }
  const out: VectorStroke[] = []
  for (const [q1, q2] of pieces) {
    if (Math.hypot(q2.x - q1.x, q2.y - q1.y) < 2) continue
    const keepArrow = isArrow && q2 === b
    out.push({
      ...base,
      id: makeStrokeId(),
      kind: 'shape',
      shapeType: keepArrow ? 'arrow' : 'line',
      points: [q1, q2],
    })
  }
  return out
}

function eraseShapePartial(
  stroke: VectorStroke,
  cx: number,
  cy: number,
  radius: number,
): VectorStroke[] | null {
  const pts = stroke.points
  if (pts.length < 2) return null

  const p1 = pts[0]
  const p2 = pts[pts.length - 1]
  const shapeType: ShapeKind = stroke.shapeType ?? 'line'
  const cutR = radius + Math.max(1.5, stroke.size * 0.65) * 0.5

  if (shapeType === 'line' || shapeType === 'arrow') {
    return cutShapeSegment(
      stroke,
      p1,
      p2,
      shapeType === 'arrow',
      cx,
      cy,
      cutR,
    )
  }

  const pt = (x: number, y: number): StrokePoint => ({ x, y, pressure: 0.5 })

  if (shapeType === 'rect') {
    const minX = Math.min(p1.x, p2.x)
    const maxX = Math.max(p1.x, p2.x)
    const minY = Math.min(p1.y, p2.y)
    const maxY = Math.max(p1.y, p2.y)
    const edges: Array<[StrokePoint, StrokePoint]> = [
      [pt(minX, minY), pt(maxX, minY)],
      [pt(maxX, minY), pt(maxX, maxY)],
      [pt(maxX, maxY), pt(minX, maxY)],
      [pt(minX, maxY), pt(minX, minY)],
    ]
    let anyModified = false
    const result: VectorStroke[] = []
    for (const [ea, eb] of edges) {
      const cut = cutShapeSegment(stroke, ea, eb, false, cx, cy, cutR)
      if (cut === null) {
        result.push({
          ...stroke,
          id: makeStrokeId(),
          kind: 'shape',
          shapeType: 'line',
          points: [ea, eb],
        })
      } else {
        anyModified = true
        result.push(...cut)
      }
    }
    return anyModified ? result : null
  }

  if (shapeType === 'circle') {
    const acx = p1.x
    const acy = p1.y
    const r = Math.max(1, Math.hypot(p2.x - acx, p2.y - acy))
    const distToCenter = Math.hypot(cx - acx, cy - acy)
    if (Math.abs(distToCenter - r) > cutR) return null

    const segments = 72
    let anyModified = false
    const result: VectorStroke[] = []
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2
      const a1 = ((i + 1) / segments) * Math.PI * 2
      const ea = pt(acx + r * Math.cos(a0), acy + r * Math.sin(a0))
      const eb = pt(acx + r * Math.cos(a1), acy + r * Math.sin(a1))
      const cut = cutShapeSegment(stroke, ea, eb, false, cx, cy, cutR)
      if (cut === null) {
        result.push({
          ...stroke,
          id: makeStrokeId(),
          kind: 'shape',
          shapeType: 'line',
          points: [ea, eb],
        })
      } else {
        anyModified = true
        result.push(...cut)
      }
    }
    return anyModified ? result : null
  }

  if (shapeType === 'axes') {
    const minX = Math.min(p1.x, p2.x)
    const maxX = Math.max(p1.x, p2.x)
    const minY = Math.min(p1.y, p2.y)
    const maxY = Math.max(p1.y, p2.y)
    const acx = (minX + maxX) / 2
    const acy = (minY + maxY) / 2
    const w = Math.max(40, maxX - minX)
    const h = Math.max(40, maxY - minY)
    const left = acx - w / 2
    const right = acx + w / 2
    const top = acy - h / 2
    const bottom = acy + h / 2
    const headLen = Math.min(14, Math.max(8, Math.min(w, h) * 0.1))
    const step = 28
    const tickHalf = 4

    const primitives: Array<{ a: StrokePoint; b: StrokePoint; arrow: boolean }> =
      [
        { a: pt(left, acy), b: pt(right, acy), arrow: true },
        { a: pt(acx, bottom), b: pt(acx, top), arrow: true },
      ]

    for (let x = acx + step; x < right - headLen; x += step) {
      primitives.push({
        a: pt(x, acy - tickHalf),
        b: pt(x, acy + tickHalf),
        arrow: false,
      })
    }
    for (let x = acx - step; x > left + 6; x -= step) {
      primitives.push({
        a: pt(x, acy - tickHalf),
        b: pt(x, acy + tickHalf),
        arrow: false,
      })
    }
    for (let y = acy - step; y > top + headLen; y -= step) {
      primitives.push({
        a: pt(acx - tickHalf, y),
        b: pt(acx + tickHalf, y),
        arrow: false,
      })
    }
    for (let y = acy + step; y < bottom - 6; y += step) {
      primitives.push({
        a: pt(acx - tickHalf, y),
        b: pt(acx + tickHalf, y),
        arrow: false,
      })
    }

    let anyModified = false
    const result: VectorStroke[] = []
    for (const prim of primitives) {
      const cut = cutShapeSegment(
        stroke,
        prim.a,
        prim.b,
        prim.arrow,
        cx,
        cy,
        cutR,
      )
      if (cut === null) {
        result.push({
          ...stroke,
          id: makeStrokeId(),
          kind: 'shape',
          shapeType: prim.arrow ? 'arrow' : 'line',
          points: [prim.a, prim.b],
        })
      } else {
        anyModified = true
        result.push(...cut)
      }
    }
    return anyModified ? result : null
  }

  return null
}

function eraseStrokePartial(
  stroke: VectorStroke,
  cx: number,
  cy: number,
  radius: number,
): VectorStroke[] | null {
  if (!strokeHitTest(stroke, cx, cy, radius)) return null
  if (stroke.kind === 'shape') {
    return eraseShapePartial(stroke, cx, cy, radius)
  }
  return erasePolylinePartial(stroke, cx, cy, radius)
}

function pointInPolygon(
  x: number,
  y: number,
  polygon: Array<{ x: number; y: number }>,
): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x
    const yi = polygon[i].y
    const xj = polygon[j].x
    const yj = polygon[j].y

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function isStrokeInLasso(
  stroke: VectorStroke,
  polygon: Array<{ x: number; y: number }>,
): boolean {
  if (polygon.length < 3 || stroke.points.length === 0) return false

  if (stroke.kind === 'shape' && stroke.points.length >= 2) {
    const p1 = stroke.points[0]
    const p2 = stroke.points[stroke.points.length - 1]
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
    const samples = [p1, p2, mid]
    const hits = samples.filter((pt) => pointInPolygon(pt.x, pt.y, polygon)).length
    return hits >= 1
  }

  const pts = stroke.points
  const step = Math.max(1, Math.floor(pts.length / 24))
  let sampled = 0
  let insideCount = 0
  for (let i = 0; i < pts.length; i += step) {
    sampled += 1
    if (pointInPolygon(pts[i].x, pts[i].y, polygon)) {
      insideCount += 1
    }
  }
  return sampled > 0 && insideCount / sampled >= 0.5
}

function computeContentBounds(
  strokes: VectorStroke[],
  images: CanvasImage[] = [],
): WorldBounds | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const img of images) {
    if (img.x < minX) minX = img.x
    if (img.y < minY) minY = img.y
    if (img.x + img.width > maxX) maxX = img.x + img.width
    if (img.y + img.height > maxY) maxY = img.y + img.height
  }

  for (const stroke of strokes) {
    const pad = Math.max(6, stroke.size * 0.6)
    if (stroke.kind === 'shape' && stroke.shapeType === 'circle' && stroke.points.length >= 2) {
      const cx = stroke.points[0].x
      const cy = stroke.points[0].y
      const r = Math.hypot(
        stroke.points[1].x - cx,
        stroke.points[1].y - cy,
      )
      minX = Math.min(minX, cx - r - pad)
      minY = Math.min(minY, cy - r - pad)
      maxX = Math.max(maxX, cx + r + pad)
      maxY = Math.max(maxY, cy + r + pad)
      continue
    }

    for (const pt of stroke.points) {
      if (pt.x - pad < minX) minX = pt.x - pad
      if (pt.y - pad < minY) minY = pt.y - pad
      if (pt.x + pad > maxX) maxX = pt.x + pad
      if (pt.y + pad > maxY) maxY = pt.y + pad
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  return { minX, minY, maxX, maxY }
}

function drawCanvasImages(
  ctx: CanvasRenderingContext2D,
  images: CanvasImage[],
  imageCache: Map<string, HTMLImageElement>,
): void {
  for (const item of images) {
    const el = imageCache.get(item.id)
    if (el && el.complete && el.naturalWidth > 0) {
      ctx.drawImage(el, item.x, item.y, item.width, item.height)
    }
  }
}

function renderSceneToPngBase64(
  strokes: VectorStroke[],
  images: CanvasImage[],
  imageCache: Map<string, HTMLImageElement>,
  bgColor: string,
  boundsOverride?: WorldBounds,
  minSize?: { width: number; height: number },
  margin = 40,
): string | null {
  const bounds = boundsOverride ?? computeContentBounds(strokes, images)
  if (!bounds) return null

  const contentMinX = minSize
    ? Math.min(0, bounds.minX - margin)
    : bounds.minX - margin
  const contentMinY = minSize
    ? Math.min(0, bounds.minY - margin)
    : bounds.minY - margin
  const contentMaxX = minSize
    ? Math.max(minSize.width, bounds.maxX + margin)
    : bounds.maxX + margin
  const contentMaxY = minSize
    ? Math.max(minSize.height, bounds.maxY + margin)
    : bounds.maxY + margin

  const worldW = Math.max(1, contentMaxX - contentMinX)
  const worldH = Math.max(1, contentMaxY - contentMinY)

  const maxDim = 2048
  const baseScale = Math.min(window.devicePixelRatio || 1, 2)
  const scaleDown = Math.min(1, maxDim / Math.max(worldW, worldH))
  const exportScale = Math.max(0.75, baseScale * scaleDown)

  const offscreen = document.createElement('canvas')
  offscreen.width = Math.max(1, Math.floor(worldW * exportScale))
  offscreen.height = Math.max(1, Math.floor(worldH * exportScale))

  const ctx = offscreen.getContext('2d')
  if (!ctx) return null

  ctx.setTransform(exportScale, 0, 0, exportScale, 0, 0)
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, worldW, worldH)

  ctx.translate(-contentMinX, -contentMinY)
  drawCanvasImages(ctx, images, imageCache)
  drawStrokeListLayered(ctx, strokes)

  const dataUrl = offscreen.toDataURL('image/png')
  const commaIndex = dataUrl.indexOf(',')
  return commaIndex !== -1 ? dataUrl.slice(commaIndex + 1) : dataUrl
}

export const WhiteboardCanvas = forwardRef<
  WhiteboardCanvasHandle,
  WhiteboardCanvasProps
>(function WhiteboardCanvas(
  {
    pageId,
    initialStrokes,
    initialImages = [],
    tool,
    color,
    size,
    shapeType = 'line',
    background,
    paperColor,
    penOnly,
    eraserMode = 'stroke',
    stylusButtonAction = 'eraser',
    showRuler = false,
    showProtractor = false,
    wheelZoom = false,
    onHistoryChange,
    onStrokesChange,
    onImagesChange,
    onLassoAiAction,
    onAnalyzeImageRegion,
    onCopySelection,
    className = '',
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const strokesRef = useRef<VectorStroke[]>([])
  const imagesRef = useRef<CanvasImage[]>([])
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map())

  const undoStackRef = useRef<VectorStroke[][]>([])
  const redoStackRef = useRef<VectorStroke[][]>([])
  const activeStrokeRef = useRef<VectorStroke | null>(null)
  const snappedRulerEdgeRef = useRef<'top' | 'bottom' | null>(null)

  // Selection (strokes OR single image)
  const lassoPathRef = useRef<Array<{ x: number; y: number }>>([])
  const selectedIdsRef = useRef<Set<string>>(new Set())
  const selectedImageIdRef = useRef<string | null>(null)

  const isDraggingSelectionRef = useRef(false)
  const dragSelectionSnapshotRef = useRef<VectorStroke[] | null>(null)
  const dragLastWorldRef = useRef<{ x: number; y: number } | null>(null)
  const dragMovedRef = useRef(false)
  const resizeSessionRef = useRef<ResizeSession | null>(null)
  const imageInteractionRef = useRef<ImageInteraction | null>(null)

  // Geometry overlays (Ruler & Protractor)
  const rulerRef = useRef<RulerState>({
    x: 360,
    y: 260,
    length: 440,
    thickness: 52,
    angleDeg: 0,
  })
  const protractorRef = useRef<ProtractorState>({
    x: 360,
    y: 280,
    radius: 135,
    rotationDeg: 0,
    mode: '180',
    measureAngleDeg: 45,
  })
  const rulerInteractionRef = useRef<RulerInteraction | null>(null)
  const protractorInteractionRef = useRef<ProtractorInteraction | null>(null)

  const [protractorUi, setProtractorUi] = useState<{
    mode: '180' | '360'
    measureAngleDeg: number
  }>({ mode: '180', measureAngleDeg: 45 })

  const [selectionUi, setSelectionUi] = useState<{
    ids: string[]
    screenLeft: number
    screenTop: number
    screenWidth: number
  } | null>(null)

  const [selectedImageUi, setSelectedImageUi] = useState<{
    id: string
    locked: boolean
    screenLeft: number
    screenTop: number
    screenWidth: number
  } | null>(null)

  // Camera state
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
  const eraserCursorWorldRef = useRef<{ x: number; y: number } | null>(null)
  const lastEraseWorldRef = useRef<{ x: number; y: number } | null>(null)
  const stylusOverrideToolRef = useRef<WhiteboardTool | null>(null)
  const [stylusActiveTool, setStylusActiveTool] = useState<WhiteboardTool | null>(
    null,
  )
  const eraserModeRef = useRef<EraserMode>(eraserMode)
  const stylusButtonActionRef = useRef<StylusButtonAction>(stylusButtonAction)
  eraserModeRef.current = eraserMode
  stylusButtonActionRef.current = stylusButtonAction

  const dimensionsRef = useRef<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const backgroundRef = useRef<WhiteboardBackground>(background)
  const paperColorRef = useRef<PaperColor>(paperColor)
  const showRulerRef = useRef(showRuler)
  const showProtractorRef = useRef(showProtractor)

  const syncSelectionUi = useCallback(() => {
    // Stroke selection UI
    const ids = Array.from(selectedIdsRef.current)
    if (ids.length === 0) {
      setSelectionUi(null)
    } else {
      const selectedStrokes = strokesRef.current.filter(
        (s) => s.id && selectedIdsRef.current.has(s.id),
      )
      const bounds = computeContentBounds(selectedStrokes)
      if (!bounds) {
        selectedIdsRef.current.clear()
        setSelectionUi(null)
      } else {
        const cam = cameraRef.current
        const screenLeft = bounds.minX * cam.scale + cam.offsetX
        const screenTop = bounds.minY * cam.scale + cam.offsetY
        const screenRight = bounds.maxX * cam.scale + cam.offsetX
        setSelectionUi({
          ids,
          screenLeft,
          screenTop,
          screenWidth: Math.max(40, screenRight - screenLeft),
        })
      }
    }

    // Image selection UI
    const imgId = selectedImageIdRef.current
    if (!imgId) {
      setSelectedImageUi(null)
    } else {
      const img = imagesRef.current.find((it) => it.id === imgId)
      if (!img) {
        selectedImageIdRef.current = null
        setSelectedImageUi(null)
      } else {
        const cam = cameraRef.current
        const screenLeft = img.x * cam.scale + cam.offsetX
        const screenTop = img.y * cam.scale + cam.offsetY
        const screenWidth = img.width * cam.scale
        setSelectedImageUi({
          id: img.id,
          locked: Boolean(img.locked),
          screenLeft,
          screenTop,
          screenWidth: Math.max(40, screenWidth),
        })
      }
    }
  }, [])

  const syncCameraUi = useCallback(() => {
    const cam = cameraRef.current
    setZoomPercent(Math.round(cam.scale * 100))
    setIsViewMoved(
      Math.abs(cam.scale - 1) > 0.01 ||
        Math.abs(cam.offsetX) > 2 ||
        Math.abs(cam.offsetY) > 2,
    )
    if (selectedIdsRef.current.size > 0 || selectedImageIdRef.current) {
      syncSelectionUi()
    }
  }, [syncSelectionUi])

  const emitHistory = useCallback(() => {
    onHistoryChange?.({
      canUndo: undoStackRef.current.length > 0,
      canRedo: redoStackRef.current.length > 0,
      isEmpty: strokesRef.current.length === 0 && imagesRef.current.length === 0,
    })
  }, [onHistoryChange])

  const emitStrokes = useCallback(() => {
    onStrokesChange?.([...strokesRef.current])
  }, [onStrokesChange])

  const emitImages = useCallback(() => {
    onImagesChange?.([...imagesRef.current])
  }, [onImagesChange])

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

    // 1. Paper & Pattern
    drawWorldBackground(
      ctx,
      width,
      height,
      cam,
      backgroundRef.current,
      paperColorRef.current,
    )

    ctx.translate(cam.offsetX, cam.offsetY)
    ctx.scale(cam.scale, cam.scale)

    // 2. Canvas Images (underneath highlighters, shapes & pen ink!)
    drawCanvasImages(ctx, imagesRef.current, imageCacheRef.current)

    // 3. Highlighters, Pen & Shapes
    drawStrokeListLayered(ctx, strokesRef.current, activeStrokeRef.current)

    // 4. Lasso polygon in progress
    if (lassoPathRef.current.length > 1) {
      ctx.save()
      ctx.strokeStyle = '#10B981'
      ctx.fillStyle = 'rgba(16, 185, 129, 0.10)'
      ctx.lineWidth = 1.75 / cam.scale
      ctx.setLineDash([6 / cam.scale, 4 / cam.scale])
      ctx.beginPath()
      ctx.moveTo(lassoPathRef.current[0].x, lassoPathRef.current[0].y)
      for (let i = 1; i < lassoPathRef.current.length; i += 1) {
        ctx.lineTo(lassoPathRef.current[i].x, lassoPathRef.current[i].y)
      }
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }

    // 5. Stroke selection box + 8 handles
    if (selectedIdsRef.current.size > 0) {
      const selectedStrokes = strokesRef.current.filter(
        (s) => s.id && selectedIdsRef.current.has(s.id),
      )
      const bounds = computeContentBounds(selectedStrokes)
      if (bounds) {
        ctx.save()
        ctx.strokeStyle = '#F59E0B'
        ctx.fillStyle = 'rgba(245, 158, 11, 0.06)'
        ctx.lineWidth = 1.5 / cam.scale
        ctx.setLineDash([6 / cam.scale, 4 / cam.scale])
        ctx.fillRect(
          bounds.minX,
          bounds.minY,
          bounds.maxX - bounds.minX,
          bounds.maxY - bounds.minY,
        )
        ctx.strokeRect(
          bounds.minX,
          bounds.minY,
          bounds.maxX - bounds.minX,
          bounds.maxY - bounds.minY,
        )

        ctx.setLineDash([])
        const handleRadius = 5.5 / cam.scale
        for (const handle of getHandlePositions(bounds)) {
          ctx.beginPath()
          ctx.arc(handle.x, handle.y, handleRadius, 0, Math.PI * 2)
          ctx.fillStyle = '#0F172A'
          ctx.fill()
          ctx.lineWidth = 2 / cam.scale
          ctx.strokeStyle = '#F59E0B'
          ctx.stroke()
        }
        ctx.restore()
      }
    }

    // 6. Selected Image box + 8 handles
    if (selectedImageIdRef.current) {
      const img = imagesRef.current.find((it) => it.id === selectedImageIdRef.current)
      if (img) {
        const bounds: WorldBounds = {
          minX: img.x,
          minY: img.y,
          maxX: img.x + img.width,
          maxY: img.y + img.height,
        }
        ctx.save()
        ctx.strokeStyle = img.locked ? '#94A3B8' : '#34D399'
        ctx.lineWidth = 1.75 / cam.scale
        ctx.setLineDash([6 / cam.scale, 4 / cam.scale])
        ctx.strokeRect(img.x, img.y, img.width, img.height)

        if (!img.locked) {
          ctx.setLineDash([])
          const handleRadius = 5.5 / cam.scale
          for (const handle of getHandlePositions(bounds)) {
            ctx.beginPath()
            ctx.arc(handle.x, handle.y, handleRadius, 0, Math.PI * 2)
            ctx.fillStyle = '#0F172A'
            ctx.fill()
            ctx.lineWidth = 2 / cam.scale
            ctx.strokeStyle = '#34D399'
            ctx.stroke()
          }
        }
        ctx.restore()
      }
    }

    // 7. Interactive Geometry Overlays (Ruler & Protractor)
    if (showRulerRef.current) {
      drawRulerOverlay(ctx, rulerRef.current, cam.scale)
    }
    if (showProtractorRef.current) {
      drawProtractorOverlay(ctx, protractorRef.current, cam.scale)
    }

    // 8. Eraser cursor ring (helps precision when using partial eraser or stylus button)
    if (eraserCursorWorldRef.current) {
      const eraserRadius = Math.max(14, size * 2.2) / cam.scale
      const { x: ex, y: ey } = eraserCursorWorldRef.current
      ctx.save()
      ctx.beginPath()
      ctx.arc(ex, ey, eraserRadius, 0, Math.PI * 2)
      ctx.strokeStyle =
        eraserModeRef.current === 'partial'
          ? 'rgba(244, 63, 94, 0.9)'
          : 'rgba(248, 113, 113, 0.75)'
      ctx.fillStyle =
        eraserModeRef.current === 'partial'
          ? 'rgba(244, 63, 94, 0.10)'
          : 'rgba(248, 113, 113, 0.08)'
      ctx.lineWidth = 1.5 / cam.scale
      if (eraserModeRef.current === 'partial') {
        ctx.setLineDash([4 / cam.scale, 3 / cam.scale])
      }
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }

    ctx.restore()
  }, [size])

  const preloadImages = useCallback(
    (items: CanvasImage[]) => {
      for (const item of items) {
        const cached = imageCacheRef.current.get(item.id)
        if (cached && cached.src === item.src) continue
        const el = new Image()
        el.onload = () => redraw()
        el.src = item.src
        imageCacheRef.current.set(item.id, el)
      }
    },
    [redraw],
  )

  const clearSelection = useCallback(() => {
    if (
      selectedIdsRef.current.size === 0 &&
      !selectedImageIdRef.current &&
      lassoPathRef.current.length === 0
    ) {
      return
    }
    selectedIdsRef.current.clear()
    selectedImageIdRef.current = null
    lassoPathRef.current = []
    setSelectionUi(null)
    setSelectedImageUi(null)
    redraw()
  }, [redraw])

  const resetView = useCallback(() => {
    cameraRef.current = { scale: 1, offsetX: 0, offsetY: 0 }
    syncCameraUi()
    redraw()
  }, [redraw, syncCameraUi])

  useEffect(() => {
    backgroundRef.current = background
    redraw()
  }, [background, redraw])

  useEffect(() => {
    paperColorRef.current = paperColor
    redraw()
  }, [paperColor, redraw])

  useEffect(() => {
    showRulerRef.current = showRuler
    if (showRuler && dimensionsRef.current.width > 0) {
      const cam = cameraRef.current
      rulerRef.current = {
        ...rulerRef.current,
        x: (dimensionsRef.current.width / 2 - cam.offsetX) / cam.scale,
        y: (dimensionsRef.current.height / 2 - cam.offsetY) / cam.scale,
      }
    }
    redraw()
  }, [showRuler, redraw])

  useEffect(() => {
    showProtractorRef.current = showProtractor
    if (showProtractor && dimensionsRef.current.width > 0) {
      const cam = cameraRef.current
      protractorRef.current = {
        ...protractorRef.current,
        x: (dimensionsRef.current.width / 2 - cam.offsetX) / cam.scale,
        y: (dimensionsRef.current.height / 2 - cam.offsetY) / cam.scale,
      }
    }
    redraw()
  }, [showProtractor, redraw])

  useEffect(() => {
    wheelZoomRef.current = wheelZoom
  }, [wheelZoom])

  useEffect(() => {
    if (tool !== 'lasso' && tool !== 'shape') {
      clearSelection()
    }
  }, [tool, clearSelection])

  // Load page strokes & images whenever pageId changes
  useEffect(() => {
    strokesRef.current = normalizeStrokes(initialStrokes)
    imagesRef.current = (initialImages ?? []).map((it) => ({ ...it }))
    imageCacheRef.current.clear()
    preloadImages(imagesRef.current)

    undoStackRef.current = []
    redoStackRef.current = []
    activeStrokeRef.current = null
    lassoPathRef.current = []
    selectedIdsRef.current.clear()
    selectedImageIdRef.current = null
    setSelectionUi(null)
    setSelectedImageUi(null)
    drawPointerIdRef.current = null
    panPointerIdRef.current = null
    pinchSnapshotRef.current = null
    resizeSessionRef.current = null
    imageInteractionRef.current = null
    rulerInteractionRef.current = null
    protractorInteractionRef.current = null
    activePointersRef.current.clear()
    isErasingRef.current = false
    eraseSnapshotRef.current = null
    erasedAnythingRef.current = false
    isDraggingSelectionRef.current = false
    dragSelectionSnapshotRef.current = null
    cameraRef.current = { scale: 1, offsetX: 0, offsetY: 0 }
    syncCameraUi()
    redraw()
    emitHistory()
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

  // Native non-passive wheel listener for Ctrl+Wheel zoom toward cursor
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const handleWheel = (event: WheelEvent) => {
      const shouldZoom = event.ctrlKey || event.metaKey || wheelZoomRef.current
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

  // ResizeObserver for HiDPI canvas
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
      if (selectedIdsRef.current.size > 0 || selectedImageIdRef.current) {
        syncSelectionUi()
      }
    }

    syncSize()
    const observer = new ResizeObserver(() => syncSize())
    observer.observe(container)
    return () => observer.disconnect()
  }, [redraw, syncSelectionUi])

  useImperativeHandle(
    ref,
    () => ({
      exportPngBase64: () => {
        if (strokesRef.current.length === 0 && imagesRef.current.length === 0) {
          return null
        }
        const theme = PAPER_THEMES[paperColorRef.current] ?? PAPER_THEMES.dark
        return renderSceneToPngBase64(
          strokesRef.current,
          imagesRef.current,
          imageCacheRef.current,
          theme.bg,
          undefined,
          {
            width: Math.max(dimensionsRef.current.width, 640),
            height: Math.max(dimensionsRef.current.height, 420),
          },
          48,
        )
      },
      exportSelectionPngBase64: (selectedIds: string[]) => {
        const idSet = new Set(selectedIds)
        const subset = strokesRef.current.filter(
          (s) => s.id && idSet.has(s.id),
        )
        if (subset.length === 0) return null
        const bounds = computeContentBounds(subset)
        if (!bounds) return null
        // Include any images intersecting the selected strokes bounds
        const overlappingImages = imagesRef.current.filter(
          (img) =>
            img.x <= bounds.maxX &&
            img.x + img.width >= bounds.minX &&
            img.y <= bounds.maxY &&
            img.y + img.height >= bounds.minY,
        )
        const theme = PAPER_THEMES[paperColorRef.current] ?? PAPER_THEMES.dark
        return renderSceneToPngBase64(
          subset,
          overlappingImages,
          imageCacheRef.current,
          theme.bg,
          bounds,
          undefined,
          36,
        )
      },
      insertImage: ({ src, width, height }) => {
        const cam = cameraRef.current
        const viewW = Math.max(320, dimensionsRef.current.width)
        const viewH = Math.max(240, dimensionsRef.current.height)

        const maxDisplayW = (viewW * 0.58) / cam.scale
        const maxDisplayH = (viewH * 0.58) / cam.scale
        const scaleFit = Math.min(1, maxDisplayW / width, maxDisplayH / height)
        const targetW = Math.max(80, Math.round(width * scaleFit))
        const targetH = Math.max(60, Math.round(height * scaleFit))

        const centerWorldX = (viewW / 2 - cam.offsetX) / cam.scale
        const centerWorldY = (viewH / 2 - cam.offsetY) / cam.scale

        const newImg: CanvasImage = {
          id: makeStrokeId(),
          src,
          x: Math.round(centerWorldX - targetW / 2),
          y: Math.round(centerWorldY - targetH / 2),
          width: targetW,
          height: targetH,
          locked: false,
        }

        imagesRef.current = [...imagesRef.current, newImg]
        preloadImages([newImg])
        selectedIdsRef.current.clear()
        selectedImageIdRef.current = newImg.id
        syncSelectionUi()
        redraw()
        emitHistory()
        emitImages()
      },
      pasteStrokes: (incoming: VectorStroke[]) => {
        if (incoming.length === 0) return
        const bounds = computeContentBounds(incoming)
        const cam = cameraRef.current
        const viewCenterWorldX =
          (dimensionsRef.current.width / 2 - cam.offsetX) / cam.scale
        const viewCenterWorldY =
          (dimensionsRef.current.height / 2 - cam.offsetY) / cam.scale

        let dx = 24
        let dy = 24
        if (bounds) {
          const srcCx = (bounds.minX + bounds.maxX) / 2
          const srcCy = (bounds.minY + bounds.maxY) / 2
          dx = viewCenterWorldX - srcCx
          dy = viewCenterWorldY - srcCy
        }

        const newIds = new Set<string>()
        const clones: VectorStroke[] = incoming.map((s) => {
          const id = makeStrokeId()
          newIds.add(id)
          return {
            ...s,
            id,
            points: s.points.map((pt) => ({
              ...pt,
              x: pt.x + dx,
              y: pt.y + dy,
            })),
          }
        })

        undoStackRef.current.push([...strokesRef.current])
        redoStackRef.current = []
        strokesRef.current = [...strokesRef.current, ...clones]
        selectedImageIdRef.current = null
        selectedIdsRef.current = newIds
        redraw()
        syncSelectionUi()
        emitHistory()
        emitStrokes()
      },
      getStrokes: () => [...strokesRef.current],
      clearSelection,
      resetView,
      undo: () => {
        if (undoStackRef.current.length === 0) return
        const previous = undoStackRef.current.pop()!
        redoStackRef.current.push([...strokesRef.current])
        strokesRef.current = previous
        selectedIdsRef.current.clear()
        setSelectionUi(null)
        redraw()
        emitHistory()
        emitStrokes()
      },
      redo: () => {
        if (redoStackRef.current.length === 0) return
        const next = redoStackRef.current.pop()!
        undoStackRef.current.push([...strokesRef.current])
        strokesRef.current = next
        selectedIdsRef.current.clear()
        setSelectionUi(null)
        redraw()
        emitHistory()
        emitStrokes()
      },
      clear: () => {
        if (strokesRef.current.length === 0) {
          return
        }
        undoStackRef.current.push([...strokesRef.current])
        redoStackRef.current = []
        strokesRef.current = []
        emitStrokes()
        activeStrokeRef.current = null
        selectedIdsRef.current.clear()
        setSelectionUi(null)
        redraw()
        emitHistory()
      },
    }),
    [
      clearSelection,
      emitHistory,
      emitImages,
      emitStrokes,
      preloadImages,
      redraw,
      resetView,
      syncSelectionUi,
    ],
  )

  const handleToggleLockImage = () => {
    const imgId = selectedImageIdRef.current
    if (!imgId) return
    imagesRef.current = imagesRef.current.map((img) =>
      img.id === imgId ? { ...img, locked: !img.locked } : img,
    )
    syncSelectionUi()
    redraw()
    emitImages()
  }

  const handleDuplicateImage = () => {
    const imgId = selectedImageIdRef.current
    if (!imgId) return
    const target = imagesRef.current.find((img) => img.id === imgId)
    if (!target) return
    const clone: CanvasImage = {
      ...target,
      id: makeStrokeId(),
      x: target.x + 28,
      y: target.y + 28,
      locked: false,
    }
    imagesRef.current = [...imagesRef.current, clone]
    preloadImages([clone])
    selectedImageIdRef.current = clone.id
    syncSelectionUi()
    redraw()
    emitImages()
  }

  const handleDeleteImage = () => {
    const imgId = selectedImageIdRef.current
    if (!imgId) return
    const target = imagesRef.current.find((img) => img.id === imgId)
    if (target?.locked) return
    imagesRef.current = imagesRef.current.filter((img) => img.id !== imgId)
    imageCacheRef.current.delete(imgId)
    selectedImageIdRef.current = null
    setSelectedImageUi(null)
    redraw()
    emitHistory()
    emitImages()
  }

  const handleAnalyzeSelectedImage = () => {
    const imgId = selectedImageIdRef.current
    if (!imgId || !onAnalyzeImageRegion) return
    const img = imagesRef.current.find((it) => it.id === imgId)
    if (!img) return
    const bounds: WorldBounds = {
      minX: img.x,
      minY: img.y,
      maxX: img.x + img.width,
      maxY: img.y + img.height,
    }
    const theme = PAPER_THEMES[paperColorRef.current] ?? PAPER_THEMES.dark
    const base64 = renderSceneToPngBase64(
      strokesRef.current,
      [img],
      imageCacheRef.current,
      theme.bg,
      bounds,
      undefined,
      24,
    )
    if (base64) {
      onAnalyzeImageRegion(base64)
    }
  }

  const handleMarkProtractorAngle = () => {
    const newStrokes = buildProtractorMarkStrokes(
      protractorRef.current,
      color,
      size,
      makeStrokeId,
    )
    undoStackRef.current.push([...strokesRef.current])
    redoStackRef.current = []
    strokesRef.current = [...strokesRef.current, ...newStrokes]
    redraw()
    emitHistory()
    emitStrokes()
  }

  const handleToggleProtractorMode = () => {
    const nextMode = protractorRef.current.mode === '180' ? '360' : '180'
    const nextAngle =
      nextMode === '180'
        ? clamp(protractorRef.current.measureAngleDeg, 0, 180)
        : protractorRef.current.measureAngleDeg
    protractorRef.current = {
      ...protractorRef.current,
      mode: nextMode,
      measureAngleDeg: nextAngle,
    }
    setProtractorUi({ mode: nextMode, measureAngleDeg: nextAngle })
    redraw()
  }

  const handleCopySelection = () => {
    if (selectedIdsRef.current.size === 0) return
    const selected = strokesRef.current
      .filter((s) => s.id && selectedIdsRef.current.has(s.id))
      .map((s) => ({
        ...s,
        points: s.points.map((p) => ({ ...p })),
      }))
    if (selected.length > 0) {
      onCopySelection?.(selected)
    }
  }

  const handleDuplicateSelection = () => {
    if (selectedIdsRef.current.size === 0) return
    const offset = 28
    const clones: VectorStroke[] = []
    const newIds = new Set<string>()

    for (const s of strokesRef.current) {
      if (s.id && selectedIdsRef.current.has(s.id)) {
        const newId = makeStrokeId()
        newIds.add(newId)
        clones.push({
          ...s,
          id: newId,
          points: s.points.map((pt) => ({
            ...pt,
            x: pt.x + offset,
            y: pt.y + offset,
          })),
        })
      }
    }

    if (clones.length === 0) return
    undoStackRef.current.push([...strokesRef.current])
    redoStackRef.current = []
    strokesRef.current = [...strokesRef.current, ...clones]
    selectedIdsRef.current = newIds
    redraw()
    syncSelectionUi()
    emitHistory()
    emitStrokes()
  }

  const handleDeleteSelection = () => {
    if (selectedIdsRef.current.size === 0) return
    undoStackRef.current.push([...strokesRef.current])
    redoStackRef.current = []
    strokesRef.current = strokesRef.current.filter(
      (s) => !s.id || !selectedIdsRef.current.has(s.id),
    )
    selectedIdsRef.current.clear()
    setSelectionUi(null)
    redraw()
    emitHistory()
    emitStrokes()
  }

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
    snappedRulerEdgeRef.current = null
    lassoPathRef.current = []
    drawPointerIdRef.current = null
    rulerInteractionRef.current = null
    protractorInteractionRef.current = null
    imageInteractionRef.current = null
    if (resizeSessionRef.current) {
      if (resizeSessionRef.current.moved) {
        strokesRef.current = resizeSessionRef.current.snapshotStrokes
      }
      resizeSessionRef.current = null
    }
    if (isDraggingSelectionRef.current) {
      if (dragSelectionSnapshotRef.current && dragMovedRef.current) {
        strokesRef.current = dragSelectionSnapshotRef.current
      }
      isDraggingSelectionRef.current = false
      dragSelectionSnapshotRef.current = null
      dragLastWorldRef.current = null
      dragMovedRef.current = false
    }
    if (isErasingRef.current) {
      if (eraseSnapshotRef.current && erasedAnythingRef.current) {
        strokesRef.current = eraseSnapshotRef.current
      }
      isErasingRef.current = false
      eraseSnapshotRef.current = null
      erasedAnythingRef.current = false
    }
    stylusOverrideToolRef.current = null
    setStylusActiveTool(null)
    lastEraseWorldRef.current = null
    eraserCursorWorldRef.current = null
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

    if (eraserModeRef.current === 'partial') {
      let anyChanged = false
      const nextStrokes: VectorStroke[] = []
      for (const stroke of strokesRef.current) {
        const cut = eraseStrokePartial(stroke, wx, wy, eraserRadius)
        if (cut === null) {
          nextStrokes.push(stroke)
        } else {
          anyChanged = true
          nextStrokes.push(...cut)
        }
      }
      if (anyChanged) {
        strokesRef.current = nextStrokes
        erasedAnythingRef.current = true
      }
      return
    }

    const beforeCount = strokesRef.current.length
    const remaining = strokesRef.current.filter(
      (stroke) => !strokeHitTest(stroke, wx, wy, eraserRadius),
    )
    if (remaining.length !== beforeCount) {
      strokesRef.current = remaining
      erasedAnythingRef.current = true
    }
  }

  const eraseAlongWorld = (
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
  ) => {
    const eraserRadius = Math.max(14, size * 2.2) / cameraRef.current.scale
    const dist = Math.hypot(toX - fromX, toY - fromY)
    const step = Math.max(2, eraserRadius * 0.45)
    const steps = Math.max(1, Math.ceil(dist / step))

    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps
      eraseAtWorld(fromX + (toX - fromX) * t, fromY + (toY - fromY) * t)
    }
    redraw()
  }

  const applyStrokeResize = (wx: number, wy: number) => {
    const session = resizeSessionRef.current
    if (!session) return

    const { handle, startBounds, snapshotStrokes } = session
    const minSize = 16

    let nextMinX = startBounds.minX
    let nextMaxX = startBounds.maxX
    let nextMinY = startBounds.minY
    let nextMaxY = startBounds.maxY

    if (handle.includes('w')) nextMinX = Math.min(wx, startBounds.maxX - minSize)
    if (handle.includes('e')) nextMaxX = Math.max(wx, startBounds.minX + minSize)
    if (handle.includes('n')) nextMinY = Math.min(wy, startBounds.maxY - minSize)
    if (handle.includes('s')) nextMaxY = Math.max(wy, startBounds.minY + minSize)

    const oldW = Math.max(1, startBounds.maxX - startBounds.minX)
    const oldH = Math.max(1, startBounds.maxY - startBounds.minY)
    const newW = Math.max(minSize, nextMaxX - nextMinX)
    const newH = Math.max(minSize, nextMaxY - nextMinY)

    const scaleX = newW / oldW
    const scaleY = newH / oldH

    session.moved = true

    strokesRef.current = snapshotStrokes.map((s) => {
      if (!s.id || !selectedIdsRef.current.has(s.id)) return s
      if (s.kind === 'shape' && s.shapeType === 'circle' && s.points.length >= 2) {
        const newCx = (nextMinX + nextMaxX) / 2
        const newCy = (nextMinY + nextMaxY) / 2
        const newR = Math.max(8, Math.min(newW, newH) / 2)
        return {
          ...s,
          points: [
            { ...s.points[0], x: newCx, y: newCy },
            { ...s.points[1], x: newCx + newR, y: newCy },
          ],
        }
      }
      return {
        ...s,
        points: s.points.map((pt) => ({
          ...pt,
          x: nextMinX + (pt.x - startBounds.minX) * scaleX,
          y: nextMinY + (pt.y - startBounds.minY) * scaleY,
        })),
      }
    })

    redraw()
    syncSelectionUi()
  }

  const applyImageInteraction = (wx: number, wy: number) => {
    const inter = imageInteractionRef.current
    if (!inter) return

    const { mode, imageId, handle, startWorld, startRect } = inter
    inter.moved = true

    if (mode === 'move') {
      const dx = wx - startWorld.x
      const dy = wy - startWorld.y
      imagesRef.current = imagesRef.current.map((img) =>
        img.id === imageId
          ? { ...img, x: startRect.x + dx, y: startRect.y + dy }
          : img,
      )
      redraw()
      syncSelectionUi()
      return
    }

    if (mode === 'resize' && handle) {
      const minDim = 40
      const aspect = startRect.width / Math.max(1, startRect.height)
      let x = startRect.x
      let y = startRect.y
      let w = startRect.width
      let h = startRect.height

      const right = startRect.x + startRect.width
      const bottom = startRect.y + startRect.height

      if (handle.includes('e')) w = Math.max(minDim, wx - startRect.x)
      if (handle.includes('s')) h = Math.max(minDim, wy - startRect.y)
      if (handle.includes('w')) {
        x = Math.min(wx, right - minDim)
        w = right - x
      }
      if (handle.includes('n')) {
        y = Math.min(wy, bottom - minDim)
        h = bottom - y
      }

      // Preserve aspect ratio on the 4 corner handles
      const isCorner = handle.length === 2
      if (isCorner) {
        const nextH = Math.max(minDim, w / aspect)
        if (handle.includes('n')) {
          y = bottom - nextH
        }
        h = nextH
      }

      imagesRef.current = imagesRef.current.map((img) =>
        img.id === imageId ? { ...img, x, y, width: w, height: h } : img,
      )
      redraw()
      syncSelectionUi()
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

    if (activePointersRef.current.size === 2) {
      startPinchIfTwoPointers()
      return
    }

    if (activePointersRef.current.size > 2) {
      cancelInProgressDraw()
      return
    }

    const isMiddleMouse = event.pointerType === 'mouse' && event.button === 1
    const isSpacePan = event.pointerType === 'mouse' && spacePressedRef.current
    const isTouchPanInPenOnly = penOnly && event.pointerType === 'touch'

    if (isMiddleMouse || isSpacePan || isTouchPanInPenOnly) {
      panPointerIdRef.current = event.pointerId
      lastPanPosRef.current = screenPos
      return
    }

    if (penOnly && event.pointerType !== 'pen') {
      return
    }

    const overrideTool = isStylusSecondaryOrEraserButton(event)
      ? stylusButtonActionRef.current
      : null
    stylusOverrideToolRef.current = overrideTool
    setStylusActiveTool(overrideTool)
    const activeTool: WhiteboardTool = overrideTool ?? tool

    drawPointerIdRef.current = event.pointerId
    const pressure =
      event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5
    const worldPt = screenToWorld(screenPos.x, screenPos.y, pressure)

    // 1. Check Protractor overlay interaction first
    if (showProtractorRef.current) {
      const part = hitTestProtractor(
        worldPt.x,
        worldPt.y,
        protractorRef.current,
        cameraRef.current.scale,
      )
      if (part) {
        protractorInteractionRef.current = {
          part,
          startWorld: { x: worldPt.x, y: worldPt.y },
          startProtractor: { ...protractorRef.current },
        }
        return
      }
    }

    // 2. Check Ruler overlay interaction (unless snapping pen/highlighter onto ruler edge!)
    if (showRulerRef.current) {
      if (activeTool === 'pen' || activeTool === 'highlighter') {
        const edgeSnap = detectRulerEdgeSnap(
          worldPt.x,
          worldPt.y,
          rulerRef.current,
          cameraRef.current.scale,
        )
        if (edgeSnap) {
          snappedRulerEdgeRef.current = edgeSnap.edge
          const snappedPt: StrokePoint = {
            x: edgeSnap.x,
            y: edgeSnap.y,
            pressure,
          }
          activeStrokeRef.current =
            tool === 'highlighter'
              ? {
                  id: makeStrokeId(),
                  kind: 'highlighter',
                  opacity: 0.35,
                  points: [snappedPt],
                  color,
                  size,
                }
              : {
                  id: makeStrokeId(),
                  kind: 'pen',
                  points: [snappedPt],
                  color,
                  size,
                }
          redraw()
          return
        }
      }

      const rPart = hitTestRuler(
        worldPt.x,
        worldPt.y,
        rulerRef.current,
        cameraRef.current.scale,
      )
      if (rPart) {
        const startAngleOffset =
          (Math.atan2(
            worldPt.y - rulerRef.current.y,
            worldPt.x - rulerRef.current.x,
          ) *
            180) /
            Math.PI -
          rulerRef.current.angleDeg
        rulerInteractionRef.current = {
          part: rPart,
          startWorld: { x: worldPt.x, y: worldPt.y },
          startRuler: { ...rulerRef.current },
          startAngleOffset,
        }
        return
      }
    }

    // 3. Selected Image handles / drag-to-move
    if (selectedImageIdRef.current) {
      const img = imagesRef.current.find((it) => it.id === selectedImageIdRef.current)
      if (img && !img.locked) {
        const bounds: WorldBounds = {
          minX: img.x,
          minY: img.y,
          maxX: img.x + img.width,
          maxY: img.y + img.height,
        }
        const hitHandle = hitTestResizeHandle(
          worldPt.x,
          worldPt.y,
          bounds,
          cameraRef.current.scale,
        )
        if (hitHandle) {
          imageInteractionRef.current = {
            mode: 'resize',
            imageId: img.id,
            handle: hitHandle,
            startWorld: { x: worldPt.x, y: worldPt.y },
            startRect: { x: img.x, y: img.y, width: img.width, height: img.height },
            moved: false,
          }
          return
        }
        if (
          activeTool === 'lasso' &&
          worldPt.x >= bounds.minX &&
          worldPt.x <= bounds.maxX &&
          worldPt.y >= bounds.minY &&
          worldPt.y <= bounds.maxY
        ) {
          imageInteractionRef.current = {
            mode: 'move',
            imageId: img.id,
            startWorld: { x: worldPt.x, y: worldPt.y },
            startRect: { x: img.x, y: img.y, width: img.width, height: img.height },
            moved: false,
          }
          return
        }
      }
      // Clicked outside selected image -> deselect it (unless annotating over it with pen/highlighter)
      if (activeTool === 'lasso' || activeTool === 'shape') {
        selectedImageIdRef.current = null
        setSelectedImageUi(null)
      }
    }

    // 4. Selected Strokes handles / drag-to-move
    if (
      selectedIdsRef.current.size > 0 &&
      (activeTool === 'lasso' || activeTool === 'shape')
    ) {
      const selectedStrokes = strokesRef.current.filter(
        (s) => s.id && selectedIdsRef.current.has(s.id),
      )
      const bounds = computeContentBounds(selectedStrokes)
      if (bounds) {
        const hitHandle = hitTestResizeHandle(
          worldPt.x,
          worldPt.y,
          bounds,
          cameraRef.current.scale,
        )
        if (hitHandle) {
          resizeSessionRef.current = {
            handle: hitHandle,
            startBounds: bounds,
            snapshotStrokes: strokesRef.current.map((s) => ({
              ...s,
              points: s.points.map((p) => ({ ...p })),
            })),
            moved: false,
          }
          return
        }

        if (
          worldPt.x >= bounds.minX &&
          worldPt.x <= bounds.maxX &&
          worldPt.y >= bounds.minY &&
          worldPt.y <= bounds.maxY
        ) {
          isDraggingSelectionRef.current = true
          dragSelectionSnapshotRef.current = strokesRef.current.map((s) => ({
            ...s,
            points: s.points.map((p) => ({ ...p })),
          }))
          dragLastWorldRef.current = { x: worldPt.x, y: worldPt.y }
          dragMovedRef.current = false
          return
        }
      }
    }

    if (activeTool === 'eraser') {
      isErasingRef.current = true
      eraseSnapshotRef.current = [...strokesRef.current]
      erasedAnythingRef.current = false
      lastEraseWorldRef.current = { x: worldPt.x, y: worldPt.y }
      eraserCursorWorldRef.current = { x: worldPt.x, y: worldPt.y }
      eraseAtWorld(worldPt.x, worldPt.y)
      redraw()
      return
    }

    if (activeTool === 'lasso') {
      selectedIdsRef.current.clear()
      selectedImageIdRef.current = null
      setSelectionUi(null)
      setSelectedImageUi(null)
      lassoPathRef.current = [{ x: worldPt.x, y: worldPt.y }]
      redraw()
      return
    }

    if (activeTool === 'shape') {
      selectedIdsRef.current.clear()
      selectedImageIdRef.current = null
      setSelectionUi(null)
      setSelectedImageUi(null)
      activeStrokeRef.current = {
        id: makeStrokeId(),
        kind: 'shape',
        shapeType,
        points: [worldPt, worldPt],
        color,
        size,
      }
      redraw()
      return
    }

    if (activeTool === 'highlighter') {
      activeStrokeRef.current = {
        id: makeStrokeId(),
        kind: 'highlighter',
        opacity: 0.35,
        points: [worldPt],
        color,
        size,
      }
      redraw()
      return
    }

    // Default: pen
    activeStrokeRef.current = {
      id: makeStrokeId(),
      kind: 'pen',
      points: [worldPt],
      color,
      size,
    }
    redraw()
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activePointersRef.current.has(event.pointerId)) {
      // Hover feedback for eraser cursor (including stylus side button / tail eraser)
      const hoverOverride = isStylusSecondaryOrEraserButton(event)
        ? stylusButtonActionRef.current
        : null
      const hoverTool = hoverOverride ?? tool
      if (
        hoverTool === 'eraser' &&
        (!penOnly || event.pointerType === 'pen')
      ) {
        const sp = getScreenPoint(event)
        const wp = screenToWorld(sp.x, sp.y, 0.5)
        eraserCursorWorldRef.current = { x: wp.x, y: wp.y }
        if (hoverOverride !== stylusActiveTool) {
          setStylusActiveTool(hoverOverride)
        }
        redraw()
      } else if (eraserCursorWorldRef.current || stylusActiveTool !== null) {
        eraserCursorWorldRef.current = null
        if (stylusActiveTool !== null) {
          setStylusActiveTool(null)
        }
        redraw()
      }
      return
    }

    event.preventDefault()
    const screenPos = getScreenPoint(event)
    activePointersRef.current.set(event.pointerId, {
      x: screenPos.x,
      y: screenPos.y,
      pointerType: event.pointerType,
    })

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

    if (drawPointerIdRef.current !== event.pointerId) return
    if (penOnly && event.pointerType !== 'pen') return

    const pressure =
      event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5
    const worldPt = screenToWorld(screenPos.x, screenPos.y, pressure)

    // Protractor drag / rotate / resize / measure arm
    if (protractorInteractionRef.current) {
      const inter = protractorInteractionRef.current
      const start = inter.startProtractor
      if (inter.part === 'body') {
        protractorRef.current = {
          ...start,
          x: start.x + (worldPt.x - inter.startWorld.x),
          y: start.y + (worldPt.y - inter.startWorld.y),
        }
      } else if (inter.part === 'rotate') {
        const rawDeg =
          (Math.atan2(worldPt.y - start.y, worldPt.x - start.x) * 180) / Math.PI
        protractorRef.current = {
          ...protractorRef.current,
          rotationDeg: snapRulerAngleDeg(rawDeg, 2),
        }
      } else if (inter.part === 'resize') {
        const dist = Math.hypot(worldPt.x - start.x, worldPt.y - start.y)
        protractorRef.current = {
          ...protractorRef.current,
          radius: clamp(dist, 75, 280),
        }
      } else if (inter.part === 'arm') {
        const pointerDeg =
          (Math.atan2(worldPt.y - start.y, worldPt.x - start.x) * 180) / Math.PI
        let rel = normalizeAngleDeg(protractorRef.current.rotationDeg - pointerDeg)
        if (protractorRef.current.mode === '180' && rel > 180) {
          rel = rel > 270 ? 0 : 180
        }
        const snapped = Math.round(rel * 2) / 2
        protractorRef.current = {
          ...protractorRef.current,
          measureAngleDeg: snapped,
        }
        setProtractorUi({
          mode: protractorRef.current.mode,
          measureAngleDeg: snapped,
        })
      }
      redraw()
      return
    }

    // Ruler drag / rotate
    if (rulerInteractionRef.current) {
      const inter = rulerInteractionRef.current
      if (inter.part === 'body') {
        rulerRef.current = {
          ...inter.startRuler,
          x: inter.startRuler.x + (worldPt.x - inter.startWorld.x),
          y: inter.startRuler.y + (worldPt.y - inter.startWorld.y),
        }
      } else {
        const rawAngle =
          (Math.atan2(
            worldPt.y - inter.startRuler.y,
            worldPt.x - inter.startRuler.x,
          ) *
            180) /
            Math.PI -
          inter.startAngleOffset
        rulerRef.current = {
          ...inter.startRuler,
          angleDeg: snapRulerAngleDeg(rawAngle),
        }
      }
      redraw()
      return
    }

    if (imageInteractionRef.current) {
      applyImageInteraction(worldPt.x, worldPt.y)
      return
    }

    if (resizeSessionRef.current) {
      applyStrokeResize(worldPt.x, worldPt.y)
      return
    }

    if (isErasingRef.current) {
      const prev = lastEraseWorldRef.current ?? worldPt
      eraserCursorWorldRef.current = { x: worldPt.x, y: worldPt.y }
      lastEraseWorldRef.current = { x: worldPt.x, y: worldPt.y }
      eraseAlongWorld(prev.x, prev.y, worldPt.x, worldPt.y)
      return
    }

    if (isDraggingSelectionRef.current && dragLastWorldRef.current) {
      const dx = worldPt.x - dragLastWorldRef.current.x
      const dy = worldPt.y - dragLastWorldRef.current.y
      dragLastWorldRef.current = { x: worldPt.x, y: worldPt.y }
      if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
        dragMovedRef.current = true
      }

      strokesRef.current = strokesRef.current.map((s) => {
        if (!s.id || !selectedIdsRef.current.has(s.id)) return s
        return {
          ...s,
          points: s.points.map((pt) => ({
            ...pt,
            x: pt.x + dx,
            y: pt.y + dy,
          })),
        }
      })
      redraw()
      syncSelectionUi()
      return
    }

    const activeTool: WhiteboardTool = stylusOverrideToolRef.current ?? tool

    if (activeTool === 'lasso' && lassoPathRef.current.length > 0) {
      lassoPathRef.current.push({ x: worldPt.x, y: worldPt.y })
      redraw()
      return
    }

    if (!activeStrokeRef.current) return

    if (activeStrokeRef.current.kind === 'shape') {
      activeStrokeRef.current.points[1] = worldPt
      redraw()
      return
    }

    // If snapped to ruler edge, project smoothly onto that straight edge!
    if (snappedRulerEdgeRef.current && showRulerRef.current) {
      const projected = projectOntoRulerEdge(
        worldPt.x,
        worldPt.y,
        rulerRef.current,
        snappedRulerEdgeRef.current,
      )
      activeStrokeRef.current.points.push({
        x: projected.x,
        y: projected.y,
        pressure,
      })
      redraw()
      return
    }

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

    const activeTool: WhiteboardTool = stylusOverrideToolRef.current ?? tool
    stylusOverrideToolRef.current = null
    setStylusActiveTool(null)
    lastEraseWorldRef.current = null
    eraserCursorWorldRef.current = null

    if (protractorInteractionRef.current) {
      protractorInteractionRef.current = null
      return
    }

    if (rulerInteractionRef.current) {
      rulerInteractionRef.current = null
      return
    }

    if (imageInteractionRef.current) {
      const moved = imageInteractionRef.current.moved
      imageInteractionRef.current = null
      if (moved) {
        emitImages()
      }
      return
    }

    if (resizeSessionRef.current) {
      const session = resizeSessionRef.current
      resizeSessionRef.current = null
      if (session.moved) {
        undoStackRef.current.push(session.snapshotStrokes)
        redoStackRef.current = []
        emitHistory()
        emitStrokes()
      }
      return
    }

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
      redraw()
      return
    }

    if (isDraggingSelectionRef.current) {
      isDraggingSelectionRef.current = false
      if (dragMovedRef.current && dragSelectionSnapshotRef.current) {
        undoStackRef.current.push(dragSelectionSnapshotRef.current)
        redoStackRef.current = []
        emitHistory()
        emitStrokes()
      }
      dragSelectionSnapshotRef.current = null
      dragLastWorldRef.current = null
      dragMovedRef.current = false
      return
    }

    if (activeTool === 'lasso' && lassoPathRef.current.length > 0) {
      const polygon = lassoPathRef.current
      lassoPathRef.current = []

      let pathLen = 0
      for (let i = 1; i < polygon.length; i += 1) {
        pathLen += Math.hypot(
          polygon[i].x - polygon[i - 1].x,
          polygon[i].y - polygon[i - 1].y,
        )
      }

      const nextSelected = new Set<string>()
      let pickedImageId: string | null = null

      if (pathLen < 14 / cameraRef.current.scale) {
        const tap = polygon[0]
        const hitRadius = 16 / cameraRef.current.scale
        // 1. Check shapes first
        for (let i = strokesRef.current.length - 1; i >= 0; i -= 1) {
          const s = strokesRef.current[i]
          if (s.kind === 'shape' && s.id && strokeHitTest(s, tap.x, tap.y, hitRadius)) {
            nextSelected.add(s.id)
            break
          }
        }
        // 2. Check images if no shape was hit
        if (nextSelected.size === 0) {
          for (let i = imagesRef.current.length - 1; i >= 0; i -= 1) {
            const img = imagesRef.current[i]
            if (
              tap.x >= img.x &&
              tap.x <= img.x + img.width &&
              tap.y >= img.y &&
              tap.y <= img.y + img.height
            ) {
              pickedImageId = img.id
              break
            }
          }
        }
        // 3. Fallback: check any stroke
        if (nextSelected.size === 0 && !pickedImageId) {
          for (let i = strokesRef.current.length - 1; i >= 0; i -= 1) {
            const s = strokesRef.current[i]
            if (s.id && strokeHitTest(s, tap.x, tap.y, hitRadius)) {
              nextSelected.add(s.id)
              break
            }
          }
        }
      } else if (polygon.length >= 3) {
        for (const stroke of strokesRef.current) {
          if (stroke.id && isStrokeInLasso(stroke, polygon)) {
            nextSelected.add(stroke.id)
          }
        }
      }

      selectedIdsRef.current = nextSelected
      selectedImageIdRef.current = pickedImageId
      redraw()
      syncSelectionUi()
      return
    }

    snappedRulerEdgeRef.current = null

    if (activeStrokeRef.current) {
      const finished = activeStrokeRef.current
      activeStrokeRef.current = null

      if (finished.kind === 'shape' && finished.points.length >= 2) {
        const p1 = finished.points[0]
        const p2 = finished.points[1]
        if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < 4) {
          redraw()
          return
        }
      }

      undoStackRef.current.push([...strokesRef.current])
      redoStackRef.current = []
      strokesRef.current = [...strokesRef.current, finished]

      if (finished.kind === 'shape' && finished.id) {
        selectedImageIdRef.current = null
        selectedIdsRef.current = new Set([finished.id])
        syncSelectionUi()
      }

      redraw()
      emitHistory()
      emitStrokes()
    }
  }

  const effectiveDisplayTool: WhiteboardTool = stylusActiveTool ?? tool

  const cursorClass = spacePressed
    ? 'cursor-grab active:cursor-grabbing'
    : effectiveDisplayTool === 'eraser'
      ? 'cursor-cell'
      : effectiveDisplayTool === 'lasso'
        ? 'cursor-default'
        : 'cursor-crosshair'

  const toolbarTop = selectionUi ? Math.max(8, selectionUi.screenTop - 48) : 0
  const toolbarLeft = selectionUi
    ? clamp(
        selectionUi.screenLeft + selectionUi.screenWidth / 2,
        180,
        Math.max(180, dimensionsRef.current.width - 180),
      )
    : 0

  const imgBarTop = selectedImageUi
    ? Math.max(8, selectedImageUi.screenTop - 48)
    : 0
  const imgBarLeft = selectedImageUi
    ? clamp(
        selectedImageUi.screenLeft + selectedImageUi.screenWidth / 2,
        160,
        Math.max(160, dimensionsRef.current.width - 160),
      )
    : 0

  const theme = PAPER_THEMES[paperColor] ?? PAPER_THEMES.dark

  return (
    <div
      ref={containerRef}
      style={{ backgroundColor: theme.bg }}
      className={`relative h-full w-full overflow-hidden rounded-xl ${className}`.trim()}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointerInteraction}
        onPointerCancel={finishPointerInteraction}
        onPointerLeave={() => {
          if (eraserCursorWorldRef.current || stylusActiveTool !== null) {
            eraserCursorWorldRef.current = null
            setStylusActiveTool(null)
            redraw()
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
        className={`block h-full w-full touch-none select-none ${cursorClass}`}
      />

      {/* Mini-barre flottante au-dessus d'une sélection de traits / forme */}
      {selectionUi && (
        <div
          style={{
            top: `${toolbarTop}px`,
            left: `${toolbarLeft}px`,
          }}
          className="pointer-events-auto absolute z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-amber-400/35 bg-[#0E1420]/95 px-2 py-1.5 shadow-xl backdrop-blur-md"
        >
          {onCopySelection && (
            <button
              type="button"
              title="Copier (collable sur une autre page)"
              onClick={handleCopySelection}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/10"
            >
              <ClipboardCopy className="h-3.5 w-3.5 text-emerald-300" />
              <span className="hidden sm:inline">Copier</span>
            </button>
          )}

          <button
            type="button"
            title="Dupliquer la sélection"
            onClick={handleDuplicateSelection}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/10"
          >
            <Copy className="h-3.5 w-3.5 text-slate-300" />
          </button>

          <button
            type="button"
            title="Supprimer la sélection"
            onClick={handleDeleteSelection}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-300 transition-colors hover:bg-rose-500/15"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          {onLassoAiAction && (
            <>
              <span className="mx-0.5 h-4 w-px bg-white/15" />

              <button
                type="button"
                title="Vérifier ce calcul avec Gemini Vision"
                onClick={() => onLassoAiAction('verify', selectionUi.ids)}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Vérifier</span>
              </button>

              <button
                type="button"
                title="Expliquer cette étape"
                onClick={() => onLassoAiAction('explain', selectionUi.ids)}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/25"
              >
                <HelpCircle className="h-3.5 w-3.5" />
                <span>Expliquer</span>
              </button>

              <button
                type="button"
                title="Convertir en LaTeX"
                onClick={() => onLassoAiAction('latex', selectionUi.ids)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400/15 px-2 py-1 text-[11px] font-medium text-amber-300 transition-colors hover:bg-amber-400/25"
              >
                <Sigma className="h-3.5 w-3.5" />
                <span>LaTeX</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Mini-barre flottante au-dessus d'une photo sélectionnée */}
      {selectedImageUi && (
        <div
          style={{
            top: `${imgBarTop}px`,
            left: `${imgBarLeft}px`,
          }}
          className="pointer-events-auto absolute z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-emerald-400/35 bg-[#0E1420]/95 px-2 py-1.5 shadow-xl backdrop-blur-md"
        >
          <button
            type="button"
            title={
              selectedImageUi.locked
                ? 'Déverrouiller l’image'
                : 'Verrouiller l’image pour annoter dessus sans la bouger'
            }
            onClick={handleToggleLockImage}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              selectedImageUi.locked
                ? 'bg-amber-400/20 text-amber-200'
                : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            {selectedImageUi.locked ? (
              <>
                <Lock className="h-3.5 w-3.5" />
                <span>Verrouillée</span>
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5" />
                <span>Verrouiller</span>
              </>
            )}
          </button>

          <button
            type="button"
            title="Dupliquer l'image"
            onClick={handleDuplicateImage}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/10"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>

          {!selectedImageUi.locked && (
            <button
              type="button"
              title="Supprimer l'image"
              onClick={handleDeleteImage}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-300 transition-colors hover:bg-rose-500/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          {onAnalyzeImageRegion && (
            <>
              <span className="mx-0.5 h-4 w-px bg-white/15" />
              <button
                type="button"
                title="Analyser cette image et vos annotations avec le Mentor"
                onClick={handleAnalyzeSelectedImage}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Analyser</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Contrôles discrets du Rapporteur (bas gauche quand actif) */}
      {showProtractor && (
        <div className="pointer-events-auto absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-xl border border-sky-400/35 bg-[#0E1420]/92 px-2.5 py-1.5 text-xs text-slate-200 shadow-lg backdrop-blur-md">
          <span className="font-mono font-semibold text-amber-300">
            θ = {protractorUi.measureAngleDeg.toFixed(1)}°
          </span>
          <span className="h-3.5 w-px bg-white/15" />
          <button
            type="button"
            onClick={handleToggleProtractorMode}
            className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[11px] text-sky-300 hover:bg-sky-500/15"
          >
            {protractorUi.mode === '180' ? '180° → 360°' : '360° → 180°'}
          </button>
          <button
            type="button"
            onClick={handleMarkProtractorAngle}
            title="Graver cet angle en traits vectoriels sur la feuille"
            className="inline-flex items-center gap-1 rounded-lg bg-amber-400/20 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/30"
          >
            <Stamp className="h-3 w-3" />
            <span>Marquer</span>
          </button>
        </div>
      )}

      {/* Indicateur discret de zoom + recentrer vue */}
      <div className="pointer-events-auto absolute right-3 bottom-3 z-10 flex items-center gap-1 rounded-xl border border-white/10 bg-[#0E1420]/90 px-2 py-1 text-[11px] text-slate-300 shadow-sm backdrop-blur-sm">
        <span className="min-w-[3.2ch] text-center font-mono">{zoomPercent}%</span>
        {isViewMoved && (
          <button
            type="button"
            onClick={resetView}
            title="Recentrer la feuille (100%)"
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25"
          >
            <RotateCcw className="h-3 w-3" />
            Recentrer
          </button>
        )}
      </div>
    </div>
  )
})

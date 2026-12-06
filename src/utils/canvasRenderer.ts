import { getStroke } from 'perfect-freehand'
import type {
  AtelierPage,
  CanvasImage,
  PageBackground,
  PaperColor,
  ShapeKind,
  VectorStroke,
} from '../services/atelierDb'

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

function average(a: number, b: number): number {
  return (a + b) / 2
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
    ctx.strokeRect(
      Math.min(p1.x, p2.x),
      Math.min(p1.y, p2.y),
      Math.abs(p2.x - p1.x),
      Math.abs(p2.y - p1.y),
    )
    ctx.restore()
    return
  }

  if (shapeType === 'circle') {
    const cx = p1.x
    const cy = p1.y
    const r = Math.max(1, Math.hypot(p2.x - cx, p2.y - cy))
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()

    const cross = 5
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

function drawStaticPattern(
  ctx: CanvasRenderingContext2D,
  minX: number,
  minY: number,
  width: number,
  height: number,
  background: PageBackground,
  paperColor: PaperColor,
): void {
  const theme = PAPER_THEMES[paperColor] ?? PAPER_THEMES.dark
  ctx.fillStyle = theme.bg
  ctx.fillRect(minX, minY, width, height)

  if (background === 'blank') return

  const maxX = minX + width
  const maxY = minY + height

  if (background === 'dots') {
    const spacing = 28
    const startX = Math.floor(minX / spacing) * spacing
    const startY = Math.floor(minY / spacing) * spacing
    ctx.fillStyle = theme.dot
    for (let x = startX; x <= maxX; x += spacing) {
      for (let y = startY; y <= maxY; y += spacing) {
        ctx.beginPath()
        ctx.arc(x, y, 1.15, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    return
  }

  if (background === 'grid') {
    const spacing = 28
    const startX = Math.floor(minX / spacing) * spacing
    const startY = Math.floor(minY / spacing) * spacing
    ctx.strokeStyle = theme.grid
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = startX; x <= maxX; x += spacing) {
      ctx.moveTo(x, minY)
      ctx.lineTo(x, maxY)
    }
    for (let y = startY; y <= maxY; y += spacing) {
      ctx.moveTo(minX, y)
      ctx.lineTo(maxX, y)
    }
    ctx.stroke()
    return
  }

  if (background === 'lined') {
    const lineSpacing = 32
    const startY = Math.floor(minY / lineSpacing) * lineSpacing
    ctx.strokeStyle = theme.line
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let y = startY; y <= maxY; y += lineSpacing) {
      ctx.moveTo(minX, y)
      ctx.lineTo(maxX, y)
    }
    ctx.stroke()

    ctx.strokeStyle = theme.margin
    ctx.beginPath()
    ctx.moveTo(64, minY)
    ctx.lineTo(64, maxY)
    ctx.stroke()
  }
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function computePageBounds(
  strokes: VectorStroke[],
  images: CanvasImage[],
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const img of images) {
    minX = Math.min(minX, img.x)
    minY = Math.min(minY, img.y)
    maxX = Math.max(maxX, img.x + img.width)
    maxY = Math.max(maxY, img.y + img.height)
  }

  for (const stroke of strokes) {
    const pad = Math.max(8, stroke.size * 0.7)
    if (
      stroke.kind === 'shape' &&
      stroke.shapeType === 'circle' &&
      stroke.points.length >= 2
    ) {
      const cx = stroke.points[0].x
      const cy = stroke.points[0].y
      const r = Math.hypot(stroke.points[1].x - cx, stroke.points[1].y - cy)
      minX = Math.min(minX, cx - r - pad)
      minY = Math.min(minY, cy - r - pad)
      maxX = Math.max(maxX, cx + r + pad)
      maxY = Math.max(maxY, cy + r + pad)
      continue
    }
    for (const pt of stroke.points) {
      minX = Math.min(minX, pt.x - pad)
      minY = Math.min(minY, pt.y - pad)
      maxX = Math.max(maxX, pt.x + pad)
      maxY = Math.max(maxY, pt.y + pad)
    }
  }

  // Default A4-like blank sheet if page is completely empty
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { minX: 0, minY: 0, maxX: 840, maxY: 1188 }
  }

  const margin = 32
  return {
    minX: Math.min(0, minX - margin),
    minY: Math.min(0, minY - margin),
    maxX: Math.max(840, maxX + margin),
    maxY: Math.max(600, maxY + margin),
  }
}

export interface RenderedPageResult {
  dataUrl: string
  width: number
  height: number
  format: 'PNG' | 'JPEG'
}

export interface RenderPageOptions {
  format?: 'png' | 'jpeg'
  maxDimension?: number
  targetScale?: number
  jpegQuality?: number
}

export async function renderAtelierPageToDataUrl(
  page: AtelierPage,
  options: RenderPageOptions = {},
): Promise<RenderedPageResult> {
  const images = page.images ?? []
  const strokes = page.strokes ?? []
  const paperColor: PaperColor = page.paperColor ?? 'dark'
  const bounds = computePageBounds(strokes, images)

  const worldW = Math.max(1, bounds.maxX - bounds.minX)
  const worldH = Math.max(1, bounds.maxY - bounds.minY)

  const maxDim = options.maxDimension ?? 3200
  const desiredScale = options.targetScale ?? 3
  const scale = Math.min(desiredScale, maxDim / Math.max(worldW, worldH))

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(worldW * scale))
  canvas.height = Math.max(1, Math.round(worldH * scale))

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Impossible de créer le contexte de rendu 2D.')
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.translate(-bounds.minX, -bounds.minY)

  // 1. Paper color + pattern
  drawStaticPattern(
    ctx,
    bounds.minX,
    bounds.minY,
    worldW,
    worldH,
    page.background,
    paperColor,
  )

  // 2. Canvas images (photos & imported PDF pages)
  const loadedElements = await Promise.all(
    images.map((item) => loadImageElement(item.src)),
  )
  for (let i = 0; i < images.length; i += 1) {
    const el = loadedElements[i]
    if (el) {
      const item = images[i]
      ctx.drawImage(el, item.x, item.y, item.width, item.height)
    }
  }

  // 3. Highlighters underneath ink
  for (const stroke of strokes) {
    if (stroke.kind === 'highlighter') {
      drawFreehandStroke(ctx, stroke)
    }
  }

  // 4. Pen strokes & shapes on top
  for (const stroke of strokes) {
    if (stroke.kind === 'shape') {
      drawVectorShape(ctx, stroke)
    } else if (stroke.kind !== 'highlighter') {
      drawFreehandStroke(ctx, stroke)
    }
  }

  const usePng = (options.format ?? 'png') === 'png'
  const dataUrl = usePng
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', options.jpegQuality ?? 0.96)
  const finalW = canvas.width
  const finalH = canvas.height

  // Release canvas memory immediately
  canvas.width = 0
  canvas.height = 0

  return {
    dataUrl,
    width: finalW,
    height: finalH,
    format: usePng ? 'PNG' : 'JPEG',
  }
}

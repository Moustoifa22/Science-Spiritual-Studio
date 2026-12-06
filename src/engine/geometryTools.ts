import type { VectorStroke } from '../services/atelierDb'

export interface RulerState {
  x: number
  y: number
  length: number
  thickness: number
  angleDeg: number
}

export interface ProtractorState {
  x: number
  y: number
  radius: number
  rotationDeg: number
  mode: '180' | '360'
  measureAngleDeg: number
}

export type RulerHitPart = 'body' | 'rotate-left' | 'rotate-right' | null
export type ProtractorHitPart = 'arm' | 'rotate' | 'resize' | 'body' | null

export interface CompressedImageResult {
  src: string
  width: number
  height: number
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length > 0) {
        resolve(reader.result)
      } else {
        reject(new Error('Empty FileReader result'))
      }
    }
    reader.onerror = () => reject(new Error('FileReader error'))
    reader.readAsDataURL(blob)
  })
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('HTMLImageElement load failed'))
    el.src = src
  })
}

function drawSourceToCompressedDataUrl(
  source: CanvasImageSource,
  naturalW: number,
  naturalH: number,
  maxWidth: number,
  preferPng: boolean,
): CompressedImageResult {
  const safeW = Math.max(1, naturalW || 800)
  const safeH = Math.max(1, naturalH || 600)
  const ratio = safeW > maxWidth ? maxWidth / safeW : 1
  const targetW = Math.max(1, Math.round(safeW * ratio))
  const targetH = Math.max(1, Math.round(safeH * ratio))

  const canvas = document.createElement('canvas')
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable')
  }
  ctx.drawImage(source, 0, 0, targetW, targetH)

  const src = preferPng
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.85)

  return { src, width: targetW, height: targetH }
}

export async function compressImageToDataUrl(
  fileOrBlob: Blob,
  maxWidth = 1600,
): Promise<CompressedImageResult> {
  const preferPng = fileOrBlob.type === 'image/png'

  // 1. Fast path: createImageBitmap (respects EXIF orientation on mobile/tablet)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(fileOrBlob)
      try {
        return drawSourceToCompressedDataUrl(
          bitmap,
          bitmap.width,
          bitmap.height,
          maxWidth,
          preferPng,
        )
      } finally {
        bitmap.close?.()
      }
    } catch {
      // Fall through to FileReader + HTMLImageElement
    }
  }

  // 2. Fallback: FileReader -> DataURL -> HTMLImageElement -> Canvas
  const dataUrl = await readBlobAsDataUrl(fileOrBlob)
  try {
    const img = await loadHtmlImage(dataUrl)
    return drawSourceToCompressedDataUrl(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      maxWidth,
      preferPng,
    )
  } catch (err) {
    // 3. Last resort: if it's already a valid image data URL, insert without re-encoding
    if (dataUrl.startsWith('data:image/')) {
      return { src: dataUrl, width: 800, height: 600 }
    }
    throw err
  }
}

export function normalizeAngleDeg(deg: number): number {
  let a = deg % 360
  if (a < 0) a += 360
  return a
}

export function snapRulerAngleDeg(rawDeg: number, snapThreshold = 2.2): number {
  const snapped15 = Math.round(rawDeg / 15) * 15
  if (Math.abs(rawDeg - snapped15) <= snapThreshold) {
    return snapped15
  }
  return Math.round(rawDeg * 2) / 2
}

export function worldToRulerLocal(
  wx: number,
  wy: number,
  ruler: RulerState,
): { lx: number; ly: number } {
  const rad = (-ruler.angleDeg * Math.PI) / 180
  const dx = wx - ruler.x
  const dy = wy - ruler.y
  return {
    lx: dx * Math.cos(rad) - dy * Math.sin(rad),
    ly: dx * Math.sin(rad) + dy * Math.cos(rad),
  }
}

export function rulerLocalToWorld(
  lx: number,
  ly: number,
  ruler: RulerState,
): { x: number; y: number } {
  const rad = (ruler.angleDeg * Math.PI) / 180
  return {
    x: ruler.x + lx * Math.cos(rad) - ly * Math.sin(rad),
    y: ruler.y + lx * Math.sin(rad) + ly * Math.cos(rad),
  }
}

export function hitTestRuler(
  wx: number,
  wy: number,
  ruler: RulerState,
  scale: number,
): RulerHitPart {
  const { lx, ly } = worldToRulerLocal(wx, wy, ruler)
  const halfL = ruler.length / 2
  const halfT = ruler.thickness / 2
  const handleR = 20 / scale

  if (Math.hypot(lx + halfL - 18, ly) <= handleR) {
    return 'rotate-left'
  }
  if (Math.hypot(lx - (halfL - 18), ly) <= handleR) {
    return 'rotate-right'
  }

  if (
    lx >= -halfL &&
    lx <= halfL &&
    ly >= -halfT &&
    ly <= halfT
  ) {
    return 'body'
  }
  return null
}

export function detectRulerEdgeSnap(
  wx: number,
  wy: number,
  ruler: RulerState,
  scale: number,
): { edge: 'top' | 'bottom'; x: number; y: number } | null {
  const { lx, ly } = worldToRulerLocal(wx, wy, ruler)
  const halfL = ruler.length / 2
  const halfT = ruler.thickness / 2
  const threshold = 18 / scale

  if (lx < -halfL - threshold || lx > halfL + threshold) return null

  const distTop = Math.abs(ly - -halfT)
  const distBottom = Math.abs(ly - halfT)

  if (distTop <= threshold && distTop <= distBottom) {
    const snapped = rulerLocalToWorld(lx, -halfT, ruler)
    return { edge: 'top', x: snapped.x, y: snapped.y }
  }
  if (distBottom <= threshold) {
    const snapped = rulerLocalToWorld(lx, halfT, ruler)
    return { edge: 'bottom', x: snapped.x, y: snapped.y }
  }
  return null
}

export function projectOntoRulerEdge(
  wx: number,
  wy: number,
  ruler: RulerState,
  edge: 'top' | 'bottom',
): { x: number; y: number } {
  const { lx } = worldToRulerLocal(wx, wy, ruler)
  const halfT = ruler.thickness / 2
  const targetLy = edge === 'top' ? -halfT : halfT
  return rulerLocalToWorld(lx, targetLy, ruler)
}

export function drawRulerOverlay(
  ctx: CanvasRenderingContext2D,
  ruler: RulerState,
  scale: number,
): void {
  const halfL = ruler.length / 2
  const halfT = ruler.thickness / 2
  const rad = (ruler.angleDeg * Math.PI) / 180

  ctx.save()
  ctx.translate(ruler.x, ruler.y)
  ctx.rotate(rad)

  // Semi-transparent body
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)'
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)'
  ctx.lineWidth = 1.5 / scale
  ctx.beginPath()
  ctx.roundRect(-halfL, -halfT, ruler.length, ruler.thickness, 6)
  ctx.fill()
  ctx.stroke()

  // Graduations along top & bottom edges (28px = 1 visual cm/grid unit)
  const unit = 28
  const subUnit = unit / 5
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)'
  ctx.fillStyle = 'rgba(226, 232, 240, 0.85)'
  ctx.font = `600 ${Math.max(8, 10 / Math.sqrt(scale))}px ui-monospace, monospace`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'

  ctx.beginPath()
  let tickIndex = 0
  for (let x = -halfL + 28; x <= halfL - 28; x += subUnit) {
    const isMajor = tickIndex % 5 === 0
    const tickLen = isMajor ? 12 : 6
    ctx.moveTo(x, -halfT)
    ctx.lineTo(x, -halfT + tickLen)
    ctx.moveTo(x, halfT)
    ctx.lineTo(x, halfT - tickLen * 0.7)
    if (isMajor) {
      const cm = Math.round(tickIndex / 5)
      if (Math.abs(x) > 36) {
        ctx.fillText(String(cm), x, -halfT + 14)
      }
    }
    tickIndex += 1
  }
  ctx.stroke()

  // Rotation handles on left & right ends
  const handleR = 7 / scale
  for (const hx of [-halfL + 18, halfL - 18]) {
    ctx.beginPath()
    ctx.arc(hx, 0, handleR, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(52, 211, 153, 0.25)'
    ctx.fill()
    ctx.strokeStyle = '#34D399'
    ctx.lineWidth = 1.5 / scale
    ctx.stroke()
  }

  // Central angle readout badge (kept upright)
  ctx.save()
  ctx.rotate(-rad)
  const displayDeg = ((ruler.angleDeg % 180) + 180) % 180
  const formatted = `${(displayDeg > 90 ? displayDeg - 180 : displayDeg).toFixed(1)}°`
  const badgeW = 54
  const badgeH = 22
  ctx.fillStyle = 'rgba(11, 15, 23, 0.92)'
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)'
  ctx.lineWidth = 1.2 / scale
  ctx.beginPath()
  ctx.roundRect(-badgeW / 2, -badgeH / 2, badgeW, badgeH, 6)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#FCD34D'
  ctx.font = '600 11px ui-monospace, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(formatted, 0, 0.5)
  ctx.restore()

  ctx.restore()
}

export function hitTestProtractor(
  wx: number,
  wy: number,
  protractor: ProtractorState,
  scale: number,
): ProtractorHitPart {
  const dx = wx - protractor.x
  const dy = wy - protractor.y
  const dist = Math.hypot(dx, dy)
  const handleR = 20 / scale

  // Check measurement arm handle
  const armRad = ((protractor.rotationDeg - protractor.measureAngleDeg) * Math.PI) / 180
  const armHandleX = protractor.x + Math.cos(armRad) * (protractor.radius + 14)
  const armHandleY = protractor.y + Math.sin(armRad) * (protractor.radius + 14)
  if (Math.hypot(wx - armHandleX, wy - armHandleY) <= handleR) {
    return 'arm'
  }

  // Check 0° rotation handle
  const rotRad = (protractor.rotationDeg * Math.PI) / 180
  const rotHandleX = protractor.x + Math.cos(rotRad) * (protractor.radius + 14)
  const rotHandleY = protractor.y + Math.sin(rotRad) * (protractor.radius + 14)
  if (Math.hypot(wx - rotHandleX, wy - rotHandleY) <= handleR) {
    return 'rotate'
  }

  // Check resize handle at 180° (left edge)
  const resRad = ((protractor.rotationDeg + 180) * Math.PI) / 180
  const resHandleX = protractor.x + Math.cos(resRad) * protractor.radius
  const resHandleY = protractor.y + Math.sin(resRad) * protractor.radius
  if (Math.hypot(wx - resHandleX, wy - resHandleY) <= handleR) {
    return 'resize'
  }

  // Check body (center/interior)
  if (dist <= protractor.radius) {
    if (protractor.mode === '360') return 'body'
    // In 180° mode, check upper half relative to rotationDeg
    const localRad = Math.atan2(dy, dx) - rotRad
    const norm = Math.atan2(Math.sin(localRad), Math.cos(localRad))
    if (norm <= 0.15 && norm >= -Math.PI - 0.15) {
      return 'body'
    }
    if (dist <= 28 / scale) return 'body'
  }

  return null
}

export function drawProtractorOverlay(
  ctx: CanvasRenderingContext2D,
  protractor: ProtractorState,
  scale: number,
): void {
  const { x, y, radius, rotationDeg, mode, measureAngleDeg } = protractor
  const rotRad = (rotationDeg * Math.PI) / 180
  const isFull = mode === '360'

  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rotRad)

  // Translucent disc / semi-disc
  ctx.fillStyle = 'rgba(15, 23, 42, 0.66)'
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)'
  ctx.lineWidth = 1.5 / scale
  ctx.beginPath()
  if (isFull) {
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
  } else {
    ctx.arc(0, 0, radius, Math.PI, 0, false)
    ctx.closePath()
  }
  ctx.fill()
  ctx.stroke()

  // Inner cutout ring for visibility
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)'
  ctx.lineWidth = 1 / scale
  ctx.beginPath()
  if (isFull) {
    ctx.arc(0, 0, radius * 0.55, 0, Math.PI * 2)
  } else {
    ctx.arc(0, 0, radius * 0.55, Math.PI, 0, false)
  }
  ctx.stroke()

  // Graduations 1°, 5°, 10° (counter-clockwise trigonometric convention: 0° = right, 90° = up)
  const maxDeg = isFull ? 360 : 180
  ctx.font = '600 9px ui-monospace, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  for (let deg = 0; deg <= maxDeg; deg += 1) {
    if (isFull && deg === 360) continue
    const rad = (-deg * Math.PI) / 180
    const is10 = deg % 10 === 0
    const is5 = deg % 5 === 0
    const len = is10 ? 14 : is5 ? 9 : 5

    ctx.strokeStyle = is10
      ? 'rgba(241, 245, 249, 0.85)'
      : is5
        ? 'rgba(148, 163, 184, 0.65)'
        : 'rgba(148, 163, 184, 0.32)'
    ctx.lineWidth = (is10 ? 1.25 : 0.8) / scale

    ctx.beginPath()
    ctx.moveTo(Math.cos(rad) * radius, Math.sin(rad) * radius)
    ctx.lineTo(Math.cos(rad) * (radius - len), Math.sin(rad) * (radius - len))
    ctx.stroke()

    if (is10 && (deg % 30 === 0 || (!isFull && deg % 20 === 0))) {
      const labelR = radius - 24
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)'
      ctx.fillText(String(deg), Math.cos(rad) * labelR, Math.sin(rad) * labelR)
    }
  }

  // Central crosshair reticle
  ctx.strokeStyle = '#38BDF8'
  ctx.lineWidth = 1.4 / scale
  ctx.beginPath()
  ctx.moveTo(-12, 0)
  ctx.lineTo(12, 0)
  ctx.moveTo(0, -12)
  ctx.lineTo(0, 12)
  ctx.stroke()

  // 0° baseline ray & rotation handle
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)'
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(radius + 14, 0)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(radius + 14, 0, 6.5 / scale, 0, Math.PI * 2)
  ctx.fillStyle = '#0F172A'
  ctx.fill()
  ctx.strokeStyle = '#38BDF8'
  ctx.lineWidth = 1.6 / scale
  ctx.stroke()

  // Resize handle at 180°
  ctx.beginPath()
  ctx.arc(-radius, 0, 5.5 / scale, 0, Math.PI * 2)
  ctx.fillStyle = '#0F172A'
  ctx.fill()
  ctx.strokeStyle = '#94A3B8'
  ctx.stroke()

  // Measured angle shaded sector + arm
  const armRad = (-measureAngleDeg * Math.PI) / 180
  ctx.fillStyle = 'rgba(251, 191, 36, 0.16)'
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, radius * 0.65, 0, armRad, true)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = '#FBBF24'
  ctx.lineWidth = 2 / scale
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(Math.cos(armRad) * (radius + 14), Math.sin(armRad) * (radius + 14))
  ctx.stroke()

  // Arm drag handle
  ctx.beginPath()
  ctx.arc(
    Math.cos(armRad) * (radius + 14),
    Math.sin(armRad) * (radius + 14),
    7.5 / scale,
    0,
    Math.PI * 2,
  )
  ctx.fillStyle = '#FBBF24'
  ctx.fill()

  ctx.restore()
}

export function buildProtractorMarkStrokes(
  protractor: ProtractorState,
  color: string,
  size: number,
  makeId: () => string,
): VectorStroke[] {
  const { x, y, radius, rotationDeg, measureAngleDeg } = protractor
  const baseRad = (rotationDeg * Math.PI) / 180
  const armRad = ((rotationDeg - measureAngleDeg) * Math.PI) / 180
  const rayLen = radius * 0.92
  const arcR = radius * 0.42

  const ray0: VectorStroke = {
    id: makeId(),
    kind: 'shape',
    shapeType: 'line',
    color,
    size,
    points: [
      { x, y, pressure: 0.5 },
      { x: x + Math.cos(baseRad) * rayLen, y: y + Math.sin(baseRad) * rayLen, pressure: 0.5 },
    ],
  }

  const rayArm: VectorStroke = {
    id: makeId(),
    kind: 'shape',
    shapeType: 'line',
    color,
    size,
    points: [
      { x, y, pressure: 0.5 },
      { x: x + Math.cos(armRad) * rayLen, y: y + Math.sin(armRad) * rayLen, pressure: 0.5 },
    ],
  }

  // Arc stroke along the measured angle
  const steps = Math.max(10, Math.round(Math.abs(measureAngleDeg) / 3))
  const arcPoints = []
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const a = baseRad - (measureAngleDeg * t * Math.PI) / 180
    arcPoints.push({
      x: x + Math.cos(a) * arcR,
      y: y + Math.sin(a) * arcR,
      pressure: 0.5,
    })
  }

  const arcStroke: VectorStroke = {
    id: makeId(),
    kind: 'pen',
    color,
    size: Math.max(2, size * 0.8),
    points: arcPoints,
  }

  return [ray0, rayArm, arcStroke]
}

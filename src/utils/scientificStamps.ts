import html2canvas from 'html2canvas'
import katex from 'katex'

export type ScientificStampId =
  | 'trig_circle'
  | 'semilog_grid'
  | 'thermo_pv'
  | 'thermo_ts'
  | 'axes_3d'

export interface ScientificStampMeta {
  id: ScientificStampId
  label: string
  subtitle: string
}

export const SCIENTIFIC_STAMPS: ScientificStampMeta[] = [
  {
    id: 'trig_circle',
    label: 'Cercle trigonométrique',
    subtitle: 'Angles remarquables, cos & sin',
  },
  {
    id: 'semilog_grid',
    label: 'Grille semi-log (Bode)',
    subtitle: '3 décades log × échelle dB',
  },
  {
    id: 'thermo_pv',
    label: 'Diagramme (P, v)',
    subtitle: 'Clapeyron + dôme de saturation',
  },
  {
    id: 'thermo_ts',
    label: 'Diagramme (T, s)',
    subtitle: 'Entropique + dôme & isobare',
  },
  {
    id: 'axes_3d',
    label: 'Repère 3D (O, x, y, z)',
    subtitle: 'Perspective + vecteurs unitaires',
  },
]

export interface RenderedStampImage {
  src: string
  width: number
  height: number
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  size = 9,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - size * Math.cos(angle - Math.PI / 6),
    y2 - size * Math.sin(angle - Math.PI / 6),
  )
  ctx.moveTo(x2, y2)
  ctx.lineTo(
    x2 - size * Math.cos(angle + Math.PI / 6),
    y2 - size * Math.sin(angle + Math.PI / 6),
  )
  ctx.stroke()
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  headSize = 9,
) {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
  drawArrowHead(ctx, x1, y1, x2, y2, headSize)
}

/**
 * Génère un tampon scientifique haute précision (2x) sur fond transparent,
 * adapté automatiquement au papier sombre ou clair.
 */
export function renderScientificStampToPng(
  stampId: ScientificStampId,
  isDarkPaper: boolean,
): RenderedStampImage {
  const dpr = 2
  const width = stampId === 'semilog_grid' ? 460 : 380
  const height = stampId === 'semilog_grid' ? 300 : 340

  const canvas = document.createElement('canvas')
  canvas.width = width * dpr
  canvas.height = height * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Contexte 2D indisponible pour générer le tampon.')
  }

  ctx.scale(dpr, dpr)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const ink = isDarkPaper ? '#E2E8F0' : '#0F172A'
  const muted = isDarkPaper ? 'rgba(148, 163, 184, 0.45)' : 'rgba(71, 85, 105, 0.35)'
  const faint = isDarkPaper ? 'rgba(148, 163, 184, 0.22)' : 'rgba(100, 116, 139, 0.18)'
  const accent = isDarkPaper ? '#34D399' : '#059669'
  const accent2 = isDarkPaper ? '#38BDF8' : '#0284C7'
  const warm = isDarkPaper ? '#FBBF24' : '#D97706'

  if (stampId === 'trig_circle') {
    const cx = width / 2
    const cy = height / 2
    const r = 112

    // Axes cos / sin
    ctx.strokeStyle = ink
    ctx.lineWidth = 1.8
    drawArrow(ctx, cx - r - 38, cy, cx + r + 42, cy, 8)
    drawArrow(ctx, cx, cy + r + 34, cx, cy - r - 38, 8)

    ctx.fillStyle = ink
    ctx.font = '600 13px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('cos θ', cx + r + 14, cy + 18)
    ctx.fillText('sin θ', cx + 10, cy - r - 24)
    ctx.fillText('O', cx - 16, cy + 16)

    // Cercle unitaire
    ctx.strokeStyle = accent
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()

    // Rayons remarquables
    const angles: Array<{ rad: number; label: string; dx: number; dy: number }> = [
      { rad: 0, label: '0', dx: 12, dy: -6 },
      { rad: Math.PI / 6, label: 'π/6', dx: 10, dy: -4 },
      { rad: Math.PI / 4, label: 'π/4', dx: 8, dy: -6 },
      { rad: Math.PI / 3, label: 'π/3', dx: 6, dy: -10 },
      { rad: Math.PI / 2, label: 'π/2', dx: -26, dy: -10 },
      { rad: Math.PI, label: 'π', dx: -20, dy: -8 },
      { rad: (3 * Math.PI) / 2, label: '3π/2', dx: 8, dy: 16 },
    ]

    ctx.font = '500 11px ui-monospace, SFMono-Regular, monospace'
    for (const a of angles) {
      const px = cx + r * Math.cos(a.rad)
      const py = cy - r * Math.sin(a.rad)
      if (a.rad > 0 && a.rad < Math.PI / 2) {
        ctx.strokeStyle = muted
        ctx.setLineDash([4, 4])
        ctx.lineWidth = 1.1
        ctx.beginPath()
        ctx.moveTo(cx, cy)
        ctx.lineTo(px, py)
        ctx.stroke()
        ctx.setLineDash([])
      }
      ctx.fillStyle = accent2
      ctx.beginPath()
      ctx.arc(px, py, 3.2, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = ink
      ctx.fillText(a.label, px + a.dx, py + a.dy)
    }
  } else if (stampId === 'semilog_grid') {
    const padL = 56
    const padR = 26
    const padT = 26
    const padB = 46
    const gw = width - padL - padR
    const gh = height - padT - padB
    const decades = 3
    const decW = gw / decades

    // Lignes horizontales linéaires (dB)
    const yRows = 6
    ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace'
    for (let i = 0; i <= yRows; i += 1) {
      const y = padT + (gh * i) / yRows
      ctx.strokeStyle = i === yRows / 2 ? accent : faint
      ctx.lineWidth = i === yRows / 2 ? 1.5 : 1
      ctx.beginPath()
      ctx.moveTo(padL, y)
      ctx.lineTo(padL + gw, y)
      ctx.stroke()

      const dbVal = 60 - i * 20
      ctx.fillStyle = ink
      ctx.fillText(`${dbVal} dB`, 10, y + 3)
    }

    // Subdivisions logarithmiques par décade
    for (let d = 0; d < decades; d += 1) {
      const x0 = padL + d * decW
      for (let k = 1; k <= 9; k += 1) {
        const x = x0 + Math.log10(k) * decW
        ctx.strokeStyle = k === 1 ? muted : faint
        ctx.lineWidth = k === 1 ? 1.4 : 0.9
        ctx.beginPath()
        ctx.moveTo(x, padT)
        ctx.lineTo(x, padT + gh)
        ctx.stroke()
      }
      ctx.fillStyle = ink
      ctx.fillText(`10^${d}`, x0 - 10, padT + gh + 18)
    }
    ctx.fillStyle = ink
    ctx.fillText(`10^${decades}`, padL + gw - 12, padT + gh + 18)

    // Cadre & Axes
    ctx.strokeStyle = ink
    ctx.lineWidth = 1.8
    ctx.strokeRect(padL, padT, gw, gh)
    ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('ω (rad/s) [échelle log]', padL + gw / 2 - 66, height - 10)
    ctx.fillText('G (dB)', 10, padT - 10)
  } else if (stampId === 'thermo_pv') {
    const ox = 54
    const oy = height - 48
    const axW = width - 90
    const axH = height - 86

    // Axes P et v
    ctx.strokeStyle = ink
    ctx.lineWidth = 2
    drawArrow(ctx, ox, oy, ox + axW, oy, 9)
    drawArrow(ctx, ox, oy, ox, oy - axH, 9)
    ctx.fillStyle = ink
    ctx.font = '600 14px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('P (Pa)', ox - 38, oy - axH + 4)
    ctx.fillText('v (m³/kg)', ox + axW - 50, oy + 22)

    // Dôme de saturation (Clapeyron)
    const cx = ox + 115
    const cy = oy - 165
    ctx.strokeStyle = accent2
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(ox + 34, oy - 18)
    ctx.bezierCurveTo(ox + 48, oy - 120, cx - 32, cy, cx, cy)
    ctx.bezierCurveTo(cx + 42, cy, ox + 215, oy - 70, ox + 265, oy - 18)
    ctx.stroke()

    // Point critique C
    ctx.fillStyle = warm
    ctx.beginPath()
    ctx.arc(cx, cy, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('C (critique)', cx + 8, cy - 6)

    // Isotherme repère (palier L+V)
    ctx.strokeStyle = muted
    ctx.setLineDash([5, 4])
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(ox + 26, oy - 195)
    ctx.lineTo(ox + 58, oy - 95)
    ctx.lineTo(ox + 188, oy - 95)
    ctx.quadraticCurveTo(ox + 235, oy - 75, ox + 280, oy - 48)
    ctx.stroke()
    ctx.setLineDash([])

    ctx.fillStyle = muted
    ctx.font = '500 11px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('Liquide', ox + 8, oy - 120)
    ctx.fillText('L + V', ox + 108, oy - 44)
    ctx.fillText('Vapeur', ox + 215, oy - 125)
  } else if (stampId === 'thermo_ts') {
    const ox = 54
    const oy = height - 48
    const axW = width - 90
    const axH = height - 86

    // Axes T et s
    ctx.strokeStyle = ink
    ctx.lineWidth = 2
    drawArrow(ctx, ox, oy, ox + axW, oy, 9)
    drawArrow(ctx, ox, oy, ox, oy - axH, 9)
    ctx.fillStyle = ink
    ctx.font = '600 14px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('T (K)', ox - 36, oy - axH + 4)
    ctx.fillText('s (J/kg·K)', ox + axW - 56, oy + 22)

    // Dôme de saturation T-s (plus symétrique)
    const cx = ox + 145
    const cy = oy - 175
    ctx.strokeStyle = accent
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(ox + 42, oy - 18)
    ctx.bezierCurveTo(ox + 72, oy - 115, cx - 42, cy, cx, cy)
    ctx.bezierCurveTo(cx + 42, cy, ox + 222, oy - 115, ox + 252, oy - 18)
    ctx.stroke()

    // Point critique C
    ctx.fillStyle = warm
    ctx.beginPath()
    ctx.arc(cx, cy, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('C', cx - 4, cy - 10)

    // Isobare typique
    ctx.strokeStyle = accent2
    ctx.setLineDash([5, 4])
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(ox + 45, oy - 48)
    ctx.lineTo(ox + 78, oy - 105)
    ctx.lineTo(ox + 212, oy - 105)
    ctx.quadraticCurveTo(ox + 245, oy - 155, ox + 275, oy - 205)
    ctx.stroke()
    ctx.setLineDash([])

    ctx.fillStyle = accent2
    ctx.font = '500 11px ui-sans-serif, system-ui, sans-serif'
    ctx.fillText('Isobare P = cte', ox + 185, oy - 210)
    ctx.fillStyle = muted
    ctx.fillText('L + V', ox + 130, oy - 44)
  } else if (stampId === 'axes_3d') {
    const ox = width * 0.44
    const oy = height * 0.56

    // Axe z (vertical haut)
    ctx.strokeStyle = accent2
    ctx.lineWidth = 2.2
    drawArrow(ctx, ox, oy, ox, oy - 135, 10)
    // Axe y (horizontal droite)
    ctx.strokeStyle = accent
    drawArrow(ctx, ox, oy, ox + 150, oy, 10)
    // Axe x (perspective bas-gauche)
    ctx.strokeStyle = warm
    drawArrow(ctx, ox, oy, ox - 105, oy + 95, 10)

    // Prolongements pointillés négatifs
    ctx.strokeStyle = faint
    ctx.setLineDash([4, 4])
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(ox, oy)
    ctx.lineTo(ox, oy + 75)
    ctx.moveTo(ox, oy)
    ctx.lineTo(ox - 80, oy)
    ctx.moveTo(ox, oy)
    ctx.lineTo(ox + 60, oy - 55)
    ctx.stroke()
    ctx.setLineDash([])

    // Labels axes + vecteurs unitaires
    ctx.font = '700 14px ui-sans-serif, system-ui, sans-serif'
    ctx.fillStyle = accent2
    ctx.fillText('z', ox + 10, oy - 128)
    ctx.fillStyle = accent
    ctx.fillText('y', ox + 145, oy + 20)
    ctx.fillStyle = warm
    ctx.fillText('x', ox - 118, oy + 106)
    ctx.fillStyle = ink
    ctx.fillText('O', ox - 18, oy - 8)

    // Vecteurs unitaires i, j, k
    ctx.font = '600 12px ui-serif, Georgia, serif'
    ctx.fillStyle = warm
    ctx.fillText('i⃗', ox - 44, oy + 52)
    ctx.fillStyle = accent
    ctx.fillText('j⃗', ox + 55, oy - 8)
    ctx.fillStyle = accent2
    ctx.fillText('k⃗', ox - 18, oy - 52)
  }

  const src = canvas.toDataURL('image/png')
  canvas.width = 0
  canvas.height = 0

  return { src, width, height }
}

function renderMixedTextAndLatexHtml(raw: string): string {
  const trimmed = raw.trim()
  // Si pas de délimiteur $ et ressemble à du LaTeX pur (contient \, ^, _, { ou =), rend en display math
  const hasDollar = trimmed.includes('$')
  if (!hasDollar) {
    const looksLikePureMath = /[\\^_{}=]/.test(trimmed) && !/\s{1}[a-zà-ÿ]{4,}\s+[a-zà-ÿ]{4,}/i.test(trimmed)
    if (looksLikePureMath) {
      return katex.renderToString(trimmed, {
        displayMode: true,
        throwOnError: false,
      })
    }
    return trimmed
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>')
  }

  // Remplace $$...$$ puis $...$
  let html = trimmed
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  html = html.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) =>
    katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false }),
  )
  html = html.replace(/\$([^$]+?)\$/g, (_m, expr: string) =>
    katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false }),
  )
  return html.replace(/\n/g, '<br/>')
}

/**
 * Rend une équation LaTeX ou une boîte texte+LaTeX en PNG haute netteté (2x)
 * prêt à être épinglé sur la feuille comme un objet CanvasImage déplaçable.
 */
export async function renderLatexBlockToPng(
  rawInput: string,
  isDarkPaper: boolean,
): Promise<RenderedStampImage> {
  const cleaned = rawInput.trim()
  if (!cleaned) {
    throw new Error('Le bloc texte / LaTeX est vide.')
  }

  const container = document.createElement('div')
  container.style.position = 'fixed'
  container.style.left = '-9999px'
  container.style.top = '0'
  container.style.zIndex = '-1'
  container.style.display = 'inline-block'
  container.style.maxWidth = '560px'
  container.style.padding = '12px 18px'
  container.style.borderRadius = '12px'
  container.style.border = isDarkPaper
    ? '1.5px solid rgba(52, 211, 153, 0.45)'
    : '1.5px solid rgba(15, 23, 42, 0.22)'
  container.style.backgroundColor = isDarkPaper
    ? 'rgba(15, 23, 42, 0.92)'
    : 'rgba(255, 255, 255, 0.96)'
  container.style.color = isDarkPaper ? '#F1F5F9' : '#0F172A'
  container.style.fontFamily = 'ui-sans-serif, system-ui, -apple-system, sans-serif'
  container.style.fontSize = '16px'
  container.style.lineHeight = '1.5'
  container.innerHTML = renderMixedTextAndLatexHtml(cleaned)

  document.body.appendChild(container)
  try {
    const canvas = await html2canvas(container, {
      backgroundColor: null,
      scale: 2,
      logging: false,
      useCORS: true,
    })
    const src = canvas.toDataURL('image/png')
    const width = Math.max(80, Math.round(canvas.width / 2))
    const height = Math.max(40, Math.round(canvas.height / 2))
    canvas.width = 0
    canvas.height = 0
    return { src, width, height }
  } finally {
    document.body.removeChild(container)
  }
}

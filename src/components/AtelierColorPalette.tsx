import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Minus, Plus } from 'lucide-react'

// 9 colonnes rangées par teintes, du plus clair (haut) au plus foncé (bas)
const SHADE_COLUMNS: ReadonlyArray<{
  label: string
  shades: readonly string[]
}> = [
  {
    label: 'Gris / N&B',
    shades: ['#FFFFFF', '#CBD5E1', '#64748B', '#334155', '#111827'],
  },
  {
    label: 'Rouges',
    shades: ['#FCA5A5', '#F87171', '#EF4444', '#DC2626', '#991B1B'],
  },
  {
    label: 'Oranges',
    shades: ['#FDBA74', '#FB923C', '#F97316', '#EA580C', '#9A3412'],
  },
  {
    label: 'Jaunes',
    shades: ['#FEF08A', '#FDE047', '#FACC15', '#EAB308', '#A16207'],
  },
  {
    label: 'Verts',
    shades: ['#86EFAC', '#4ADE80', '#22C55E', '#16A34A', '#166534'],
  },
  {
    label: 'Cyans',
    shades: ['#67E8F9', '#22D3EE', '#06B6D4', '#0891B2', '#155E75'],
  },
  {
    label: 'Bleus',
    shades: ['#93C5FD', '#60A5FA', '#3B82F6', '#2563EB', '#1E40AF'],
  },
  {
    label: 'Violets',
    shades: ['#C4B5FD', '#A78BFA', '#8B5CF6', '#7C3AED', '#5B21B6'],
  },
  {
    label: 'Roses',
    shades: ['#F9A8D4', '#F472B6', '#EC4899', '#DB2777', '#9D174D'],
  },
]

const PEN_PALETTE_KEY = 'tafakkur_pen_palette_v1'
const HIGHLIGHTER_PALETTE_KEY = 'tafakkur_highlighter_palette_v1'

export const DEFAULT_PEN_PALETTE_LIGHT: [string, string, string, string] = [
  '#111827',
  '#DC2626',
  '#16A34A',
  '#2563EB',
]

export const DEFAULT_PEN_PALETTE_DARK: [string, string, string, string] = [
  '#F8FAFC',
  '#DC2626',
  '#16A34A',
  '#2563EB',
]

export const DEFAULT_HIGHLIGHTER_PALETTE: [string, string, string, string] = [
  '#FDE047',
  '#86EFAC',
  '#93C5FD',
  '#F9A8D4',
]

export function loadSavedPalette(
  kind: 'pen' | 'highlighter',
  isDarkPaper: boolean,
): [string, string, string, string] {
  const key = kind === 'highlighter' ? HIGHLIGHTER_PALETTE_KEY : PEN_PALETTE_KEY
  const fallback =
    kind === 'highlighter'
      ? DEFAULT_HIGHLIGHTER_PALETTE
      : isDarkPaper
        ? DEFAULT_PEN_PALETTE_DARK
        : DEFAULT_PEN_PALETTE_LIGHT

  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return [...fallback] as [string, string, string, string]
    const parsed: unknown = JSON.parse(raw)
    if (
      Array.isArray(parsed) &&
      parsed.length === 4 &&
      parsed.every((c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c))
    ) {
      return parsed as [string, string, string, string]
    }
  } catch {
    // Ignore storage errors
  }
  return [...fallback] as [string, string, string, string]
}

export function persistPalette(
  kind: 'pen' | 'highlighter',
  slots: [string, string, string, string],
): void {
  const key = kind === 'highlighter' ? HIGHLIGHTER_PALETTE_KEY : PEN_PALETTE_KEY
  try {
    window.localStorage.setItem(key, JSON.stringify(slots))
  } catch {
    // Ignore storage errors
  }
}

export interface ColorSlotsControlProps {
  slots: [string, string, string, string]
  activeSlotIndex: number
  isHighlighter: boolean
  isToolColorActive: boolean
  onSelectSlot: (index: number) => void
  onUpdateSlotColor: (index: number, hexColor: string) => void
}

export function ColorSlotsControl({
  slots,
  activeSlotIndex,
  isHighlighter,
  isToolColorActive,
  onSelectSlot,
  onUpdateSlotColor,
}: ColorSlotsControlProps) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const activeColor = slots[activeSlotIndex] ?? slots[0]

  useEffect(() => {
    if (!popoverOpen) return
    const handleOutside = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setPopoverOpen(false)
      }
    }
    window.addEventListener('pointerdown', handleOutside)
    return () => window.removeEventListener('pointerdown', handleOutside)
  }, [popoverOpen])

  const handleSwatchClick = (index: number) => {
    if (isToolColorActive && activeSlotIndex === index) {
      setPopoverOpen((prev) => !prev)
    } else {
      onSelectSlot(index)
      setPopoverOpen(false)
    }
  }

  return (
    <div
      ref={containerRef}
      className="relative flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B0F17] p-1"
      role="group"
      aria-label="Palette 4 couleurs personnalisables"
    >
      {slots.map((hex, index) => {
        const isActive = isToolColorActive && activeSlotIndex === index
        return (
          <button
            key={index}
            type="button"
            title={
              isActive
                ? 'Cliquer à nouveau pour modifier cette couleur'
                : `Couleur ${index + 1} (${hex})`
            }
            aria-label={`Slot couleur ${index + 1}`}
            onClick={() => handleSwatchClick(index)}
            className={`relative flex h-7 w-7 items-center justify-center rounded-lg transition-transform ${
              isActive
                ? 'scale-105 bg-white/12 ring-2 ring-emerald-400/80'
                : 'hover:bg-white/5'
            }`}
          >
            <span
              className={`h-4 w-4 rounded-full border border-white/25 ${
                isHighlighter ? 'opacity-80' : ''
              }`}
              style={{ backgroundColor: hex }}
            />
            {isActive && (
              <span className="absolute -right-0.5 -bottom-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-[#0E1420] text-emerald-300">
                <ChevronDown className="h-2 w-2" />
              </span>
            )}
          </button>
        )
      })}

      {popoverOpen && (
        <div className="absolute top-10 left-0 z-50 w-[290px] rounded-2xl border border-white/15 bg-[#0E1420] p-3 shadow-2xl backdrop-blur-md">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              {isHighlighter ? 'Surligneur' : 'Stylo / Formes'} — Slot{' '}
              {activeSlotIndex + 1}
            </span>
            <span className="font-mono text-[10px] text-slate-400 uppercase">
              {activeColor}
            </span>
          </div>

          {/* Grille 9 colonnes par nuances (du plus clair au plus foncé) */}
          <div className="grid grid-cols-9 gap-1.5">
            {SHADE_COLUMNS.map((col) => (
              <div key={col.label} className="flex flex-col gap-1.5">
                {col.shades.map((hex) => {
                  const selected =
                    activeColor.toLowerCase() === hex.toLowerCase()
                  return (
                    <button
                      key={hex}
                      type="button"
                      title={`${col.label} (${hex})`}
                      onClick={() => {
                        onUpdateSlotColor(activeSlotIndex, hex)
                        setPopoverOpen(false)
                      }}
                      className={`h-5 w-5 rounded-md border transition-transform hover:scale-110 ${
                        selected
                          ? 'scale-110 border-white ring-2 ring-emerald-400'
                          : 'border-white/15'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  )
                })}
              </div>
            ))}
          </div>

          {/* Sélecteur hexadécimal libre */}
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
            <label className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>Personnalisé</span>
              <input
                type="color"
                value={activeColor}
                onChange={(e) =>
                  onUpdateSlotColor(activeSlotIndex, e.target.value)
                }
                className="h-6 w-8 cursor-pointer rounded border border-white/15 bg-transparent"
              />
            </label>
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export interface StrokeSizeControlProps {
  value: number
  min: number
  max: number
  presets: readonly number[]
  label: string
  color: string
  onChange: (nextSize: number) => void
}

export function StrokeSizeControl({
  value,
  min,
  max,
  presets,
  label,
  color,
  onChange,
}: StrokeSizeControlProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false)
      }
    }
    window.addEventListener('pointerdown', handleOutside)
    return () => window.removeEventListener('pointerdown', handleOutside)
  }, [open])

  const clampedPreview = Math.min(14, Math.max(3, Math.round(value * 0.85)))

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        title={`Épaisseur ${label} : ${value}px`}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
          open
            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
            : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-white/20'
        }`}
      >
        <span
          className="rounded-full border border-white/20"
          style={{
            width: `${clampedPreview}px`,
            height: `${clampedPreview}px`,
            backgroundColor: color,
          }}
        />
        <span className="min-w-[2ch] font-mono text-xs">{value}</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>

      {open && (
        <div className="absolute top-10 left-0 z-50 w-64 rounded-2xl border border-white/15 bg-[#0E1420] p-3 shadow-2xl backdrop-blur-md">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-300">
              Épaisseur ({label})
            </span>
            <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-300">
              {value} px
            </span>
          </div>

          {/* Raccourcis rapides chiffrés */}
          <div className="mb-3 flex flex-wrap gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChange(preset)}
                className={`min-w-[2rem] rounded-lg border px-2 py-1 font-mono text-xs transition-colors ${
                  value === preset
                    ? 'border-emerald-400/50 bg-emerald-500/20 font-semibold text-emerald-200'
                    : 'border-white/10 bg-[#0B0F17] text-slate-300 hover:border-white/25'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          {/* Slider précis + boutons - / + */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Diminuer l'épaisseur"
              onClick={() => onChange(Math.max(min, value - 1))}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0B0F17] text-slate-300 hover:bg-white/5"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={min}
              max={max}
              step={1}
              value={value}
              onChange={(e) => onChange(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-emerald-400"
            />
            <button
              type="button"
              aria-label="Augmenter l'épaisseur"
              onClick={() => onChange(Math.min(max, value + 1))}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0B0F17] text-slate-300 hover:bg-white/5"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

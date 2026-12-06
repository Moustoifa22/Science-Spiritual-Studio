import { Check } from 'lucide-react'
import type { CognitiveJourney, CognitiveStep } from '../engine/sessionTypes'

const COGNITIVE_STEPS: ReadonlyArray<{ id: CognitiveStep; label: string }> = [
  { id: 1, label: 'Intuition' },
  { id: 2, label: 'Modèle' },
  { id: 3, label: 'Atelier' },
  { id: 4, label: 'Oral' },
  { id: 5, label: 'Ancrage' },
]

export interface CognitiveProgressBarProps {
  journey?: CognitiveJourney
  compact?: boolean
}

export function CognitiveProgressBar({
  journey,
  compact = false,
}: CognitiveProgressBarProps) {
  const currentStep = journey?.currentStep ?? 1
  const completed = new Set(journey?.completedSteps ?? [])

  return (
    <div
      aria-label="Progression cognitive en 5 étapes"
      className={`flex flex-wrap items-center gap-1.5 ${
        compact
          ? ''
          : 'rounded-2xl border border-white/10 bg-[#131A26] px-3.5 py-2.5'
      }`}
    >
      {COGNITIVE_STEPS.map((step, idx) => {
        const isDone = completed.has(step.id)
        const isCurrent = currentStep === step.id

        return (
          <div key={step.id} className="flex items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isDone
                  ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                  : isCurrent
                    ? 'border-amber-400/40 bg-amber-400/12 text-amber-200'
                    : 'border-white/10 bg-[#0B0F17]/70 text-slate-500'
              }`}
            >
              <span
                className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold ${
                  isDone
                    ? 'bg-emerald-500 text-slate-950'
                    : isCurrent
                      ? 'bg-amber-400/25 text-amber-200'
                      : 'bg-white/5 text-slate-500'
                }`}
              >
                {isDone ? <Check className="h-2.5 w-2.5" /> : step.id}
              </span>
              <span>{step.label}</span>
            </span>

            {idx < COGNITIVE_STEPS.length - 1 && (
              <span className="text-[10px] text-slate-600">→</span>
            )}
          </div>
        )
      })}

      {typeof journey?.masteryScore === 'number' && journey.masteryScore > 0 && (
        <span className="ml-auto rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
          {journey.masteryScore}%
        </span>
      )}
    </div>
  )
}

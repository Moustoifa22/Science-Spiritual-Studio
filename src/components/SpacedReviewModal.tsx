import { useEffect, useState } from 'react'
import {
  Brain,
  CheckCircle2,
  Eye,
  GraduationCap,
  Loader2,
  PenTool,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react'
import type { SavedLibraryItem } from '../engine/sessionTypes'
import {
  previewNextIntervals,
  type ReviewRating,
} from '../engine/spacedRepetition'
import { generateQuickRecallPrompt } from '../services/geminiService'
import { MathMarkdown } from './MathMarkdown'

export interface SpacedReviewModalProps {
  item: SavedLibraryItem
  onClose: () => void
  onRate: (itemId: string, rating: ReviewRating) => void
  onOpenBlankSheet: (item: SavedLibraryItem) => void
  onStartFeynman: (item: SavedLibraryItem) => void
}

export function SpacedReviewModal({
  item,
  onClose,
  onRate,
  onOpenBlankSheet,
  onStartFeynman,
}: SpacedReviewModalProps) {
  const [mode, setMode] = useState<'menu' | 'flash'>('menu')
  const [isLoadingFlash, setIsLoadingFlash] = useState(false)
  const [flashQuestion, setFlashQuestion] = useState<string | null>(null)
  const [flashAnswer, setFlashAnswer] = useState<string | null>(null)
  const [isOfflineFallback, setIsOfflineFallback] = useState(false)
  const [userDraft, setUserDraft] = useState('')
  const [isRevealed, setIsRevealed] = useState(false)

  const intervals = previewNextIntervals(item.cognitiveJourney?.spacedRepetition)

  useEffect(() => {
    setMode('menu')
    setFlashQuestion(null)
    setFlashAnswer(null)
    setUserDraft('')
    setIsRevealed(false)
  }, [item.id])

  const handleStartFlash = async () => {
    setMode('flash')
    setIsLoadingFlash(true)
    setIsRevealed(false)
    try {
      const res = await generateQuickRecallPrompt(item)
      setFlashQuestion(res.question ?? null)
      setFlashAnswer(res.answerKey ?? null)
      setIsOfflineFallback(Boolean(res.isOfflineFallback))
    } finally {
      setIsLoadingFlash(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Réactiver ${item.title}`}
    >
      <div className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0E1420] shadow-2xl">
        {/* En-tête */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
              Étape 5 · Réactivation espacée (SM-2)
            </p>
            <h2 className="mt-0.5 truncate text-base font-semibold text-slate-100">
              {item.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corps */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {mode === 'menu' ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-slate-400">
                Choisis comment réactiver ce concept en mémoire (2 min) :
              </p>

              <button
                type="button"
                onClick={() => void handleStartFlash()}
                className="flex w-full items-start gap-3 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-4 text-left transition-colors hover:bg-emerald-500/18"
              >
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-emerald-200">
                    1. Flash-question de rappel (1 min)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    1 question ciblée sans voir le cours, puis auto-évaluation SM-2
                    pour planifier la prochaine révision.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenBlankSheet(item)
                }}
                className="flex w-full items-start gap-3 rounded-xl border border-violet-400/30 bg-violet-500/10 p-4 text-left transition-colors hover:bg-violet-500/18"
              >
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/20 text-violet-300">
                  <PenTool className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-violet-200">
                    2. Tester en Feuille Blanche (Atelier)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Ouvre directement la page Atelier liée en Mode Feuille Blanche pour
                    restituer le schéma et les lois au stylet.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose()
                  onStartFeynman(item)
                }}
                className="flex w-full items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-left transition-colors hover:bg-amber-400/18"
              >
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-400/20 text-amber-300">
                  <GraduationCap className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-amber-200">
                    3. Mini-Feynman (Oral)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Lance le Défi Feynman vocal dans Mentor Live pour réexpliquer le
                    concept avec tes propres mots.
                  </p>
                </div>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {isLoadingFlash ? (
                <div className="flex items-center justify-center gap-2.5 rounded-xl border border-white/10 bg-[#131A26] py-8 text-xs text-slate-300">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Préparation de la flash-question…
                </div>
              ) : (
                <>
                  {isOfflineFallback && (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
                      <WifiOff className="h-3.5 w-3.5 shrink-0" />
                      Mode hors-ligne : question issue de ta fiche locale.
                    </div>
                  )}

                  <div className="rounded-xl border border-emerald-400/25 bg-[#131A26] p-4">
                    <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 uppercase">
                      <Brain className="h-3.5 w-3.5" />
                      Question de rappel actif
                    </p>
                    <MathMarkdown content={flashQuestion ?? ''} />
                  </div>

                  <textarea
                    rows={2}
                    value={userDraft}
                    onChange={(e) => setUserDraft(e.target.value)}
                    placeholder="Réponds mentalement ou note brièvement ta réponse ici…"
                    className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
                  />

                  {!isRevealed ? (
                    <button
                      type="button"
                      onClick={() => setIsRevealed(true)}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
                    >
                      <Eye className="h-4 w-4" />
                      Révéler la correction &amp; m&apos;auto-évaluer
                    </button>
                  ) : (
                    <div className="space-y-4">
                      <div className="rounded-xl border border-sky-400/25 bg-[#131A26] p-4">
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-sky-300 uppercase">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Correction synthétique
                        </p>
                        <MathMarkdown content={flashAnswer ?? ''} />
                      </div>

                      <div className="space-y-2">
                        <p className="text-center text-xs font-medium text-slate-300">
                          Comment t&apos;en es-tu souvenu ?
                        </p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <button
                            type="button"
                            onClick={() => onRate(item.id, 'again')}
                            className="flex flex-col items-center rounded-xl border border-rose-400/35 bg-rose-500/12 px-2 py-2.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/22"
                          >
                            <span>Oublié</span>
                            <span className="mt-0.5 font-mono text-[10px] opacity-80">
                              {intervals.again}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRate(item.id, 'hard')}
                            className="flex flex-col items-center rounded-xl border border-amber-400/35 bg-amber-400/12 px-2 py-2.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-400/22"
                          >
                            <span>Difficile</span>
                            <span className="mt-0.5 font-mono text-[10px] opacity-80">
                              {intervals.hard}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRate(item.id, 'good')}
                            className="flex flex-col items-center rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-2 py-2.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                          >
                            <span>Bien</span>
                            <span className="mt-0.5 font-mono text-[10px] opacity-80">
                              {intervals.good}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRate(item.id, 'easy')}
                            className="flex flex-col items-center rounded-xl border border-sky-400/35 bg-sky-500/12 px-2 py-2.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/22"
                          >
                            <span>Facile</span>
                            <span className="mt-0.5 font-mono text-[10px] opacity-80">
                              {intervals.easy}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

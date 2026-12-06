import { useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Lightbulb,
  Loader2,
  PenTool,
  Shuffle,
  Sparkles,
  X,
} from 'lucide-react'
import type { SavedLibraryItem } from '../engine/sessionTypes'
import { isDueForReview } from '../engine/spacedRepetition'
import {
  evaluateInterleavingAnswer,
  generateInterleavingChallenge,
  type InterleavingChallenge,
  type InterleavingVerdict,
} from '../services/geminiService'
import { MathMarkdown } from './MathMarkdown'

export interface InterleavingModalProps {
  items: SavedLibraryItem[]
  onClose: () => void
  onOpenInAtelier: (item: SavedLibraryItem) => void
  onRecordPairGoodReview: (idA: string, idB: string) => void
}

function pickSmartPair(items: SavedLibraryItem[]): [string, string] {
  if (items.length < 2) return ['', '']
  const now = Date.now()
  // Privilégie les fiches dues à la révision en priorité
  const sorted = [...items].sort((a, b) => {
    const aDue = isDueForReview(a, now) ? 0 : 1
    const bDue = isDueForReview(b, now) ? 0 : 1
    return aDue - bDue
  })
  const first = sorted[0]
  // Cherche une 2e fiche d'un domaine différent si possible
  const diffDomain = sorted.find(
    (candidate) => candidate.id !== first.id && candidate.domain !== first.domain,
  )
  const second = diffDomain ?? sorted[1]
  return [first.id, second.id]
}

export function InterleavingModal({
  items,
  onClose,
  onOpenInAtelier,
  onRecordPairGoodReview,
}: InterleavingModalProps) {
  const [initialA, initialB] = pickSmartPair(items)
  const [idA, setIdA] = useState(initialA)
  const [idB, setIdB] = useState(initialB)
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [challenge, setChallenge] = useState<InterleavingChallenge | null>(null)
  const [userAnswer, setUserAnswer] = useState('')
  const [isEvaluating, setIsEvaluating] = useState(false)
  const [verdict, setVerdict] = useState<InterleavingVerdict | null>(null)
  const [pairRecorded, setPairRecorded] = useState(false)

  const sessionA = items.find((i) => i.id === idA) ?? null
  const sessionB = items.find((i) => i.id === idB) ?? null

  const handleSmartShuffle = () => {
    if (items.length < 2) return
    const shuffled = [...items].sort(() => Math.random() - 0.5)
    const first = shuffled[0]
    const diffDomain = shuffled.find(
      (c) => c.id !== first.id && c.domain !== first.domain,
    )
    const second = diffDomain ?? shuffled[1]
    setIdA(first.id)
    setIdB(second.id)
    setChallenge(null)
    setVerdict(null)
    setUserAnswer('')
    setPairRecorded(false)
    setError(null)
  }

  const handleGenerate = async () => {
    if (!sessionA || !sessionB || sessionA.id === sessionB.id || isGenerating) {
      setError('Sélectionne deux fiches différentes pour lancer le défi croisé.')
      return
    }
    setError(null)
    setChallenge(null)
    setVerdict(null)
    setPairRecorded(false)
    setIsGenerating(true)
    try {
      const res = await generateInterleavingChallenge(sessionA, sessionB)
      if (!res.ok || !res.challenge) {
        setError(res.error || 'Impossible de générer le défi croisé.')
        return
      }
      setChallenge(res.challenge)
    } finally {
      setIsGenerating(false)
    }
  }

  const handleEvaluate = async () => {
    if (!sessionA || !sessionB || !challenge || isEvaluating) return
    setError(null)
    setIsEvaluating(true)
    try {
      const res = await evaluateInterleavingAnswer(
        sessionA,
        sessionB,
        challenge,
        userAnswer,
      )
      if (!res.ok || !res.verdict) {
        setError(res.error || 'Impossible d’évaluer ta réponse.')
        return
      }
      setVerdict(res.verdict)
    } finally {
      setIsEvaluating(false)
    }
  }

  const handleSavePairReview = () => {
    if (!sessionA || !sessionB || pairRecorded) return
    onRecordPairGoodReview(sessionA.id, sessionB.id)
    setPairRecorded(true)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Défi croisé (Entrelacement)"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0E1420] shadow-2xl">
        {/* En-tête */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-sky-300 uppercase">
              Pilier 6 · Entrelacement (Interleaving)
            </p>
            <h2 className="mt-0.5 text-base font-semibold text-slate-100">
              Défi croisé entre deux concepts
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
          {/* Sélection des 2 fiches */}
          <div className="space-y-3 rounded-xl border border-white/10 bg-[#131A26] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">
                Choisis 2 concepts à croiser :
              </span>
              <button
                type="button"
                onClick={handleSmartShuffle}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-400/20"
              >
                <Shuffle className="h-3 w-3" />
                Tirage intelligent
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={idA}
                onChange={(e) => {
                  setIdA(e.target.value)
                  setChallenge(null)
                  setVerdict(null)
                }}
                className="w-full rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 focus:border-sky-400/60 focus:outline-none"
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    A · {item.title}
                  </option>
                ))}
              </select>

              <select
                value={idB}
                onChange={(e) => {
                  setIdB(e.target.value)
                  setChallenge(null)
                  setVerdict(null)
                }}
                className="w-full rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 focus:border-sky-400/60 focus:outline-none"
              >
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    B · {item.title}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={isGenerating || !sessionA || !sessionB || idA === idB}
              onClick={() => void handleGenerate()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Création du scénario croisé…
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  {challenge ? 'Générer un autre scénario' : 'Lancer le Défi croisé'}
                </>
              )}
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Scénario généré */}
          {challenge && (
            <div className="space-y-4 rounded-xl border border-sky-400/25 bg-[#131A26] p-4">
              <div>
                <h3 className="text-sm font-semibold text-sky-200">
                  {challenge.title}
                </h3>
                <div className="mt-2">
                  <MathMarkdown content={challenge.scenarioMarkdown} />
                </div>
              </div>

              <div className="rounded-xl border border-amber-400/25 bg-amber-400/8 p-3.5">
                <p className="mb-1 text-[10px] font-semibold tracking-wide text-amber-300 uppercase">
                  Question de discrimination &amp; transfert
                </p>
                <MathMarkdown content={challenge.questionMarkdown} />
              </div>

              <textarea
                rows={3}
                value={userAnswer}
                onChange={(e) => setUserAnswer(e.target.value)}
                disabled={isEvaluating}
                placeholder="Quelle loi mobilises-tu en premier, pourquoi, et quel est le pont entre les deux phénomènes ?"
                className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                {sessionA && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onOpenInAtelier(sessionA)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-2 text-xs font-medium text-slate-300 hover:border-emerald-400/35 hover:text-emerald-200"
                  >
                    <PenTool className="h-3.5 w-3.5" />
                    Résoudre dans l&apos;Atelier
                  </button>
                )}

                <button
                  type="button"
                  disabled={isEvaluating || userAnswer.trim().length < 5}
                  onClick={() => void handleEvaluate()}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 sm:ml-auto"
                >
                  {isEvaluating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Analyse…
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      Évaluer mon analyse
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Verdict Entrelacement */}
          {verdict && (
            <div className="space-y-3 rounded-xl border border-emerald-400/30 bg-[#131A26] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-200">
                  Verdict Défi Croisé
                </span>
                <span
                  className={`font-mono text-base font-bold ${
                    verdict.score >= 70
                      ? 'text-emerald-300'
                      : verdict.score >= 45
                        ? 'text-amber-300'
                        : 'text-rose-300'
                  }`}
                >
                  {verdict.score}/100
                </span>
              </div>

              {verdict.bridgeStrengths.length > 0 && (
                <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/8 p-2.5">
                  <p className="mb-1 text-[10px] font-semibold text-emerald-300 uppercase">
                    Ponts réussis
                  </p>
                  <ul className="space-y-1 text-xs text-slate-200">
                    {verdict.bridgeStrengths.map((pt, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {verdict.confusionsToAvoid.length > 0 && (
                <div className="rounded-lg border border-amber-400/20 bg-amber-400/8 p-2.5">
                  <p className="mb-1 text-[10px] font-semibold text-amber-300 uppercase">
                    Confusions à éviter
                  </p>
                  <ul className="space-y-1 text-xs text-slate-200">
                    {verdict.confusionsToAvoid.map((pt, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-lg border border-sky-400/20 bg-sky-500/8 p-2.5">
                <p className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-sky-300 uppercase">
                  <Lightbulb className="h-3 w-3" />
                  Synthèse du pont
                </p>
                <MathMarkdown content={verdict.synthesis} className="text-xs" />
              </div>

              {verdict.score >= 70 && (
                <button
                  type="button"
                  disabled={pairRecorded}
                  onClick={handleSavePairReview}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
                    pairRecorded
                      ? 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                      : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {pairRecorded
                    ? 'Révision « Bien » enregistrée sur les 2 fiches ✓'
                    : 'Enregistrer une révision « Bien » sur les 2 fiches'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

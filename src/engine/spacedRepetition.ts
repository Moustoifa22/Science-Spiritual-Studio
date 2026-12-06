import type { ExplorationSession } from './sessionTypes'

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy'

export interface SpacedRepetitionState {
  intervalDays: number
  easeFactor: number
  repetitions: number
  nextReviewAt: number
  lastReviewedAt?: number
  lastRating?: ReviewRating
}

export const ONE_DAY_MS = 24 * 60 * 60 * 1000
const MIN_EASE_FACTOR = 1.3

/**
 * Initialise un état SM-2 pour une fiche nouvellement sauvegardée ou validée.
 * Par défaut planifie la première réactivation à J+1 (ou immédiatement si dueNow = true).
 */
export function initSpacedRepetition(
  now = Date.now(),
  dueNow = false,
): SpacedRepetitionState {
  return {
    intervalDays: 1,
    easeFactor: 2.5,
    repetitions: 0,
    nextReviewAt: dueNow ? now : now + ONE_DAY_MS,
  }
}

/**
 * Calcule la prochaine échéance selon l'algorithme SM-2 adapté (4 boutons).
 * - again : remet à J+1, repetitions = 0, baisse easeFactor (-0.20, min 1.3)
 * - hard  : intervalle × 1.2 (min 1 jour), légère baisse easeFactor (-0.15)
 * - good  : J+1 -> J+3 -> round(interval * easeFactor)
 * - easy  : bonus d'intervalle (+30 % ou min J+4) et hausse easeFactor (+0.15)
 */
export function computeNextReview(
  state: SpacedRepetitionState | undefined,
  rating: ReviewRating,
  now = Date.now(),
): SpacedRepetitionState {
  const prev = state ?? initSpacedRepetition(now, true)
  let easeFactor = prev.easeFactor
  let repetitions = prev.repetitions
  let intervalDays = prev.intervalDays

  if (rating === 'again') {
    repetitions = 0
    intervalDays = 1
    easeFactor = Math.max(MIN_EASE_FACTOR, Number((easeFactor - 0.2).toFixed(2)))
  } else if (rating === 'hard') {
    repetitions = Math.max(1, repetitions)
    intervalDays =
      prev.repetitions === 0
        ? 1
        : Math.max(prev.intervalDays + 1, Math.round(prev.intervalDays * 1.2))
    easeFactor = Math.max(MIN_EASE_FACTOR, Number((easeFactor - 0.15).toFixed(2)))
  } else if (rating === 'good') {
    repetitions = prev.repetitions + 1
    if (repetitions === 1) {
      intervalDays = 1
    } else if (repetitions === 2) {
      intervalDays = 3
    } else {
      intervalDays = Math.max(
        prev.intervalDays + 1,
        Math.round(prev.intervalDays * easeFactor),
      )
    }
  } else {
    // easy
    repetitions = prev.repetitions + 1
    easeFactor = Number((easeFactor + 0.15).toFixed(2))
    if (repetitions === 1) {
      intervalDays = 4
    } else if (repetitions === 2) {
      intervalDays = 6
    } else {
      intervalDays = Math.max(
        prev.intervalDays + 2,
        Math.round(prev.intervalDays * easeFactor * 1.3),
      )
    }
  }

  return {
    intervalDays,
    easeFactor,
    repetitions,
    nextReviewAt: now + intervalDays * ONE_DAY_MS,
    lastReviewedAt: now,
    lastRating: rating,
  }
}

/**
 * Détermine si une fiche est due pour réactivation à l'instant `now`.
 * Pour les anciennes fiches sans `spacedRepetition`, on les considère dues
 * si elles ont plus de 24h depuis leur création.
 */
export function isDueForReview(
  session: ExplorationSession,
  now = Date.now(),
): boolean {
  const sr = session.cognitiveJourney?.spacedRepetition
  if (sr) {
    return sr.nextReviewAt <= now
  }
  const createdMs = Date.parse(session.createdAt)
  if (!Number.isNaN(createdMs)) {
    return now - createdMs >= ONE_DAY_MS
  }
  return false
}

export function getDueSessions<T extends ExplorationSession>(
  sessions: T[],
  now = Date.now(),
): T[] {
  return sessions
    .filter((s) => isDueForReview(s, now))
    .sort((a, b) => {
      const aNext = a.cognitiveJourney?.spacedRepetition?.nextReviewAt ?? 0
      const bNext = b.cognitiveJourney?.spacedRepetition?.nextReviewAt ?? 0
      return aNext - bNext
    })
}

export function formatNextReviewLabel(
  nextReviewAt: number | undefined,
  now = Date.now(),
): string {
  if (!nextReviewAt) return 'À planifier'
  const diffMs = nextReviewAt - now
  if (diffMs <= 0) return 'À réactiver maintenant'
  const diffDays = Math.ceil(diffMs / ONE_DAY_MS)
  if (diffDays === 1) return 'Demain'
  if (diffDays < 30) return `Dans ${diffDays} j`
  const months = Math.round(diffDays / 30)
  return `Dans ${months} mois`
}

/**
 * Calcule les libellés d'intervalles prévisionnels pour les 4 boutons SM-2.
 */
export function previewNextIntervals(
  state: SpacedRepetitionState | undefined,
  now = Date.now(),
): Record<ReviewRating, string> {
  const ratings: ReviewRating[] = ['again', 'hard', 'good', 'easy']
  const result = {} as Record<ReviewRating, string>
  for (const r of ratings) {
    const next = computeNextReview(state, r, now)
    result[r] = `J+${next.intervalDays}`
  }
  return result
}

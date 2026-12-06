import type {
  AtelierRecallFeedback,
  AtelierRecallState,
  CognitiveJourney,
  CognitiveStep,
  DemonstrationChallenge,
  ExplorationSession,
  FeynmanOralState,
  FeynmanOralVerdict,
  ModelingStepBlock,
  ModelingStepCheckpoint,
  PretestState,
  ProfessorIntermediateStep,
  ProfessorQuestionItem,
  SavedLibraryItem,
  ScienceDomainId,
  SessionMessage,
  SourceDocumentMeta,
} from '../engine/sessionTypes'

import {
  computeNextReview,
  initSpacedRepetition,
  type ReviewRating,
  type SpacedRepetitionState,
} from '../engine/spacedRepetition'

const LIBRARY_STORAGE_KEY = 'tafakkur_library_v1'
const VALID_RATINGS = new Set<ReviewRating>(['again', 'hard', 'good', 'easy'])

const VALID_DOMAINS = new Set<string>([
  'energetique',
  'electricite',
  'fluides',
  'cosmologie',
  'biologie',
  'maths',
  'libre',
])

export interface LibraryBackupPayload {
  version: 1
  exportedAt: string
  items: SavedLibraryItem[]
}

export interface LibraryImportResult {
  ok: boolean
  added: number
  updated: number
  total: number
  items?: SavedLibraryItem[]
  error?: string
}

function sortByNewest(items: SavedLibraryItem[]): SavedLibraryItem[] {
  return [...items].sort((a, b) => {
    const timeA = Date.parse(a.savedAt || a.createdAt) || 0
    const timeB = Date.parse(b.savedAt || b.createdAt) || 0
    return timeB - timeA
  })
}

function normalizeLibraryItem(raw: unknown): SavedLibraryItem | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>

  if (
    typeof record.id !== 'string' ||
    !record.id.trim() ||
    typeof record.title !== 'string' ||
    !record.title.trim() ||
    typeof record.phenomenonMarkdown !== 'string'
  ) {
    return null
  }

  const rawChallenge = record.challenge as Record<string, unknown> | undefined
  if (!rawChallenge || typeof rawChallenge !== 'object') {
    return null
  }

  const challenge: DemonstrationChallenge = {
    title:
      typeof rawChallenge.title === 'string' && rawChallenge.title.trim()
        ? rawChallenge.title.trim()
        : 'Défi de démonstration',
    statementMarkdown:
      typeof rawChallenge.statementMarkdown === 'string'
        ? rawChallenge.statementMarkdown
        : '',
    hintMarkdown:
      typeof rawChallenge.hintMarkdown === 'string'
        ? rawChallenge.hintMarkdown
        : '',
    fullSolutionMarkdown:
      typeof rawChallenge.fullSolutionMarkdown === 'string'
        ? rawChallenge.fullSolutionMarkdown
        : '',
    toolsNeeded: Array.isArray(rawChallenge.toolsNeeded)
      ? rawChallenge.toolsNeeded.filter(
          (item): item is string => typeof item === 'string' && item.trim().length > 0,
        )
      : [],
  }

  const messages: SessionMessage[] = Array.isArray(record.messages)
    ? record.messages
        .filter(
          (entry): entry is SessionMessage =>
            Boolean(entry) &&
            typeof entry === 'object' &&
            ((entry as Record<string, unknown>).role === 'user' ||
              (entry as Record<string, unknown>).role === 'model') &&
            typeof (entry as Record<string, unknown>).text === 'string',
        )
        .map((entry) => ({
          role: entry.role,
          text: entry.text,
        }))
    : []

  const domain: ScienceDomainId | 'libre' =
    typeof record.domain === 'string' && VALID_DOMAINS.has(record.domain)
      ? (record.domain as ScienceDomainId | 'libre')
      : 'libre'

  const pretestQuestion =
    typeof record.pretestQuestion === 'string' && record.pretestQuestion.trim()
      ? record.pretestQuestion.trim()
      : undefined

  const pretestHints = Array.isArray(record.pretestHints)
    ? record.pretestHints
        .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
        .map((h) => h.trim())
    : undefined

  const modelingSteps: ModelingStepBlock[] | undefined = Array.isArray(
    record.modelingSteps,
  )
    ? record.modelingSteps
        .filter(
          (step): step is ModelingStepBlock =>
            Boolean(step) &&
            typeof step === 'object' &&
            typeof (step as Record<string, unknown>).title === 'string' &&
            typeof (step as Record<string, unknown>).markdown === 'string' &&
            ((step as Record<string, unknown>).markdown as string).trim().length > 0,
        )
        .map((step) => {
          const rawCp = (step as unknown as Record<string, unknown>).checkpoint
          let checkpoint: ModelingStepCheckpoint | undefined
          if (rawCp && typeof rawCp === 'object') {
            const cp = rawCp as Record<string, unknown>
            if (typeof cp.question === 'string' && cp.question.trim()) {
              checkpoint = {
                question: cp.question.trim(),
                hint: typeof cp.hint === 'string' ? cp.hint.trim() : '',
                expectedIdea:
                  typeof cp.expectedIdea === 'string' ? cp.expectedIdea.trim() : '',
              }
            }
          }
          return {
            title: step.title.trim(),
            markdown: step.markdown.trim(),
            checkpoint,
          }
        })
    : undefined

  const visualChallenge =
    typeof record.visualChallenge === 'string' && record.visualChallenge.trim()
      ? record.visualChallenge.trim()
      : undefined

  const VALID_SOURCE_KINDS = new Set(['text', 'pdf', 'image', 'atelier'])
  const sourceDocuments: SourceDocumentMeta[] | undefined = Array.isArray(
    record.sourceDocuments,
  )
    ? record.sourceDocuments
        .filter(
          (doc): doc is Record<string, unknown> =>
            Boolean(doc) &&
            typeof doc === 'object' &&
            typeof (doc as Record<string, unknown>).id === 'string' &&
            typeof (doc as Record<string, unknown>).name === 'string' &&
            VALID_SOURCE_KINDS.has(
              String((doc as Record<string, unknown>).kind),
            ),
        )
        .map((doc) => ({
          id: String(doc.id).trim(),
          name: String(doc.name).trim(),
          kind: doc.kind as SourceDocumentMeta['kind'],
          pageRange:
            typeof doc.pageRange === 'string' && doc.pageRange.trim()
              ? doc.pageRange.trim()
              : undefined,
          mode:
            doc.mode === 'text-eco' || doc.mode === 'vision'
              ? doc.mode
              : undefined,
        }))
    : undefined

  const sourceDigest =
    typeof record.sourceDigest === 'string' && record.sourceDigest.trim()
      ? record.sourceDigest.trim()
      : undefined

  const VALID_ATTEMPT_STATUS = new Set(['none', 'partial', 'correct', 'to_fix'])
  const professorQuestions: ProfessorQuestionItem[] | undefined = Array.isArray(
    record.professorQuestions,
  )
    ? record.professorQuestions
        .filter(
          (q): q is Record<string, unknown> =>
            Boolean(q) &&
            typeof q === 'object' &&
            typeof (q as Record<string, unknown>).originalQuestion === 'string' &&
            ((q as Record<string, unknown>).originalQuestion as string).trim().length >
              0,
        )
        .map((q, idx) => {
          const rawSteps = Array.isArray(q.intermediateSteps)
            ? q.intermediateSteps
            : []
          const intermediateSteps: ProfessorIntermediateStep[] = rawSteps
            .filter(
              (st): st is Record<string, unknown> =>
                Boolean(st) &&
                typeof st === 'object' &&
                typeof (st as Record<string, unknown>).question === 'string' &&
                ((st as Record<string, unknown>).question as string).trim().length >
                  0,
            )
            .map((st) => ({
              question: String(st.question).trim(),
              hint: typeof st.hint === 'string' ? st.hint.trim() : '',
              keyIdea: typeof st.keyIdea === 'string' ? st.keyIdea.trim() : '',
            }))

          return {
            id:
              typeof q.id === 'string' && q.id.trim()
                ? q.id.trim()
                : `pq-${idx + 1}`,
            originalQuestion: String(q.originalQuestion).trim(),
            userAttemptStatus:
              typeof q.userAttemptStatus === 'string' &&
              VALID_ATTEMPT_STATUS.has(q.userAttemptStatus)
                ? (q.userAttemptStatus as ProfessorQuestionItem['userAttemptStatus'])
                : undefined,
            intermediateSteps,
          }
        })
    : undefined

  let cognitiveJourney: CognitiveJourney | undefined
  if (record.cognitiveJourney && typeof record.cognitiveJourney === 'object') {
    const cj = record.cognitiveJourney as Record<string, unknown>
    const rawStep = typeof cj.currentStep === 'number' ? cj.currentStep : 1
    const currentStep: CognitiveStep =
      rawStep === 1 || rawStep === 2 || rawStep === 3 || rawStep === 4 || rawStep === 5
        ? rawStep
        : 1
    const completedSteps = Array.isArray(cj.completedSteps)
      ? cj.completedSteps.filter(
          (s): s is number => typeof s === 'number' && s >= 1 && s <= 5,
        )
      : []

    let pretest: PretestState | undefined
    if (cj.pretest && typeof cj.pretest === 'object') {
      const pt = cj.pretest as Record<string, unknown>
      if (typeof pt.question === 'string' && pt.question.trim()) {
        pretest = {
          question: pt.question.trim(),
          hints: Array.isArray(pt.hints)
            ? pt.hints.filter(
                (h): h is string => typeof h === 'string' && h.trim().length > 0,
              )
            : undefined,
          userAttempt: typeof pt.userAttempt === 'string' ? pt.userAttempt : '',
          feedback: typeof pt.feedback === 'string' ? pt.feedback : '',
          completedAt:
            typeof pt.completedAt === 'number' ? pt.completedAt : undefined,
        }
      }
    }

    let atelierRecall: AtelierRecallState | undefined
    if (cj.atelierRecall && typeof cj.atelierRecall === 'object') {
      const ar = cj.atelierRecall as Record<string, unknown>
      const bestScore =
        typeof ar.bestScore === 'number'
          ? Math.max(0, Math.min(100, Math.round(ar.bestScore)))
          : 0
      const attempts =
        typeof ar.attempts === 'number' && ar.attempts >= 0
          ? Math.round(ar.attempts)
          : 0

      let lastFeedback: AtelierRecallFeedback | undefined
      if (ar.lastFeedback && typeof ar.lastFeedback === 'object') {
        const lf = ar.lastFeedback as Record<string, unknown>
        lastFeedback = {
          score:
            typeof lf.score === 'number'
              ? Math.max(0, Math.min(100, Math.round(lf.score)))
              : bestScore,
          validatedPoints: Array.isArray(lf.validatedPoints)
            ? lf.validatedPoints.filter(
                (p): p is string => typeof p === 'string' && p.trim().length > 0,
              )
            : [],
          missingPoints: Array.isArray(lf.missingPoints)
            ? lf.missingPoints.filter(
                (p): p is string => typeof p === 'string' && p.trim().length > 0,
              )
            : [],
          targetedHint:
            typeof lf.targetedHint === 'string' ? lf.targetedHint.trim() : '',
        }
      }

      atelierRecall = {
        bestScore,
        attempts,
        lastFeedback,
        completedAt:
          typeof ar.completedAt === 'number' ? ar.completedAt : undefined,
      }
    }

    let feynmanOral: FeynmanOralState | undefined
    if (cj.feynmanOral && typeof cj.feynmanOral === 'object') {
      const fo = cj.feynmanOral as Record<string, unknown>
      const bestScore =
        typeof fo.bestScore === 'number'
          ? Math.max(0, Math.min(100, Math.round(fo.bestScore)))
          : 0
      const attempts =
        typeof fo.attempts === 'number' && fo.attempts >= 0
          ? Math.round(fo.attempts)
          : 0

      let lastVerdict: FeynmanOralVerdict | undefined
      if (fo.lastVerdict && typeof fo.lastVerdict === 'object') {
        const lv = fo.lastVerdict as Record<string, unknown>
        lastVerdict = {
          score:
            typeof lv.score === 'number'
              ? Math.max(0, Math.min(100, Math.round(lv.score)))
              : bestScore,
          clarityStrengths: Array.isArray(lv.clarityStrengths)
            ? lv.clarityStrengths.filter(
                (p): p is string => typeof p === 'string' && p.trim().length > 0,
              )
            : [],
          jargonOrGaps: Array.isArray(lv.jargonOrGaps)
            ? lv.jargonOrGaps.filter(
                (p): p is string => typeof p === 'string' && p.trim().length > 0,
              )
            : [],
          keyTakeaway:
            typeof lv.keyTakeaway === 'string' ? lv.keyTakeaway.trim() : '',
        }
      }

      feynmanOral = {
        bestScore,
        attempts,
        lastVerdict,
        completedAt:
          typeof fo.completedAt === 'number' ? fo.completedAt : undefined,
      }
    }

    let spacedRepetition: SpacedRepetitionState | undefined
    if (cj.spacedRepetition && typeof cj.spacedRepetition === 'object') {
      const sr = cj.spacedRepetition as Record<string, unknown>
      if (
        typeof sr.intervalDays === 'number' &&
        typeof sr.easeFactor === 'number' &&
        typeof sr.repetitions === 'number' &&
        typeof sr.nextReviewAt === 'number'
      ) {
        spacedRepetition = {
          intervalDays: Math.max(1, Math.round(sr.intervalDays)),
          easeFactor: Math.max(1.3, Number(sr.easeFactor.toFixed(2))),
          repetitions: Math.max(0, Math.round(sr.repetitions)),
          nextReviewAt: sr.nextReviewAt,
          lastReviewedAt:
            typeof sr.lastReviewedAt === 'number' ? sr.lastReviewedAt : undefined,
          lastRating:
            typeof sr.lastRating === 'string' &&
            VALID_RATINGS.has(sr.lastRating as ReviewRating)
              ? (sr.lastRating as ReviewRating)
              : undefined,
        }
      }
    }

    cognitiveJourney = {
      currentStep,
      completedSteps,
      pretest,
      atelierRecall,
      feynmanOral,
      spacedRepetition,
      linkedNotebookId:
        typeof cj.linkedNotebookId === 'string' && cj.linkedNotebookId.trim()
          ? cj.linkedNotebookId.trim()
          : undefined,
      linkedPageId:
        typeof cj.linkedPageId === 'string' && cj.linkedPageId.trim()
          ? cj.linkedPageId.trim()
          : undefined,
      masteryScore:
        typeof cj.masteryScore === 'number'
          ? Math.max(0, Math.min(100, cj.masteryScore))
          : undefined,
    }
  }

  const nowIso = new Date().toISOString()

  return {
    id: record.id.trim(),
    createdAt:
      typeof record.createdAt === 'string' && record.createdAt.trim()
        ? record.createdAt
        : nowIso,
    savedAt:
      typeof record.savedAt === 'string' && record.savedAt.trim()
        ? record.savedAt
        : typeof record.createdAt === 'string' && record.createdAt.trim()
          ? record.createdAt
          : nowIso,
    domain,
    title: record.title.trim(),
    phenomenonMarkdown: record.phenomenonMarkdown,
    contemplationMarkdown:
      typeof record.contemplationMarkdown === 'string'
        ? record.contemplationMarkdown
        : '',
    challenge,
    messages,
    modelUsed:
      typeof record.modelUsed === 'string' && record.modelUsed.trim()
        ? record.modelUsed.trim()
        : undefined,
    pretestQuestion,
    pretestHints: pretestHints && pretestHints.length > 0 ? pretestHints : undefined,
    modelingSteps:
      modelingSteps && modelingSteps.length > 0 ? modelingSteps : undefined,
    visualChallenge,
    sourceDocuments:
      sourceDocuments && sourceDocuments.length > 0 ? sourceDocuments : undefined,
    sourceDigest,
    professorQuestions:
      professorQuestions && professorQuestions.length > 0
        ? professorQuestions
        : undefined,
    cognitiveJourney,
    personalNotes:
      typeof record.personalNotes === 'string' ? record.personalNotes : undefined,
  }
}

function writeLibraryItems(items: SavedLibraryItem[]): SavedLibraryItem[] {
  const sorted = sortByNewest(items)
  try {
    window.localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(sorted))
  } catch {
    // Ignore storage quota / private-mode errors
  }
  return sorted
}

export function getLibraryItems(): SavedLibraryItem[] {
  try {
    const raw = window.localStorage.getItem(LIBRARY_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []

    const validItems: SavedLibraryItem[] = []
    for (const entry of parsed) {
      const normalized = normalizeLibraryItem(entry)
      if (normalized) {
        validItems.push(normalized)
      }
    }
    return sortByNewest(validItems)
  } catch {
    return []
  }
}

export function saveSessionToLibrary(
  session: ExplorationSession,
  personalNotes?: string,
): SavedLibraryItem[] {
  const existing = getLibraryItems()
  const existingItem = existing.find((item) => item.id === session.id)
  const rest = existing.filter((item) => item.id !== session.id)

  const mergedJourney: CognitiveJourney = {
    currentStep: session.cognitiveJourney?.currentStep ?? existingItem?.cognitiveJourney?.currentStep ?? 1,
    completedSteps:
      session.cognitiveJourney?.completedSteps ??
      existingItem?.cognitiveJourney?.completedSteps ??
      [],
    pretest: session.cognitiveJourney?.pretest ?? existingItem?.cognitiveJourney?.pretest,
    atelierRecall:
      session.cognitiveJourney?.atelierRecall ??
      existingItem?.cognitiveJourney?.atelierRecall,
    feynmanOral:
      session.cognitiveJourney?.feynmanOral ??
      existingItem?.cognitiveJourney?.feynmanOral,
    spacedRepetition:
      session.cognitiveJourney?.spacedRepetition ??
      existingItem?.cognitiveJourney?.spacedRepetition ??
      initSpacedRepetition(),
    linkedNotebookId:
      session.cognitiveJourney?.linkedNotebookId ??
      existingItem?.cognitiveJourney?.linkedNotebookId,
    linkedPageId:
      session.cognitiveJourney?.linkedPageId ??
      existingItem?.cognitiveJourney?.linkedPageId,
    masteryScore:
      session.cognitiveJourney?.masteryScore ??
      existingItem?.cognitiveJourney?.masteryScore,
  }

  const savedItem: SavedLibraryItem = {
    ...session,
    cognitiveJourney: mergedJourney,
    savedAt: new Date().toISOString(),
    personalNotes:
      personalNotes !== undefined ? personalNotes : existingItem?.personalNotes,
  }

  return writeLibraryItems([savedItem, ...rest])
}

/**
 * Enregistre une révision SM-2 sur une fiche sauvegardée.
 * Pour 'hard', 'good' ou 'easy', valide l'Étape 5 (Ancrage) et met à jour masteryScore.
 */
export function recordSpacedReview(
  id: string,
  rating: ReviewRating,
  now = Date.now(),
): SavedLibraryItem[] {
  const existing = getLibraryItems()
  const next = existing.map((item) => {
    if (item.id !== id) return item
    const prevJourney: CognitiveJourney = item.cognitiveJourney ?? {
      currentStep: 1,
      completedSteps: [],
      masteryScore: 0,
    }
    const nextSr = computeNextReview(prevJourney.spacedRepetition, rating, now)
    const validatedAnchor = rating !== 'again'
    const nextCompleted = validatedAnchor
      ? Array.from(new Set([...prevJourney.completedSteps, 5]))
      : prevJourney.completedSteps
    const allFiveDone = [1, 2, 3, 4, 5].every((step) => nextCompleted.includes(step))
    const nextMastery = validatedAnchor
      ? allFiveDone
        ? 100
        : Math.max(prevJourney.masteryScore ?? 0, Math.min(100, nextCompleted.length * 20))
      : prevJourney.masteryScore ?? 0

    return {
      ...item,
      cognitiveJourney: {
        ...prevJourney,
        currentStep: validatedAnchor ? (5 as CognitiveStep) : prevJourney.currentStep,
        completedSteps: nextCompleted,
        spacedRepetition: nextSr,
        masteryScore: nextMastery,
      },
    }
  })
  return writeLibraryItems(next)
}

export function updateItemNotes(
  id: string,
  personalNotes: string,
): SavedLibraryItem[] {
  const existing = getLibraryItems()
  const next = existing.map((item) =>
    item.id === id ? { ...item, personalNotes } : item,
  )
  return writeLibraryItems(next)
}

export function deleteLibraryItem(id: string): SavedLibraryItem[] {
  const existing = getLibraryItems()
  const next = existing.filter((item) => item.id !== id)
  return writeLibraryItems(next)
}

export function isSessionSaved(id: string): boolean {
  return getLibraryItems().some((item) => item.id === id)
}

export function exportLibraryToJson(): void {
  const items = getLibraryItems()
  const now = new Date()
  const payload: LibraryBackupPayload = {
    version: 1,
    exportedAt: now.toISOString(),
    items,
  }

  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const fileName = `tafakkur-lab-backup-${yyyy}-${mm}-${dd}.json`

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)

  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function importLibraryFromJson(jsonText: string): LibraryImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return {
      ok: false,
      added: 0,
      updated: 0,
      total: 0,
      error: 'Le fichier sélectionné ne contient pas un JSON valide.',
    }
  }

  let rawItems: unknown[] | null = null

  if (Array.isArray(parsed)) {
    rawItems = parsed
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as Record<string, unknown>).items)
  ) {
    rawItems = (parsed as Record<string, unknown>).items as unknown[]
  }

  if (!rawItems) {
    return {
      ok: false,
      added: 0,
      updated: 0,
      total: 0,
      error:
        'Format de sauvegarde non reconnu (tableau "items" manquant dans le JSON).',
    }
  }

  const validIncoming: SavedLibraryItem[] = []
  for (const entry of rawItems) {
    const normalized = normalizeLibraryItem(entry)
    if (normalized) {
      validIncoming.push(normalized)
    }
  }

  if (rawItems.length > 0 && validIncoming.length === 0) {
    return {
      ok: false,
      added: 0,
      updated: 0,
      total: 0,
      error: 'Aucune fiche Tafakkur Lab valide n’a été trouvée dans ce fichier.',
    }
  }

  const currentItems = getLibraryItems()
  const mergedMap = new Map<string, SavedLibraryItem>()
  for (const item of currentItems) {
    mergedMap.set(item.id, item)
  }

  let added = 0
  let updated = 0

  for (const incoming of validIncoming) {
    const previous = mergedMap.get(incoming.id)
    if (previous) {
      mergedMap.set(incoming.id, {
        ...incoming,
        personalNotes:
          incoming.personalNotes !== undefined
            ? incoming.personalNotes
            : previous.personalNotes,
      })
      updated += 1
    } else {
      mergedMap.set(incoming.id, incoming)
      added += 1
    }
  }

  const mergedItems = writeLibraryItems(Array.from(mergedMap.values()))

  return {
    ok: true,
    added,
    updated,
    total: mergedItems.length,
    items: mergedItems,
  }
}

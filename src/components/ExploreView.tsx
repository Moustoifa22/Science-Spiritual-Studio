import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  BookMarked,
  Brain,
  CheckCircle2,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  FlaskConical,
  GraduationCap,
  Lightbulb,
  Loader2,
  Lock,
  MessageSquare,
  PenTool,
  Send,
  Settings,
  Shuffle,
  Sparkles,
  Unlock,
  Wrench,
} from 'lucide-react'
import { useLiveMentor } from '../context/LiveMentorContext'
import { MENTOR_SYSTEM_PROMPT } from '../data/mentorPrompt'
import {
  getDomainMeta,
  SCIENCE_DOMAINS,
  STARTER_TOPICS,
} from '../data/scienceTopics'
import type {
  CognitiveJourney,
  CognitiveStep,
  ExplorationSession,
  ScienceDomainId,
  ScienceTopic,
  SessionMessage,
} from '../engine/sessionTypes'
import {
  callGeminiChat,
  evaluateCheckpointAnswer,
  evaluatePretestIntuition,
  generateExplorationSession,
} from '../services/geminiService'
import type { CourseSourcePayload } from '../services/courseSourceService'
import {
  isSessionSaved,
  saveSessionToLibrary,
} from '../services/libraryService'
import { CognitiveProgressBar } from './CognitiveProgressBar'
import { CourseSourcePicker } from './CourseSourcePicker'
import { MathMarkdown } from './MathMarkdown'

export interface ExploreViewProps {
  activeSession: ExplorationSession | null
  onSessionChange: (session: ExplorationSession | null) => void
  hasApiKey: boolean
  onOpenSettings: () => void
  onOpenInAtelier: (
    session: ExplorationSession,
    options?: { blankSheet?: boolean; focusQuestion?: string },
  ) => void
  onLibraryChanged?: () => void
}

const QUICK_MENTOR_PROMPTS = [
  'Donne une analogie concrète',
  'Explique cette formule étape par étape',
  "Quel lien avec l'énergétique ?",
] as const

const SURPRISE_SEEDS: readonly { domain: ScienceDomainId; label: string }[] = [
  { domain: 'energetique', label: 'thermodynamique, chaleur ou rendement énergétique' },
  { domain: 'electricite', label: 'électricité, magnétisme ou ondes' },
  { domain: 'fluides', label: 'mécanique des fluides dans la nature ou l’ingénierie' },
  { domain: 'cosmologie', label: 'astrophysique, optique ou rayonnement cosmique' },
  { domain: 'biologie', label: 'biomimétisme ou physique du vivant' },
  { domain: 'maths', label: 'mathématiques appliquées et optimisation dans la nature' },
]

function buildSessionChatSystemInstruction(session: ExplorationSession): string {
  return `${MENTOR_SYSTEM_PROMPT}

Contexte de la session d'exploration en cours :
- Titre : ${session.title}
${session.sourceDigest ? `- Digest exact du cours fourni (notations & données) :\n${session.sourceDigest}\n` : ''}- Synthèse scientifique présentée à l'utilisateur :
${session.phenomenonMarkdown}

- Contemplation présentée :
${session.contemplationMarkdown}

- Défi de démonstration actif (${session.challenge.title}) :
${session.challenge.statementMarkdown}

Règle pour cette discussion socratique :
Réponds directement à la question de l'utilisateur en t'appuyant sur ce contexte. Si la question concerne le défi, guide-le pas à pas avec une question ou un indice intermédiaire avant de donner la réponse finale (sauf s'il demande explicitement la solution complète).`
}

export function ExploreView({
  activeSession,
  onSessionChange,
  hasApiKey,
  onOpenSettings,
  onOpenInAtelier,
  onLibraryChanged,
}: ExploreViewProps) {
  const { openFeynmanChallenge } = useLiveMentor()
  const [customPrompt, setCustomPrompt] = useState('')
  const [courseSources, setCourseSources] = useState<CourseSourcePayload[]>([])
  const [selectedDomain, setSelectedDomain] = useState<ScienceDomainId | 'all'>('all')
  const [isGenerating, setIsGenerating] = useState(false)
  const [generatingLabel, setGeneratingLabel] = useState<string | null>(null)
  const [generationError, setGenerationError] = useState<string | null>(null)

  // Sprint 15 — Checkpoints intermédiaires (0 token + vérif IA lite optionnelle)
  const [cpDrafts, setCpDrafts] = useState<Record<number, string>>({})
  const [cpShowHint, setCpShowHint] = useState<Record<number, boolean>>({})
  const [cpShowIdea, setCpShowIdea] = useState<Record<number, boolean>>({})
  const [cpAiFeedback, setCpAiFeedback] = useState<Record<number, string>>({})
  const [cpCheckingIdx, setCpCheckingIdx] = useState<number | null>(null)

  // Sprint 15 — Questions du prof & étapes intermédiaires (0 token)
  const [pqRevealedSteps, setPqRevealedSteps] = useState<Record<string, number>>({})
  const [pqShowHintKey, setPqShowHintKey] = useState<Record<string, boolean>>({})
  const [pqShowIdeaKey, setPqShowIdeaKey] = useState<Record<string, boolean>>({})

  // Session UI toggles
  const [showHint, setShowHint] = useState(false)
  const [showSolution, setShowSolution] = useState(false)
  const [isSaved, setIsSaved] = useState(false)
  const [savedMessageCount, setSavedMessageCount] = useState(0)

  // Sprint 11 — Pilier 1 : Pré-test & Dévoilement progressif
  const [pretestInput, setPretestInput] = useState('')
  const [isEvaluatingPretest, setIsEvaluatingPretest] = useState(false)
  const [pretestError, setPretestError] = useState<string | null>(null)
  const [showPretestHints, setShowPretestHints] = useState(false)
  const [revealedModelingCount, setRevealedModelingCount] = useState(1)
  const [showAllModeling, setShowAllModeling] = useState(false)

  // Socratic chat state
  const [chatInput, setChatInput] = useState('')
  const [isSendingChat, setIsSendingChat] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  // Reset progressive reveals and check saved state when switching sessions
  useEffect(() => {
    setShowHint(false)
    setShowSolution(false)
    setChatInput('')
    setChatError(null)
    setPretestError(null)
    setShowPretestHints(false)
    setCpDrafts({})
    setCpShowHint({})
    setCpShowIdea({})
    setCpAiFeedback({})
    setCpCheckingIdx(null)
    setPqRevealedSteps({})
    setPqShowHintKey({})
    setPqShowIdeaKey({})
    if (activeSession) {
      const alreadySaved = isSessionSaved(activeSession.id)
      setIsSaved(alreadySaved)
      setSavedMessageCount(alreadySaved ? activeSession.messages.length : 0)
      setPretestInput(activeSession.cognitiveJourney?.pretest?.userAttempt ?? '')
      const stepsLen = activeSession.modelingSteps?.length ?? 0
      const step2Done = Boolean(
        activeSession.cognitiveJourney?.completedSteps.includes(2),
      )
      setRevealedModelingCount(step2Done && stepsLen > 0 ? stepsLen : 1)
      setShowAllModeling(step2Done)
    } else {
      setIsSaved(false)
      setSavedMessageCount(0)
      setPretestInput('')
      setRevealedModelingCount(1)
      setShowAllModeling(false)
    }
  }, [activeSession?.id])

  const updateCognitiveJourney = (
    updater: (prev: CognitiveJourney) => CognitiveJourney,
  ) => {
    if (!activeSession) return
    const base: CognitiveJourney = activeSession.cognitiveJourney ?? {
      currentStep: activeSession.pretestQuestion ? 1 : 2,
      completedSteps: [],
      pretest: activeSession.pretestQuestion
        ? {
            question: activeSession.pretestQuestion,
            hints: activeSession.pretestHints,
            userAttempt: '',
            feedback: '',
          }
        : undefined,
      masteryScore: 0,
    }
    const nextJourney = updater(base)
    const updatedSession: ExplorationSession = {
      ...activeSession,
      cognitiveJourney: nextJourney,
    }
    onSessionChange(updatedSession)
    if (isSaved) {
      saveSessionToLibrary(updatedSession)
      onLibraryChanged?.()
    }
  }

  const handleSubmitPretest = async () => {
    if (!activeSession || isEvaluatingPretest) return
    const question =
      activeSession.pretestQuestion ||
      activeSession.cognitiveJourney?.pretest?.question ||
      ''
    const trimmed = pretestInput.trim()
    if (!trimmed) {
      setPretestError('Écris au moins une phrase sur ton intuition avant de valider.')
      return
    }

    setPretestError(null)
    setIsEvaluatingPretest(true)
    try {
      const res = await evaluatePretestIntuition({
        topicTitle: activeSession.title,
        pretestQuestion: question,
        userAttempt: trimmed,
        phenomenonContext: activeSession.phenomenonMarkdown,
      })

      if (!res.ok || !res.text) {
        setPretestError(
          res.error || 'Impossible d’évaluer ton intuition pour le moment.',
        )
        return
      }

      const feedbackText = res.text
      updateCognitiveJourney((prev) => {
        const completed = Array.from(new Set([...prev.completedSteps, 1]))
        const nextStep = Math.max(prev.currentStep, 2) as CognitiveStep
        return {
          ...prev,
          currentStep: nextStep,
          completedSteps: completed,
          masteryScore: Math.max(prev.masteryScore ?? 0, 20),
          pretest: {
            question,
            hints: activeSession.pretestHints ?? prev.pretest?.hints,
            userAttempt: trimmed,
            feedback: feedbackText,
            completedAt: Date.now(),
          },
        }
      })
    } finally {
      setIsEvaluatingPretest(false)
    }
  }

  const handleUnlockPretestFallback = () => {
    if (!activeSession) return
    const hints =
      activeSession.pretestHints ??
      activeSession.cognitiveJourney?.pretest?.hints ??
      []
    if (hints.length > 0 && !showPretestHints) {
      setShowPretestHints(true)
      return
    }
    const question =
      activeSession.pretestQuestion ||
      activeSession.cognitiveJourney?.pretest?.question ||
      ''
    updateCognitiveJourney((prev) => {
      const completed = Array.from(new Set([...prev.completedSteps, 1]))
      const nextStep = Math.max(prev.currentStep, 2) as CognitiveStep
      return {
        ...prev,
        currentStep: nextStep,
        completedSteps: completed,
        masteryScore: Math.max(prev.masteryScore ?? 0, 10),
        pretest: {
          question,
          hints: hints.length > 0 ? hints : undefined,
          userAttempt: pretestInput.trim() || '(Débloqué sans réponse)',
          feedback:
            prev.pretest?.feedback ||
            'Cours débloqué ! Parcours les 3 blocs de modélisation ci-dessous pour bâtir ton intuition physique, puis teste-la dans l’Atelier.',
          completedAt: Date.now(),
        },
      }
    })
  }

  const handleAdvanceModelingStep = () => {
    const total = activeSession?.modelingSteps?.length ?? 0
    if (total === 0) return
    const nextCount = Math.min(total, revealedModelingCount + 1)
    setRevealedModelingCount(nextCount)
    if (nextCount >= total) {
      updateCognitiveJourney((prev) => ({
        ...prev,
        currentStep: Math.max(prev.currentStep, 3) as CognitiveStep,
        completedSteps: Array.from(new Set([...prev.completedSteps, 2])),
        masteryScore: Math.max(prev.masteryScore ?? 0, 40),
      }))
    }
  }

  const handleToggleShowAllModeling = () => {
    const next = !showAllModeling
    setShowAllModeling(next)
    if (next && activeSession?.modelingSteps?.length) {
      setRevealedModelingCount(activeSession.modelingSteps.length)
      updateCognitiveJourney((prev) => ({
        ...prev,
        currentStep: Math.max(prev.currentStep, 3) as CognitiveStep,
        completedSteps: Array.from(new Set([...prev.completedSteps, 2])),
        masteryScore: Math.max(prev.masteryScore ?? 0, 40),
      }))
    }
  }

  const handleSaveToLibrary = () => {
    if (!activeSession) return
    saveSessionToLibrary(activeSession)
    setIsSaved(true)
    setSavedMessageCount(activeSession.messages.length)
    onLibraryChanged?.()
  }

  const filteredTopics =
    selectedDomain === 'all'
      ? STARTER_TOPICS
      : STARTER_TOPICS.filter((topic) => topic.domain === selectedDomain)

  const launchExploration = async (
    topicPrompt: string,
    domain: ScienceDomainId | 'libre',
    displayLabel: string,
    sources: CourseSourcePayload[] = [],
  ) => {
    setGenerationError(null)
    setIsGenerating(true)
    setGeneratingLabel(displayLabel)
    try {
      const result = await generateExplorationSession({
        topicPrompt,
        domain,
        sources,
      })

      if (!result.ok || !result.session) {
        setGenerationError(result.error || 'Impossible de générer cette session.')
        return
      }

      onSessionChange(result.session)
      setCustomPrompt('')
      setCourseSources([])
    } finally {
      setIsGenerating(false)
      setGeneratingLabel(null)
    }
  }

  const handleCustomSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = customPrompt.trim()
    if ((!trimmed && courseSources.length === 0) || isGenerating) return
    const domain: ScienceDomainId | 'libre' =
      selectedDomain === 'all' ? 'libre' : selectedDomain
    const label =
      trimmed ||
      `Analyse du cours (${courseSources.map((s) => s.name).join(', ')})`
    void launchExploration(trimmed, domain, label, courseSources)
  }

  const handleCheckCheckpointAi = async (
    idx: number,
    question: string,
    expectedIdea: string,
  ) => {
    if (!activeSession || cpCheckingIdx !== null) return
    const userAnswer = (cpDrafts[idx] ?? '').trim()
    if (!userAnswer) return
    setCpCheckingIdx(idx)
    try {
      const res = await evaluateCheckpointAnswer({
        conceptTitle: activeSession.title,
        question,
        expectedIdea,
        userAnswer,
      })
      if (res.ok && res.text) {
        setCpAiFeedback((prev) => ({ ...prev, [idx]: res.text ?? '' }))
      } else {
        setCpAiFeedback((prev) => ({
          ...prev,
          [idx]: res.error || 'Impossible de vérifier pour le moment.',
        }))
      }
    } finally {
      setCpCheckingIdx(null)
    }
  }

  const handleTopicClick = (topic: ScienceTopic) => {
    if (isGenerating) return
    void launchExploration(topic.promptSeed, topic.domain, topic.title)
  }

  const handleSurpriseTopic = () => {
    if (isGenerating) return
    const pool =
      selectedDomain === 'all'
        ? SURPRISE_SEEDS
        : SURPRISE_SEEDS.filter((item) => item.domain === selectedDomain)
    const picked = pool[Math.floor(Math.random() * pool.length)] ?? SURPRISE_SEEDS[0]

    const prompt = `Choisis toi-même un phénomène naturel ou d'ingénierie surprenant, rigoureux et peu banal en ${picked.label}. Construis une exploration scientifique et contemplative originale avec une vraie démonstration niveau ingénieur.`
    void launchExploration(prompt, picked.domain, 'Sujet surprise choisi par le Mentor…')
  }

  const handleSendChat = async (textToSend?: string) => {
    if (!activeSession || isSendingChat) return
    const messageText = (textToSend ?? chatInput).trim()
    if (!messageText) return

    setChatError(null)
    const userMessage: SessionMessage = { role: 'user', text: messageText }
    const nextHistory: SessionMessage[] = [...activeSession.messages, userMessage]

    onSessionChange({
      ...activeSession,
      messages: nextHistory,
    })

    if (!textToSend) {
      setChatInput('')
    }

    setIsSendingChat(true)
    try {
      const response = await callGeminiChat({
        history: nextHistory,
        systemInstruction: buildSessionChatSystemInstruction(activeSession),
        maxOutputTokens: 1600,
        timeoutMs: 25000,
      })

      if (!response.ok || !response.text) {
        setChatError(response.error || 'Le Mentor n’a pas pu répondre.')
        return
      }

      onSessionChange({
        ...activeSession,
        modelUsed: response.modelUsed ?? activeSession.modelUsed,
        messages: [...nextHistory, { role: 'model', text: response.text }],
      })

      window.setTimeout(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 60)
    } finally {
      setIsSendingChat(false)
    }
  }

  const handleChatKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSendChat()
    }
  }

  // =========================================================================
  // VUE SESSION ACTIVE
  // =========================================================================
  if (activeSession) {
    const domainMeta = getDomainMeta(activeSession.domain)
    const pretestQuestion =
      activeSession.pretestQuestion ||
      activeSession.cognitiveJourney?.pretest?.question ||
      ''
    const pretestHints =
      activeSession.pretestHints ??
      activeSession.cognitiveJourney?.pretest?.hints ??
      []
    const pretestFeedback = activeSession.cognitiveJourney?.pretest?.feedback ?? ''
    const hasPretest = Boolean(pretestQuestion)
    const pretestCompleted = Boolean(
      !hasPretest ||
        activeSession.cognitiveJourney?.completedSteps.includes(1) ||
        activeSession.cognitiveJourney?.pretest?.completedAt,
    )
    const isCourseLocked = hasPretest && !pretestCompleted
    const modelingSteps =
      activeSession.modelingSteps && activeSession.modelingSteps.length > 0
        ? activeSession.modelingSteps
        : null
    const visibleModelingSteps = modelingSteps
      ? showAllModeling
        ? modelingSteps
        : modelingSteps.slice(0, revealedModelingCount)
      : []

    return (
      <div className="mx-auto max-w-4xl space-y-6">
        {/* En-tête session */}
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onSessionChange(null)}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#131A26] px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Nouveaux sujets
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${domainMeta.badgeClass}`}
              >
                {domainMeta.label}
              </span>
              {activeSession.modelUsed && (
                <span className="rounded-full border border-white/10 bg-[#131A26] px-2.5 py-1 font-mono text-[11px] text-slate-400">
                  {activeSession.modelUsed}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100 md:text-3xl">
              {activeSession.title}
            </h1>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openFeynmanChallenge(activeSession)}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:border-amber-400/50 hover:bg-amber-400/20"
              >
                <GraduationCap className="h-4 w-4" />
                Défi Feynman (Oral)
              </button>

              <button
                type="button"
                onClick={handleSaveToLibrary}
                className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                  isSaved && activeSession.messages.length === savedMessageCount
                    ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-emerald-400/30 bg-[#131A26] text-emerald-300 hover:border-emerald-400/50 hover:bg-emerald-500/10'
                }`}
              >
                {isSaved && activeSession.messages.length === savedMessageCount ? (
                  <>
                    <BookmarkCheck className="h-4 w-4" />
                    Enregistré ✓
                  </>
                ) : isSaved ? (
                  <>
                    <BookmarkPlus className="h-4 w-4" />
                    Mettre à jour la fiche
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-4 w-4" />
                    Enregistrer dans la Bibliothèque
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Barre de progression cognitive 5 étapes */}
          <CognitiveProgressBar journey={activeSession.cognitiveJourney} />
        </header>

        {/* Étape 1 — Pré-test d'intuition (Effet de pré-test) */}
        {hasPretest && (
          <section className="rounded-2xl border border-emerald-400/30 bg-gradient-to-br from-[#131D26] via-[#131A26] to-[#111824] p-5 sm:p-6 md:p-7">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/30 bg-emerald-500/15 text-emerald-300">
                  <Brain className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-[11px] font-medium tracking-wider text-emerald-300 uppercase">
                    Étape 1 · Effet de pré-test
                  </p>
                  <h2 className="text-base font-semibold text-slate-100">
                    Active ton intuition avant la modélisation
                  </h2>
                </div>
              </div>

              {pretestCompleted && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Intuition validée
                </span>
              )}
            </div>

            <div className="mb-4 rounded-xl border border-white/10 bg-[#0B0F17]/75 p-4 text-sm leading-relaxed text-slate-100">
              <MathMarkdown content={pretestQuestion} />
            </div>

            {showPretestHints && pretestHints.length > 0 && (
              <div className="mb-4 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3.5">
                <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-amber-300 uppercase">
                  Pistes d&apos;intuition
                </p>
                <ul className="space-y-1 text-xs leading-relaxed text-amber-100/90">
                  {pretestHints.map((hint) => (
                    <li key={hint}>• {hint}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3">
              <label htmlFor="pretest-intuition-input" className="sr-only">
                Ton intuition physique
              </label>
              <textarea
                id="pretest-intuition-input"
                rows={2}
                value={pretestInput}
                onChange={(e) => setPretestInput(e.target.value)}
                disabled={isEvaluatingPretest}
                placeholder="À ton avis, que se passe-t-il physiquement et pourquoi ? (Pas besoin d'équation, teste juste ton intuition…)"
                className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none disabled:opacity-60"
              />

              {pretestError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>{pretestError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={isEvaluatingPretest || !pretestInput.trim()}
                  onClick={() => void handleSubmitPretest()}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isEvaluatingPretest ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Analyse de ton intuition…
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      {pretestCompleted ? 'Re-tester mon intuition' : 'Tester mon intuition'}
                    </>
                  )}
                </button>

                {!pretestCompleted && (
                  <button
                    type="button"
                    onClick={handleUnlockPretestFallback}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-400 underline decoration-slate-600 underline-offset-4 transition-colors hover:text-amber-300 hover:decoration-amber-400/60"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    {pretestHints.length > 0 && !showPretestHints
                      ? 'Je sèche complètement → voir un indice'
                      : 'Je sèche complètement → débloquer le cours'}
                  </button>
                )}
              </div>
            </div>

            {pretestFeedback && (
              <div className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-4">
                <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-emerald-300 uppercase">
                  Retour du Mentor sur ton intuition
                </p>
                <MathMarkdown content={pretestFeedback} />
              </div>
            )}
          </section>
        )}

        {/* Contenu de l'étape 2+ (verrouillé tant que le pré-test n'est pas tenté/débloqué) */}
        <div className="relative space-y-6">
          {isCourseLocked && (
            <div className="sticky top-20 z-20 flex flex-col items-center justify-center rounded-2xl border border-amber-400/30 bg-[#0B0F17]/95 p-5 text-center shadow-2xl backdrop-blur-md">
              <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
                <Lock className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-slate-100">
                Modélisation verrouillée jusqu&apos;à ton intuition
              </p>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                Formule d&apos;abord une réponse au pré-test ci-dessus : chercher avant de
                lire ancre durablement la compréhension physique.
              </p>
            </div>
          )}

          <div
            className={
              isCourseLocked
                ? 'pointer-events-none select-none space-y-6 opacity-35 blur-[4px] transition-all'
                : 'space-y-6 transition-all'
            }
          >
            {/* Carte 2 — Modélisation progressive (ou phénomène classique rétrocompatible) */}
            <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6 md:p-7">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/20 bg-sky-400/10 text-sky-300">
                    <FlaskConical className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[11px] font-medium tracking-wider text-sky-300 uppercase">
                      Étape 2 · Approche scientifique
                    </p>
                    <h2 className="text-base font-semibold text-slate-100">
                      {modelingSteps
                        ? 'Modélisation progressive'
                        : 'Phénomène, Lois & Exemples'}
                    </h2>
                  </div>
                </div>

                {modelingSteps && modelingSteps.length > 1 && (
                  <button
                    type="button"
                    onClick={handleToggleShowAllModeling}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-sky-400/35 hover:text-sky-200"
                  >
                    {showAllModeling ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                        Mode pas à pas
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5 text-sky-300" />
                        Tout afficher
                      </>
                    )}
                  </button>
                )}
              </div>

              {modelingSteps ? (
                <div className="space-y-4">
                  {visibleModelingSteps.map((block, idx) => (
                    <div
                      key={block.title}
                      className="rounded-xl border border-white/8 bg-[#0B0F17]/60 p-4 sm:p-5"
                    >
                      <div className="mb-2.5 flex items-center gap-2">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-sky-400/15 text-[11px] font-semibold text-sky-300">
                          {idx + 1}
                        </span>
                        <h3 className="text-sm font-semibold text-slate-100">
                          {block.title.replace(/^\d+\.\s*/, '')}
                        </h3>
                      </div>
                      <MathMarkdown content={block.markdown} />

                      {/* Micro-question intermédiaire (Auto-correction 0 token + Vérif IA lite optionnelle) */}
                      {block.checkpoint && (
                        <div className="mt-4 space-y-2.5 rounded-xl border border-emerald-400/20 bg-[#131A26] p-3.5">
                          <p className="text-[11px] font-semibold tracking-wide text-emerald-300 uppercase">
                            Question intermédiaire · Auto-vérification
                          </p>
                          <MathMarkdown
                            content={block.checkpoint.question}
                            className="text-xs text-slate-100"
                          />
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <input
                              type="text"
                              value={cpDrafts[idx] ?? ''}
                              onChange={(e) =>
                                setCpDrafts((prev) => ({
                                  ...prev,
                                  [idx]: e.target.value,
                                }))
                              }
                              placeholder="Ta réponse rapide (optionnel)…"
                              className="flex-1 rounded-lg border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/50 focus:outline-none"
                            />
                            <div className="flex flex-wrap items-center gap-1.5">
                              {block.checkpoint.hint && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCpShowHint((prev) => ({
                                      ...prev,
                                      [idx]: !prev[idx],
                                    }))
                                  }
                                  className="rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-1.5 text-[11px] text-amber-200 hover:border-amber-400/35"
                                >
                                  Indice (0 token)
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setCpShowIdea((prev) => ({
                                    ...prev,
                                    [idx]: !prev[idx],
                                  }))
                                }
                                className="rounded-lg border border-emerald-400/30 bg-emerald-500/12 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                              >
                                Révéler l&apos;idée clé (0 token)
                              </button>
                              <button
                                type="button"
                                disabled={
                                  cpCheckingIdx === idx ||
                                  !(cpDrafts[idx] ?? '').trim()
                                }
                                onClick={() =>
                                  void handleCheckCheckpointAi(
                                    idx,
                                    block.checkpoint!.question,
                                    block.checkpoint!.expectedIdea,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-45"
                              >
                                {cpCheckingIdx === idx ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3 w-3" />
                                )}
                                Vérifier IA
                              </button>
                            </div>
                          </div>

                          {cpShowHint[idx] && block.checkpoint.hint && (
                            <div className="rounded-lg border border-amber-400/25 bg-amber-400/8 p-2.5 text-xs text-amber-100">
                              <strong className="text-amber-300">Indice : </strong>
                              <MathMarkdown
                                content={block.checkpoint.hint}
                                className="inline text-xs"
                              />
                            </div>
                          )}

                          {cpShowIdea[idx] && (
                            <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/8 p-2.5 text-xs text-emerald-100">
                              <strong className="text-emerald-300">Idée clé : </strong>
                              <MathMarkdown
                                content={block.checkpoint.expectedIdea}
                                className="inline text-xs"
                              />
                            </div>
                          )}

                          {cpAiFeedback[idx] && (
                            <div className="rounded-lg border border-sky-400/25 bg-sky-500/8 p-2.5 text-xs text-sky-100">
                              <strong className="text-sky-300">Retour IA lite : </strong>
                              <MathMarkdown
                                content={cpAiFeedback[idx]}
                                className="mt-1 text-xs"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                  {!showAllModeling && revealedModelingCount < modelingSteps.length ? (
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-xs text-slate-500">
                        Bloc {revealedModelingCount} / {modelingSteps.length}
                      </span>
                      <button
                        type="button"
                        onClick={handleAdvanceModelingStep}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
                      >
                        J&apos;ai compris, étape suivante
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pt-1 text-xs font-medium text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Modélisation complète débloquée — passe au défi dans l&apos;Atelier !
                    </div>
                  )}
                </div>
              ) : (
                <MathMarkdown content={activeSession.phenomenonMarkdown} />
              )}
            </section>

            {/* Carte 3 — Contemplation (Tafakkur) */}
            <section className="rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-[#131A26] via-[#131D27] to-[#171C24] p-5 sm:p-6 md:p-7">
              <div className="mb-4 flex items-center gap-2.5 border-b border-emerald-400/15 pb-3.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-300">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-[11px] font-medium tracking-wider text-amber-300 uppercase">
                    Tafakkur
                  </p>
                  <h2 className="text-base font-semibold text-slate-100">
                    Contemplation &amp; Ordre de la Création
                  </h2>
                </div>
              </div>

              <MathMarkdown content={activeSession.contemplationMarkdown} />
            </section>

            {/* Carte 3b — Questions du cours & Étapes intermédiaires (si issues d'un cours fourni) */}
            {activeSession.professorQuestions &&
              activeSession.professorQuestions.length > 0 && (
                <section className="rounded-2xl border border-sky-400/25 bg-[#131A26] p-5 sm:p-6 md:p-7">
                  <div className="mb-4 flex items-center gap-2.5 border-b border-white/10 pb-3.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/25 bg-sky-500/12 text-sky-300">
                      <BookMarked className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-[11px] font-medium tracking-wider text-sky-300 uppercase">
                        Support de cours · Étapes guidées (0 token)
                      </p>
                      <h2 className="text-base font-semibold text-slate-100">
                        Questions du cours &amp; Étapes intermédiaires
                      </h2>
                    </div>
                  </div>

                  <div className="space-y-4">
                    {activeSession.professorQuestions.map((pq, pqIdx) => {
                      const revealedCount = pqRevealedSteps[pq.id] ?? 1
                      const statusMeta =
                        pq.userAttemptStatus === 'correct'
                          ? {
                              label: 'Déjà juste ✓',
                              cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300',
                            }
                          : pq.userAttemptStatus === 'partial'
                            ? {
                                label: 'Déjà entamé',
                                cls: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
                              }
                            : pq.userAttemptStatus === 'to_fix'
                              ? {
                                  label: 'À corriger',
                                  cls: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
                                }
                              : {
                                  label: 'À travailler',
                                  cls: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
                                }

                      return (
                        <div
                          key={pq.id}
                          className="space-y-3 rounded-xl border border-white/10 bg-[#0B0F17]/70 p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <span className="text-[11px] font-semibold text-slate-400 uppercase">
                                Question {pqIdx + 1}
                              </span>
                              <MathMarkdown
                                content={pq.originalQuestion}
                                className="mt-1 text-sm font-medium text-slate-100"
                              />
                            </div>
                            <span
                              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${statusMeta.cls}`}
                            >
                              {statusMeta.label}
                            </span>
                          </div>

                          {pq.intermediateSteps.length > 0 && (
                            <div className="space-y-2 border-l-2 border-sky-400/30 pl-3">
                              {pq.intermediateSteps
                                .slice(0, revealedCount)
                                .map((st, stIdx) => {
                                  const key = `${pq.id}-${stIdx}`
                                  return (
                                    <div
                                      key={key}
                                      className="space-y-2 rounded-lg border border-white/8 bg-[#131A26] p-3"
                                    >
                                      <p className="text-[11px] font-semibold text-sky-300">
                                        Étape intermédiaire {stIdx + 1} /{' '}
                                        {pq.intermediateSteps.length}
                                      </p>
                                      <MathMarkdown
                                        content={st.question}
                                        className="text-xs text-slate-200"
                                      />
                                      <div className="flex flex-wrap gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPqShowHintKey((prev) => ({
                                              ...prev,
                                              [key]: !prev[key],
                                            }))
                                          }
                                          className="rounded-lg border border-white/10 bg-[#0B0F17] px-2 py-1 text-[11px] text-amber-200 hover:border-amber-400/35"
                                        >
                                          Indice (0 token)
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPqShowIdeaKey((prev) => ({
                                              ...prev,
                                              [key]: !prev[key],
                                            }))
                                          }
                                          className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/20"
                                        >
                                          Idée clé (0 token)
                                        </button>
                                      </div>
                                      {pqShowHintKey[key] && (
                                        <div className="rounded-lg border border-amber-400/20 bg-amber-400/8 p-2 text-xs text-amber-100">
                                          <MathMarkdown
                                            content={st.hint}
                                            className="text-xs"
                                          />
                                        </div>
                                      )}
                                      {pqShowIdeaKey[key] && (
                                        <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/8 p-2 text-xs text-emerald-100">
                                          <MathMarkdown
                                            content={st.keyIdea}
                                            className="text-xs"
                                          />
                                        </div>
                                      )}
                                    </div>
                                  )
                                })}

                              {revealedCount < pq.intermediateSteps.length && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPqRevealedSteps((prev) => ({
                                      ...prev,
                                      [pq.id]: (prev[pq.id] ?? 1) + 1,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-300 hover:text-sky-200"
                                >
                                  Étape suivante
                                  <ChevronRight className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          )}

                          <div className="flex justify-end pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenInAtelier(activeSession, {
                                  focusQuestion: pq.originalQuestion,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                            >
                              <PenTool className="h-3.5 w-3.5" />
                              Travailler cette question dans l&apos;Atelier →
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

            {/* Carte 4 — Défi de Démonstration */}
            <section className="rounded-2xl border border-amber-400/20 bg-[#131A26] p-5 sm:p-6 md:p-7">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-300">
                    <BookMarked className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-[11px] font-medium tracking-wider text-amber-300 uppercase">
                      Étape 3 · Défi de démonstration
                    </p>
                    <h2 className="text-base font-semibold text-slate-100">
                      {activeSession.challenge.title}
                    </h2>
                  </div>
                </div>

                {activeSession.challenge.toolsNeeded.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Wrench className="mr-0.5 h-3.5 w-3.5 text-slate-500" />
                    {activeSession.challenge.toolsNeeded.map((tool) => (
                      <span
                        key={tool}
                        className="rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-0.5 text-xs text-slate-300"
                      >
                        {tool}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <MathMarkdown content={activeSession.challenge.statementMarkdown} />

              {/* Défi Visuel (Double Codage) si présent */}
              {activeSession.visualChallenge && (
                <div className="mt-4 rounded-xl border border-sky-400/25 bg-sky-500/8 p-4">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 text-[10px] font-semibold tracking-wide text-sky-300 uppercase">
                      <PenTool className="h-3 w-3" />
                      Double codage · Schéma à tracer
                    </span>
                  </div>
                  <MathMarkdown content={activeSession.visualChallenge} />
                </div>
              )}

              {/* Boutons progressifs + pont vers l'Atelier */}
              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowHint((prev) => !prev)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:text-amber-200"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-amber-300" />
                  {showHint ? "Masquer l'indice" : 'Afficher un indice'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowSolution((prev) => !prev)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-400/35 hover:text-emerald-200"
                >
                  {showSolution ? (
                    <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                  ) : (
                    <Eye className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  {showSolution
                    ? 'Masquer la démonstration'
                    : 'Révéler la démonstration complète'}
                </button>

                <button
                  type="button"
                  onClick={() => onOpenInAtelier(activeSession)}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 active:scale-[0.99] sm:ml-auto"
                >
                  <PenTool className="h-3.5 w-3.5" />
                  {activeSession.cognitiveJourney?.linkedPageId
                    ? "Ouvrir la page Atelier liée →"
                    : "Résoudre dans l'Atelier stylet →"}
                </button>
              </div>

              {/* Indice progressif */}
              {showHint && (
                <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/5 p-4">
                  <p className="mb-2 text-xs font-semibold tracking-wide text-amber-300 uppercase">
                    Indice méthodologique
                  </p>
                  <MathMarkdown content={activeSession.challenge.hintMarkdown} />
                </div>
              )}

              {/* Démonstration complète (masquée par défaut) */}
              {showSolution && (
                <div className="mt-4 rounded-xl border border-emerald-400/25 bg-[#0B0F17]/80 p-4 sm:p-5">
                  <p className="mb-2.5 text-xs font-semibold tracking-wide text-emerald-300 uppercase">
                    Démonstration complète
                  </p>
                  <MathMarkdown content={activeSession.challenge.fullSolutionMarkdown} />
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Carte 4 — Discuter avec le Mentor (Socratique) */}
        <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6 md:p-7">
          <div className="mb-4 flex items-center gap-2.5 border-b border-white/10 pb-3.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/20 bg-emerald-500/10 text-emerald-400">
              <MessageSquare className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[11px] font-medium tracking-wider text-emerald-400 uppercase">
                Dialogue socratique
              </p>
              <h2 className="text-base font-semibold text-slate-100">
                Discuter avec le Mentor
              </h2>
            </div>
          </div>

          {/* Boutons rapides */}
          <div className="mb-4 flex flex-wrap gap-2">
            {QUICK_MENTOR_PROMPTS.map((quickPrompt) => (
              <button
                key={quickPrompt}
                type="button"
                disabled={isSendingChat}
                onClick={() => void handleSendChat(quickPrompt)}
                className="rounded-full border border-white/10 bg-[#0B0F17] px-3 py-1.5 text-xs text-slate-300 transition-colors hover:border-emerald-400/35 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {quickPrompt}
              </button>
            ))}
          </div>

          {/* Fil de discussion */}
          {activeSession.messages.length > 0 ? (
            <div className="mb-4 space-y-3">
              {activeSession.messages.map((msg, index) => {
                const isUser = msg.role === 'user'
                return (
                  <div
                    key={`${msg.role}-${index}`}
                    className={`rounded-xl border p-4 ${
                      isUser
                        ? 'ml-4 border-emerald-400/20 bg-emerald-500/8 sm:ml-10'
                        : 'mr-2 border-white/10 bg-[#0B0F17]/80 sm:mr-8'
                    }`}
                  >
                    <p
                      className={`mb-1.5 text-[11px] font-semibold tracking-wide uppercase ${
                        isUser ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {isUser ? 'Vous' : 'Mentor Tafakkur'}
                    </p>
                    <MathMarkdown content={msg.text} />
                  </div>
                )
              })}
              {isSendingChat && (
                <div className="mr-8 flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#0B0F17]/80 p-4 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  Le Mentor prépare sa réponse…
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          ) : (
            <p className="mb-4 rounded-xl border border-dashed border-white/10 bg-[#0B0F17]/40 p-4 text-xs leading-relaxed text-slate-400">
              Posez une question sur une équation, proposez votre début de démonstration ou
              utilisez un raccourci ci-dessus pour approfondir avec le Mentor.
            </p>
          )}

          {chatError && (
            <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{chatError}</span>
            </div>
          )}

          {/* Zone de saisie */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <label htmlFor="mentor-chat-input" className="sr-only">
              Votre message au Mentor
            </label>
            <textarea
              id="mentor-chat-input"
              rows={2}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={handleChatKeyDown}
              disabled={isSendingChat}
              placeholder="Posez une question ou partagez votre étape de raisonnement… (Entrée pour envoyer)"
              className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none disabled:opacity-60"
            />
            <button
              type="button"
              disabled={isSendingChat || !chatInput.trim()}
              onClick={() => void handleSendChat()}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-medium text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSendingChat ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span>Envoyer</span>
            </button>
          </div>
        </section>
      </div>
    )
  }

  // =========================================================================
  // VUE D'ACCUEIL — CHOIX DE SUJET & QUESTION LIBRE
  // =========================================================================
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Bandeau clé API manquante */}
      {!hasApiKey && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-400/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
            <div className="text-sm">
              <p className="font-medium text-amber-200">
                Clé API Gemini non configurée
              </p>
              <p className="text-xs text-amber-200/80">
                Ajoutez votre clé locale dans Paramètres pour générer des sessions et
                dialoguer avec le Mentor.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-amber-300/30 bg-amber-400/15 px-3.5 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-400/25"
          >
            <Settings className="h-3.5 w-3.5" />
            Ouvrir Paramètres
          </button>
        </div>
      )}

      {/* En-tête & champ de question libre */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6 md:p-7">
        <div className="mb-5 space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <Compass className="h-3.5 w-3.5" />
            Mentor Scientifique &amp; Contemplatif
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100 md:text-3xl">
            Explorer un phénomène
          </h1>
          <p className="max-w-2xl text-sm text-slate-400">
            Partez d&apos;une question libre ou d&apos;un sujet guidé pour obtenir une
            analyse rigoureuse, une réflexion contemplative et un défi de démonstration.
          </p>
        </div>

        <form onSubmit={handleCustomSubmit} className="space-y-3">
          <label htmlFor="explore-custom-prompt" className="sr-only">
            Question ou sujet scientifique à explorer
          </label>
          <textarea
            id="explore-custom-prompt"
            rows={2}
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            disabled={isGenerating}
            placeholder="Pose une question sur l'univers, une loi physique, ou laisse vide si tu joins ton cours ci-dessous…"
            className="w-full resize-none rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none disabled:opacity-60"
          />

          {/* Bloc Éco-Tokens : Démarrer à partir de mon cours (Texte, PDF, Photo, Atelier) */}
          <CourseSourcePicker
            sources={courseSources}
            userPrompt={customPrompt}
            disabled={isGenerating}
            onChange={setCourseSources}
          />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={
                isGenerating || (!customPrompt.trim() && courseSources.length === 0)
              }
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {courseSources.length > 0
                ? 'Analyser mon cours & lancer le parcours'
                : 'Explorer avec le Mentor'}
            </button>

            <button
              type="button"
              disabled={isGenerating}
              onClick={handleSurpriseTopic}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Shuffle className="h-4 w-4 text-amber-300" />
              Sujet surprise IA
            </button>
          </div>
        </form>

        {/* État de chargement */}
        {isGenerating && (
          <div
            role="status"
            className="mt-5 flex items-center gap-3.5 rounded-xl border border-emerald-400/25 bg-emerald-500/8 p-4"
          >
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-emerald-400" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-emerald-200">
                Préparation de la session scientifique et contemplative…
              </p>
              {generatingLabel && (
                <p className="truncate text-xs text-slate-400">{generatingLabel}</p>
              )}
            </div>
          </div>
        )}

        {/* Erreur de génération */}
        {generationError && (
          <div
            role="alert"
            className="mt-5 flex items-start justify-between gap-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{generationError}</span>
            </div>
            <button
              type="button"
              onClick={() => setGenerationError(null)}
              className="shrink-0 text-xs text-rose-300 underline hover:text-rose-100"
            >
              Fermer
            </button>
          </div>
        )}
      </section>

      {/* Filtres par domaine */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filtrer par domaine">
          <button
            type="button"
            role="tab"
            aria-selected={selectedDomain === 'all'}
            onClick={() => setSelectedDomain('all')}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
              selectedDomain === 'all'
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                : 'border-white/10 bg-[#131A26] text-slate-400 hover:border-white/20 hover:text-slate-200'
            }`}
          >
            Tous les domaines
          </button>

          {SCIENCE_DOMAINS.map((domain) => {
            const isActive = selectedDomain === domain.id
            return (
              <button
                key={domain.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedDomain(domain.id)}
                className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  isActive
                    ? domain.badgeClass
                    : 'border-white/10 bg-[#131A26] text-slate-400 hover:border-white/20 hover:text-slate-200'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${domain.dotClass}`} />
                {domain.label}
              </button>
            )
          })}
        </div>

        {/* Grille des sujets de départ */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredTopics.map((topic) => {
            const domainMeta = getDomainMeta(topic.domain)
            return (
              <button
                key={topic.id}
                type="button"
                disabled={isGenerating}
                onClick={() => handleTopicClick(topic)}
                className="group flex flex-col justify-between rounded-2xl border border-white/10 bg-[#131A26] p-5 text-left transition-all hover:border-emerald-400/35 hover:bg-[#162030] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <div className="space-y-3">
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${domainMeta.badgeClass}`}
                  >
                    {domainMeta.label}
                  </span>
                  <h2 className="text-base font-semibold leading-snug text-slate-100 transition-colors group-hover:text-emerald-300">
                    {topic.title}
                  </h2>
                  <p className="text-xs leading-relaxed text-slate-400">
                    {topic.subtitle}
                  </p>
                </div>

                <div className="mt-5 flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                  <span>Lancer l&apos;exploration</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}

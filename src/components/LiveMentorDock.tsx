import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  GraduationCap,
  Hand,
  Headphones,
  Lightbulb,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import {
  useLiveMentor,
  type LiveVoiceMode,
} from '../context/LiveMentorContext'
import type {
  CognitiveJourney,
  CognitiveStep,
  ExplorationSession,
  FeynmanOralVerdict,
  SavedLibraryItem,
} from '../engine/sessionTypes'
import { getLiveModel } from '../services/geminiLiveService'
import { evaluateFeynmanOralTranscript } from '../services/geminiService'
import { getLibraryItems, saveSessionToLibrary } from '../services/libraryService'

export interface LiveMentorDockProps {
  onLibraryChanged?: () => void
  onSessionUpdated?: (session: ExplorationSession) => void
  onGoToSettings?: () => void
}

const MODE_META: Array<{
  id: LiveVoiceMode
  label: string
  short: string
}> = [
  { id: 'mentor', label: 'Mentor Sciences', short: 'Mentor' },
  { id: 'discussion', label: 'Discussion libre', short: 'Discussion' },
  { id: 'english', label: 'English Coach', short: 'English' },
  { id: 'feynman', label: 'Défi Feynman (Oral)', short: 'Feynman' },
]

function AudioWaveBars({
  level,
  isAiSpeaking,
  active,
}: {
  level: number
  isAiSpeaking: boolean
  active: boolean
}) {
  const heights = isAiSpeaking
    ? [0.45, 0.95, 0.65, 0.85]
    : active
      ? [
          Math.max(0.2, level * 0.8),
          Math.max(0.25, level * 1.1),
          Math.max(0.2, level * 0.95),
          Math.max(0.18, level * 0.7),
        ]
      : [0.22, 0.22, 0.22, 0.22]

  return (
    <div className="flex h-4 items-center gap-0.5" aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          style={{ height: `${Math.round(Math.min(1, h) * 16)}px` }}
          className={`w-0.5 rounded-full transition-all duration-100 ${
            isAiSpeaking
              ? 'animate-pulse bg-amber-300'
              : active
                ? 'bg-emerald-400'
                : 'bg-slate-500'
          }`}
        />
      ))}
    </div>
  )
}

export function LiveMentorDock({
  onLibraryChanged,
  onSessionUpdated,
  onGoToSettings,
}: LiveMentorDockProps) {
  const {
    status,
    isDockOpen,
    isExpanded,
    isMuted,
    isAiSpeaking,
    micLevel,
    mode,
    activeConcept,
    echoGuardEnabled,
    shareCanvasAuto,
    hasCanvasProvider,
    lastSnapshotAt,
    transcript,
    errorMessage,
    openDock,
    closeDock,
    setIsExpanded,
    setMode,
    setActiveConcept,
    setEchoGuardEnabled,
    setShareCanvasAuto,
    connect,
    disconnect,
    interruptAi,
    commitUserTurn,
    toggleMute,
    clearTranscript,
    sendCanvasSnapshotNow,
  } = useLiveMentor()

  const [snapshotFlash, setSnapshotFlash] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [libraryItems, setLibraryItems] = useState<SavedLibraryItem[]>([])
  const [isEvaluatingFeynman, setIsEvaluatingFeynman] = useState(false)
  const [feynmanError, setFeynmanError] = useState<string | null>(null)
  const [feynmanVerdict, setFeynmanVerdict] = useState<FeynmanOralVerdict | null>(
    null,
  )
  const scrollEndRef = useRef<HTMLDivElement | null>(null)

  // Refresh saved library list when opening Feynman mode
  useEffect(() => {
    if (mode === 'feynman' && isDockOpen) {
      setLibraryItems(getLibraryItems())
    }
  }, [mode, isDockOpen])

  // Sync displayed Feynman verdict when switching concept
  useEffect(() => {
    setFeynmanError(null)
    setFeynmanVerdict(
      activeConcept?.cognitiveJourney?.feynmanOral?.lastVerdict ?? null,
    )
  }, [activeConcept?.id])

  useEffect(() => {
    if (isExpanded) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [transcript.length, isExpanded])

  useEffect(() => {
    if (!lastSnapshotAt) return
    setSnapshotFlash(true)
    const timer = window.setTimeout(() => setSnapshotFlash(false), 2200)
    return () => window.clearTimeout(timer)
  }, [lastSnapshotAt])

  // =========================================================================
  // PILULE FLOTTANTE PERMANENTE (visible sur tous les écrans même déconnecté)
  // =========================================================================
  if (!isDockOpen && status === 'idle') {
    return (
      <div className="fixed right-4 bottom-20 z-[60] flex items-center gap-1 rounded-full border border-emerald-400/35 bg-[#0E1420]/95 p-1 shadow-2xl backdrop-blur-md md:bottom-5">
        <button
          type="button"
          onClick={() => openDock(true)}
          title="Ouvrir le Mentor Live (choix des 4 modes)"
          className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/10"
        >
          <Mic className="h-3.5 w-3.5 text-emerald-400" />
          <span>Live</span>
        </button>
        <button
          type="button"
          onClick={() => {
            openDock(true)
            void connect()
          }}
          title="Démarrer le Mentor Live en 1 clic"
          aria-label="Démarrer le Mentor Live"
          className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-slate-950 transition-colors hover:bg-emerald-400"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
        </button>
      </div>
    )
  }

  const isConnected = status === 'connected'
  const isConnecting = status === 'connecting'
  const hasUserSpeech = transcript.some(
    (entry) => entry.role === 'user' && entry.text.trim().length > 0,
  )
  const step4Completed = Boolean(
    activeConcept?.cognitiveJourney?.completedSteps.includes(4),
  )

  const persistFeynmanUpdate = (
    concept: ExplorationSession,
    updater: (prev: CognitiveJourney) => CognitiveJourney,
  ) => {
    const base: CognitiveJourney = concept.cognitiveJourney ?? {
      currentStep: 4,
      completedSteps: [],
      masteryScore: 0,
    }
    const updated: ExplorationSession = {
      ...concept,
      cognitiveJourney: updater(base),
    }
    saveSessionToLibrary(updated)
    setActiveConcept(updated)
    onSessionUpdated?.(updated)
    onLibraryChanged?.()
  }

  const handleEvaluateFeynman = async () => {
    if (!activeConcept || isEvaluatingFeynman) return
    setFeynmanError(null)

    if (isConnected || isConnecting) {
      await disconnect()
    }

    setIsEvaluatingFeynman(true)
    try {
      const res = await evaluateFeynmanOralTranscript(activeConcept, transcript)
      if (!res.ok || !res.verdict) {
        setFeynmanError(
          res.error || 'Impossible d’évaluer ton explication orale.',
        )
        return
      }

      const verdict = res.verdict
      setFeynmanVerdict(verdict)

      persistFeynmanUpdate(activeConcept, (prev) => {
        const prevOral = prev.feynmanOral
        const passed = verdict.score >= 70
        const nextCompleted = passed
          ? Array.from(new Set([...prev.completedSteps, 4]))
          : prev.completedSteps
        const nextStep = passed
          ? (Math.max(prev.currentStep, 5) as CognitiveStep)
          : (Math.max(prev.currentStep, 4) as CognitiveStep)
        const nextMastery = Math.max(
          prev.masteryScore ?? 0,
          Math.min(90, Math.round(55 + verdict.score * 0.35)),
        )

        return {
          ...prev,
          currentStep: nextStep,
          completedSteps: nextCompleted,
          masteryScore: nextMastery,
          feynmanOral: {
            bestScore: Math.max(prevOral?.bestScore ?? 0, verdict.score),
            attempts: (prevOral?.attempts ?? 0) + 1,
            lastVerdict: verdict,
            completedAt: passed
              ? prevOral?.completedAt ?? Date.now()
              : prevOral?.completedAt,
          },
        }
      })
    } finally {
      setIsEvaluatingFeynman(false)
    }
  }

  const handleValidateStep4Manually = () => {
    if (!activeConcept) return
    persistFeynmanUpdate(activeConcept, (prev) => ({
      ...prev,
      currentStep: Math.max(prev.currentStep, 5) as CognitiveStep,
      completedSteps: Array.from(new Set([...prev.completedSteps, 4])),
      masteryScore: Math.max(prev.masteryScore ?? 0, 80),
      feynmanOral: {
        bestScore: Math.max(prev.feynmanOral?.bestScore ?? 0, 70),
        attempts: Math.max(prev.feynmanOral?.attempts ?? 0, 1),
        lastVerdict: prev.feynmanOral?.lastVerdict,
        completedAt: prev.feynmanOral?.completedAt ?? Date.now(),
      },
    }))
  }

  const handleLookAtSheet = async () => {
    const ok = await sendCanvasSnapshotNow(true)
    if (ok) {
      setSnapshotFlash(true)
    }
  }

  const handleSaveTranscriptToLibrary = () => {
    if (transcript.length === 0) return
    const modeTitle =
      MODE_META.find((m) => m.id === mode)?.label ?? 'Session Live'
    const now = new Date()
    const dateLabel = now.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })

    const formattedLines = transcript
      .map(
        (entry) =>
          `**${entry.role === 'user' ? 'Vous' : 'Mentor Live'}** : ${entry.text.trim()}`,
      )
      .join('\n\n')

    const session: ExplorationSession = {
      id: `live-${Date.now()}`,
      createdAt: now.toISOString(),
      domain: 'libre',
      title: `Session Live (${modeTitle}) — ${dateLabel}`,
      phenomenonMarkdown: `### Transcription de la session vocale\n\n${formattedLines}`,
      contemplationMarkdown:
        "Échange vocal enregistré depuis le Mentor Live de Tafakkur Lab. Vous pouvez ajouter vos notes personnelles ci-dessous ou prolonger l'exploration.",
      challenge: {
        title: 'Points clés à retenir',
        statementMarkdown:
          'Résumez en 2 ou 3 formules ou idées principales ce que vous avez retenu de cette discussion vocale.',
        hintMarkdown:
          'Relisez la transcription ci-dessus et notez les lois physiques ou définitions évoquées.',
        fullSolutionMarkdown: formattedLines,
        toolsNeeded: ['Session Live', modeTitle],
      },
      messages: transcript.map((entry) => ({
        role: entry.role,
        text: entry.text.trim(),
      })),
      modelUsed: getLiveModel(),
    }

    saveSessionToLibrary(session)
    onLibraryChanged?.()
    setSavedNotice(true)
    window.setTimeout(() => setSavedNotice(false), 2500)
  }

  // =========================================================================
  // PILULE COMPACTE REPLIÉE (ne gêne pas le stylet sur tablette)
  // =========================================================================
  if (!isExpanded) {
    return (
      <div className="fixed right-4 bottom-20 z-[60] flex items-center gap-2 rounded-full border border-emerald-400/35 bg-[#0E1420]/95 px-3 py-2 shadow-2xl backdrop-blur-md md:bottom-5">
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          className="flex items-center gap-2 text-xs font-medium text-slate-100"
          title="Déplier le Mentor Live"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              isConnected
                ? isAiSpeaking
                  ? 'animate-ping bg-amber-300'
                  : 'bg-emerald-400'
                : isConnecting
                  ? 'animate-pulse bg-sky-400'
                  : status === 'error'
                    ? 'bg-rose-400'
                    : 'bg-slate-500'
            }`}
          />
          <AudioWaveBars
            level={micLevel}
            isAiSpeaking={isAiSpeaking}
            active={isConnected && !isMuted}
          />
          <span className="max-w-[90px] truncate">
            {isConnecting
              ? 'Connexion…'
              : isConnected
                ? isAiSpeaking
                  ? 'Mentor parle'
                  : isMuted
                    ? 'Micro coupé'
                    : 'En ligne'
                : 'Mentor Live'}
          </span>
        </button>

        {isConnected && (
          <>
            {isAiSpeaking ? (
              <button
                type="button"
                onClick={interruptAi}
                title="Interrompre le Mentor et reprendre la parole"
                className="inline-flex h-7 items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/20 px-2.5 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-400/30"
              >
                <Hand className="h-3 w-3" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => commitUserTurn()}
                title="Signaler la fin de phrase pour obtenir la réponse immédiatement"
                className="inline-flex h-7 items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/20 px-2.5 text-[11px] font-semibold text-sky-200 transition-colors hover:bg-sky-500/30"
              >
                <Hand className="h-3 w-3" />
                <span>Réponds</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleMute}
              title={isMuted ? 'Réactiver le micro' : 'Couper le micro'}
              aria-label={isMuted ? 'Réactiver le micro' : 'Couper le micro'}
              className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                isMuted
                  ? 'bg-amber-400/20 text-amber-300'
                  : 'bg-white/10 text-slate-200 hover:bg-white/15'
              }`}
            >
              {isMuted ? (
                <MicOff className="h-3.5 w-3.5" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void disconnect()}
              title="Raccrocher"
              aria-label="Raccrocher"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-rose-500/20 text-rose-300 transition-colors hover:bg-rose-500/35"
            >
              <PhoneOff className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          aria-label="Déplier"
          className="flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-slate-100"
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
      </div>
    )
  }

  // =========================================================================
  // DOCK FLOTTANT DÉPLIÉ
  // =========================================================================
  return (
    <aside
      aria-label="Mentor Live vocal"
      className="fixed right-3 bottom-20 z-[60] flex w-[calc(100vw-1.5rem)] max-w-[380px] flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0E1420]/96 shadow-2xl backdrop-blur-md md:right-5 md:bottom-5"
    >
      {/* En-tête */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-xl border ${
              isConnected
                ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                : 'border-white/10 bg-white/5 text-slate-300'
            }`}
          >
            <Radio className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="text-xs font-semibold text-slate-100">Mentor Live</p>
              <button
                type="button"
                disabled={!isAiSpeaking}
                onClick={interruptAi}
                title={
                  isAiSpeaking
                    ? 'Cliquer pour interrompre le Mentor'
                    : 'Niveau audio'
                }
                className={isAiSpeaking ? 'cursor-pointer' : 'cursor-default'}
              >
                <AudioWaveBars
                  level={micLevel}
                  isAiSpeaking={isAiSpeaking}
                  active={isConnected && !isMuted}
                />
              </button>
            </div>
            <p className="text-[10px] text-slate-400">
              {isConnecting
                ? 'Connexion WebSocket…'
                : isConnected
                  ? isAiSpeaking
                    ? echoGuardEnabled
                      ? 'Le Mentor parle (micro verrouillé anti-écho)'
                      : 'Le Mentor parle (coupez la parole à la voix)'
                    : isMuted
                      ? 'Micro en sourdine'
                      : 'À l’écoute…'
                  : `Prêt · ${getLiveModel()}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Replier en pilule"
            aria-label="Replier en pilule"
            onClick={() => setIsExpanded(false)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-100"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Fermer le panneau"
            aria-label="Fermer"
            onClick={closeDock}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sélecteur des 4 modes vocaux */}
      <div className="grid grid-cols-4 gap-1 border-b border-white/10 bg-[#0B0F17]/70 p-2">
        {MODE_META.map((item) => {
          const active = mode === item.id
          const isFeynman = item.id === 'feynman'
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={`rounded-xl px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                active
                  ? isFeynman
                    ? 'border border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                  : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {item.short}
            </button>
          )
        })}
      </div>

      {/* Bandeau Défi Feynman (concept lié ou sélecteur Bibliothèque) */}
      {mode === 'feynman' && (
        <div className="space-y-2 border-b border-amber-400/20 bg-amber-400/6 px-3 py-2.5">
          {activeConcept ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span className="shrink-0 font-semibold text-amber-200">
                  Défi Feynman :
                </span>
                <span className="truncate text-slate-100">
                  {activeConcept.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveConcept(null)}
                className="shrink-0 text-[10px] text-slate-400 underline hover:text-amber-200"
              >
                Changer
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
                <GraduationCap className="h-3.5 w-3.5 text-amber-300" />
                Choisis une fiche à expliquer à l&apos;oral :
              </p>
              {libraryItems.length > 0 ? (
                <select
                  value=""
                  onChange={(e) => {
                    const found = libraryItems.find((i) => i.id === e.target.value)
                    if (found) setActiveConcept(found)
                  }}
                  className="w-full rounded-lg border border-white/15 bg-[#0B0F17] px-2.5 py-1.5 text-[11px] text-slate-100 focus:border-amber-400/60 focus:outline-none"
                >
                  <option value="">Sélectionner une fiche de la Bibliothèque…</option>
                  {libraryItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Enregistre une fiche depuis Explorer pour la lier au Défi Feynman.
                </p>
              )}
            </div>
          )}

          {activeConcept && (
            <button
              type="button"
              disabled={isEvaluatingFeynman || !hasUserSpeech}
              onClick={() => void handleEvaluateFeynman()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isEvaluatingFeynman ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Évaluation de ton explication…
                </>
              ) : (
                <>
                  <GraduationCap className="h-3.5 w-3.5" />
                  Terminer &amp; Évaluer mon explication
                </>
              )}
            </button>
          )}

          {feynmanError && (
            <div className="flex items-start gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>{feynmanError}</span>
            </div>
          )}
        </div>
      )}

      {/* Contrôles d'appel + Partage Atelier intelligent */}
      <div className="space-y-2.5 border-b border-white/10 p-3">
        <div className="flex items-center gap-2">
          {!isConnected && !isConnecting ? (
            <button
              type="button"
              onClick={() => void connect()}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
            >
              {status === 'error' ? (
                <>
                  <RefreshCw className="h-4 w-4" />
                  Reconnecter
                </>
              ) : (
                <>
                  <Phone className="h-4 w-4" />
                  Démarrer la session vocale
                </>
              )}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isConnecting}
                onClick={toggleMute}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                  isMuted
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-[#0B0F17] text-slate-200 hover:border-white/20'
                }`}
              >
                {isMuted ? (
                  <>
                    <MicOff className="h-3.5 w-3.5" />
                    Micro coupé
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5 text-emerald-400" />
                    Micro actif
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void disconnect()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25"
              >
                {isConnecting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PhoneOff className="h-3.5 w-3.5" />
                )}
                Raccrocher
              </button>
            </>
          )}
        </div>

        {/* Bouton Interrompre (quand l'IA parle) ou Réponds (fin de phrase manuelle si bruit ambiant) */}
        {isConnected && isAiSpeaking && (
          <button
            type="button"
            onClick={interruptAi}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/15 px-3 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-400/25"
          >
            <Hand className="h-3.5 w-3.5" />
            <span>Interrompre et parler</span>
          </button>
        )}

        {isConnected && !isAiSpeaking && (
          <button
            type="button"
            onClick={() => commitUserTurn()}
            title="Si un bruit ambiant empêche la détection de fin de phrase, cliquez pour déclencher immédiatement la réponse"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-sky-400/35 bg-sky-500/12 px-3 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/22"
          >
            <Hand className="h-3.5 w-3.5" />
            <span>Fin de phrase · Réponds</span>
          </button>
        )}

        {/* Toggle Haut-parleur (Anti-écho) ↔ Casque */}
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-[#0B0F17]/80 p-1">
          <button
            type="button"
            onClick={() => setEchoGuardEnabled(true)}
            title="Verrouille le micro pendant que le Mentor parle (+450 ms) pour éviter l'écho"
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
              echoGuardEnabled
                ? 'bg-emerald-500/20 text-emerald-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Haut-parleur (Anti-écho)</span>
          </button>
          <button
            type="button"
            onClick={() => setEchoGuardEnabled(false)}
            title="Micro ouvert en continu pour couper la parole à la voix avec des écouteurs"
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
              !echoGuardEnabled
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Headphones className="h-3.5 w-3.5" />
            <span>Casque</span>
          </button>
        </div>

        {/* Vision intelligente de la feuille de l'Atelier */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0B0F17]/80 px-2.5 py-2">
          <button
            type="button"
            disabled={!isConnected || !hasCanvasProvider}
            onClick={() => void handleLookAtSheet()}
            title={
              hasCanvasProvider
                ? 'Envoyer une capture légère de la feuille active au Mentor Live'
                : "Ouvrez l'onglet Atelier pour partager votre feuille"
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/12 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{snapshotFlash ? 'Feuille envoyée ✓' : 'Regarde ma feuille'}</span>
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={shareCanvasAuto}
              onChange={(e) => setShareCanvasAuto(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-emerald-400"
            />
            <span>Auto (après tracé)</span>
          </label>
        </div>

        {errorMessage && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-400/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <div className="flex-1 space-y-1.5">
              <p>{errorMessage}</p>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void connect()}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                >
                  <RefreshCw className="h-3 w-3" />
                  Reconnecter
                </button>
                {onGoToSettings && (
                  <button
                    type="button"
                    onClick={onGoToSettings}
                    className="font-medium text-amber-300 underline hover:text-amber-200"
                  >
                    Vérifier Paramètres →
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Sous-titres / Transcription en direct + Carte Verdict Feynman */}
      <div className="max-h-56 min-h-[110px] space-y-2 overflow-y-auto bg-[#0B0F17]/50 p-3 text-xs">
        {mode === 'feynman' && feynmanVerdict && (
          <div className="space-y-2 rounded-xl border border-amber-400/30 bg-[#131A26] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                <GraduationCap className="h-3.5 w-3.5 text-amber-300" />
                Verdict Feynman
              </span>
              <span
                className={`font-mono text-sm font-bold ${
                  feynmanVerdict.score >= 70
                    ? 'text-emerald-300'
                    : feynmanVerdict.score >= 45
                      ? 'text-amber-300'
                      : 'text-rose-300'
                }`}
              >
                {feynmanVerdict.score}/100
              </span>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full ${
                  feynmanVerdict.score >= 70
                    ? 'bg-emerald-400'
                    : feynmanVerdict.score >= 45
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                }`}
                style={{ width: `${feynmanVerdict.score}%` }}
              />
            </div>

            {feynmanVerdict.clarityStrengths.length > 0 && (
              <div className="rounded-lg border border-emerald-400/20 bg-emerald-500/8 p-2">
                <p className="mb-1 text-[10px] font-semibold text-emerald-300 uppercase">
                  Points clairs
                </p>
                <ul className="space-y-0.5 text-[11px] text-slate-200">
                  {feynmanVerdict.clarityStrengths.map((s, i) => (
                    <li key={i} className="flex items-start gap-1">
                      <Check className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {feynmanVerdict.jargonOrGaps.length > 0 && (
              <div className="rounded-lg border border-amber-400/20 bg-amber-400/8 p-2">
                <p className="mb-1 text-[10px] font-semibold text-amber-300 uppercase">
                  Jargon / zones floues
                </p>
                <ul className="space-y-0.5 text-[11px] text-slate-200">
                  {feynmanVerdict.jargonOrGaps.map((g, i) => (
                    <li key={i} className="flex items-start gap-1">
                      <AlertCircle className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" />
                      <span>{g}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {feynmanVerdict.keyTakeaway && (
              <p className="flex items-start gap-1.5 rounded-lg border border-sky-400/20 bg-sky-500/8 p-2 text-[11px] text-sky-100">
                <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />
                <span>{feynmanVerdict.keyTakeaway}</span>
              </p>
            )}

            {activeConcept && (
              step4Completed ? (
                <div className="flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 py-1.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Étape 4 (Oral) validée ✓
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleValidateStep4Manually}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Valider l&apos;étape Oral
                </button>
              )
            )}
          </div>
        )}

        {transcript.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-4 text-center text-slate-500">
            <Sparkles className="mb-1.5 h-4 w-4 text-emerald-400/60" />
            <p className="text-[11px]">
              Les sous-titres de votre conversation apparaîtront ici en temps réel.
            </p>
          </div>
        ) : (
          transcript.map((entry, idx) => (
            <div
              key={`${entry.timestamp}-${idx}`}
              className={`rounded-xl px-3 py-2 leading-relaxed ${
                entry.role === 'user'
                  ? 'ml-5 border border-emerald-400/20 bg-emerald-500/10 text-emerald-100'
                  : 'mr-5 border border-white/10 bg-[#131A26] text-slate-200'
              }`}
            >
              <span
                className={`mb-0.5 block text-[10px] font-semibold uppercase ${
                  entry.role === 'user' ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {entry.role === 'user' ? 'Vous' : 'Mentor Live'}
              </span>
              {entry.text}
            </div>
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Pied : Sauvegarder dans la Bibliothèque + Effacer */}
      <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#0E1420] px-3 py-2">
        <button
          type="button"
          disabled={transcript.length === 0}
          onClick={handleSaveTranscriptToLibrary}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-3 py-1.5 text-[11px] font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {savedNotice ? (
            <>
              <BookmarkCheck className="h-3.5 w-3.5" />
              Enregistré ✓
            </>
          ) : (
            <>
              <BookmarkPlus className="h-3.5 w-3.5" />
              Sauvegarder dans la Bibliothèque
            </>
          )}
        </button>

        {transcript.length > 0 && (
          <button
            type="button"
            onClick={clearTranscript}
            title="Effacer la transcription"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </aside>
  )
}

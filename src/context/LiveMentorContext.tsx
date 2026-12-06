import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  GeminiLiveClient,
  getEchoGuardEnabled,
  saveEchoGuardEnabled,
} from '../services/geminiLiveService'

export type LiveStatus = 'idle' | 'connecting' | 'connected' | 'error'
export type LiveVoiceMode = 'mentor' | 'discussion' | 'english'

export interface LiveTranscriptItem {
  role: 'user' | 'model'
  text: string
  timestamp: number
}

export type CanvasSnapshotProvider = () => Promise<string | null> | string | null

const VOICE_MODE_PROMPTS: Record<LiveVoiceMode, string> = {
  mentor: `Tu es le Mentor vocal de Tafakkur Lab (sciences de l'ingénieur, physique, maths, énergétique, RDM et contemplation).
Règles strictes pour l'oral :
- Parle en français naturel, chaleureux et concis (2 à 4 phrases courtes par tour maximum).
- N'énonce jamais de syntaxe Markdown ni de code LaTeX brut (dis "x au carré" ou "intégrale de zéro à T" au lieu de dollars ou antislashs).
- Privilégie la pédagogie socratique : guide pas à pas, propose des analogies concrètes et pose une courte question pour faire réfléchir l'utilisateur.
- Si l'utilisateur partage une image de sa feuille de l'Atelier, lis-la attentivement et commente directement ce que tu y vois.`,

  discussion: `Tu es un interlocuteur curieux, cultivé et structuré dans Tafakkur Lab.
Règles strictes pour l'oral :
- Parle en français fluide et naturel, avec des réponses concises (2 à 4 phrases par tour) pour garder un vrai rythme de conversation.
- Pas de listes interminables ni de syntaxe Markdown lue à voix haute.
- Échange de manière ouverte, précise et stimulante sur les sciences, la technologie, l'ingénierie ou la culture générale.`,

  english: `You are a friendly, natural English speaking coach inside Tafakkur Lab.
Rules for spoken conversation:
- Speak exclusively in clear, natural English suited for an intermediate-to-advanced learner.
- Keep your replies concise (2 to 4 short sentences) so the user speaks as much as possible.
- Gently rephrase or suggest a more natural phrasing if the user makes a noticeable mistake, without breaking the flow of conversation.
- Ask engaging follow-up questions about science, engineering, daily life, or topics the user brings up.`,
}

export interface LiveMentorContextValue {
  status: LiveStatus
  isDockOpen: boolean
  isExpanded: boolean
  isMuted: boolean
  isAiSpeaking: boolean
  micLevel: number
  mode: LiveVoiceMode
  echoGuardEnabled: boolean
  shareCanvasAuto: boolean
  hasCanvasProvider: boolean
  lastSnapshotAt: number | null
  transcript: LiveTranscriptItem[]
  errorMessage: string | null
  openDock: (expanded?: boolean) => void
  closeDock: () => void
  setIsExpanded: (expanded: boolean) => void
  setMode: (mode: LiveVoiceMode) => void
  setEchoGuardEnabled: (enabled: boolean) => void
  setShareCanvasAuto: (enabled: boolean) => void
  connect: (overrideMode?: LiveVoiceMode) => Promise<void>
  disconnect: () => Promise<void>
  interruptAi: () => void
  toggleMute: () => void
  clearTranscript: () => void
  registerCanvasSnapshotProvider: (provider: CanvasSnapshotProvider | null) => void
  notifyCanvasUpdated: () => void
  sendCanvasSnapshotNow: (withPrompt?: boolean) => Promise<boolean>
}

const LiveMentorContext = createContext<LiveMentorContextValue | null>(null)

export function LiveMentorProvider({ children }: { children: ReactNode }) {
  const clientRef = useRef<GeminiLiveClient | null>(null)
  const snapshotProviderRef = useRef<CanvasSnapshotProvider | null>(null)
  const autoSnapshotTimerRef = useRef<number | null>(null)
  const lastRoleRef = useRef<'user' | 'model' | null>(null)

  const [status, setStatus] = useState<LiveStatus>('idle')
  const [isDockOpen, setIsDockOpen] = useState(false)
  const [isExpanded, setIsExpanded] = useState(true)
  const [isMuted, setIsMuted] = useState(false)
  const [isAiSpeaking, setIsAiSpeaking] = useState(false)
  const [micLevel, setMicLevel] = useState(0)
  const [mode, setModeState] = useState<LiveVoiceMode>('mentor')
  const [echoGuardEnabled, setEchoGuardState] = useState<boolean>(() =>
    getEchoGuardEnabled(),
  )
  const [shareCanvasAuto, setShareCanvasAuto] = useState(false)
  const [hasCanvasProvider, setHasCanvasProvider] = useState(false)
  const [lastSnapshotAt, setLastSnapshotAt] = useState<number | null>(null)
  const [transcript, setTranscript] = useState<LiveTranscriptItem[]>([])
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const statusRef = useRef<LiveStatus>(status)
  const shareCanvasAutoRef = useRef<boolean>(shareCanvasAuto)

  useEffect(() => {
    statusRef.current = status
  }, [status])

  useEffect(() => {
    shareCanvasAutoRef.current = shareCanvasAuto
  }, [shareCanvasAuto])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (autoSnapshotTimerRef.current !== null) {
        window.clearTimeout(autoSnapshotTimerRef.current)
      }
      void clientRef.current?.disconnect()
    }
  }, [])

  const openDock = useCallback((expanded = true) => {
    setIsDockOpen(true)
    setIsExpanded(expanded)
  }, [])

  const closeDock = useCallback(() => {
    setIsDockOpen(false)
  }, [])

  const appendTranscriptChunk = useCallback(
    (role: 'user' | 'model', chunk: string) => {
      const text = chunk
      if (!text) return

      setTranscript((prev) => {
        if (prev.length > 0 && lastRoleRef.current === role) {
          const updated = [...prev]
          const last = updated[updated.length - 1]
          updated[updated.length - 1] = {
            ...last,
            text: last.text + text,
          }
          return updated
        }
        lastRoleRef.current = role
        return [
          ...prev,
          {
            role,
            text: text.trimStart(),
            timestamp: Date.now(),
          },
        ]
      })
    },
    [],
  )

  const disconnect = useCallback(async () => {
    if (autoSnapshotTimerRef.current !== null) {
      window.clearTimeout(autoSnapshotTimerRef.current)
      autoSnapshotTimerRef.current = null
    }
    const client = clientRef.current
    clientRef.current = null
    if (client) {
      await client.disconnect()
    }
    setStatus('idle')
    setIsAiSpeaking(false)
    setMicLevel(0)
    lastRoleRef.current = null
  }, [])

  const connect = useCallback(
    async (overrideMode?: LiveVoiceMode) => {
      const targetMode = overrideMode ?? mode
      if (clientRef.current) {
        await disconnect()
      }

      setErrorMessage(null)
      setStatus('connecting')
      setIsDockOpen(true)
      setIsMuted(false)
      lastRoleRef.current = null

      const client = new GeminiLiveClient()
      client.setEchoGuardEnabled(echoGuardEnabled)
      clientRef.current = client

      try {
        await client.connect(VOICE_MODE_PROMPTS[targetMode], {
          onConnected: () => {
            setStatus('connected')
            setErrorMessage(null)
          },
          onDisconnected: () => {
            setStatus((prev) => (prev === 'error' ? 'error' : 'idle'))
            setIsAiSpeaking(false)
            setMicLevel(0)
          },
          onError: (message) => {
            setErrorMessage(message)
            setStatus('error')
            setIsAiSpeaking(false)
            setMicLevel(0)
          },
          onMicLevel: (level) => {
            setMicLevel(level)
          },
          onAiSpeakingChange: (speaking) => {
            setIsAiSpeaking(speaking)
          },
          onTranscriptChunk: (role, chunk) => {
            appendTranscriptChunk(role, chunk)
          },
          onTurnComplete: () => {
            lastRoleRef.current = null
          },
        })
      } catch {
        // Error state already set by onError callback
        clientRef.current = null
      }
    },
    [appendTranscriptChunk, disconnect, echoGuardEnabled, mode],
  )

  const setEchoGuardEnabled = useCallback((enabled: boolean) => {
    setEchoGuardState(enabled)
    saveEchoGuardEnabled(enabled)
    clientRef.current?.setEchoGuardEnabled(enabled)
  }, [])

  const interruptAi = useCallback(() => {
    clientRef.current?.interruptAi()
  }, [])

  const setMode = useCallback(
    (nextMode: LiveVoiceMode) => {
      setModeState(nextMode)
      if (statusRef.current === 'connected') {
        void connect(nextMode)
      }
    },
    [connect],
  )

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev
      clientRef.current?.setMuted(next)
      return next
    })
  }, [])

  const clearTranscript = useCallback(() => {
    setTranscript([])
    lastRoleRef.current = null
  }, [])

  const registerCanvasSnapshotProvider = useCallback(
    (provider: CanvasSnapshotProvider | null) => {
      snapshotProviderRef.current = provider
      setHasCanvasProvider(Boolean(provider))
    },
    [],
  )

  const sendCanvasSnapshotNow = useCallback(
    async (withPrompt = false): Promise<boolean> => {
      const client = clientRef.current
      const provider = snapshotProviderRef.current
      if (!client || statusRef.current !== 'connected' || !provider) {
        return false
      }
      try {
        const jpegBase64 = await provider()
        if (!jpegBase64) return false
        const sent = client.sendCanvasSnapshot(jpegBase64)
        if (sent) {
          setLastSnapshotAt(Date.now())
          if (withPrompt) {
            client.sendTextHint(
              "Voici une capture de ma feuille actuelle de l'Atelier. Regarde-la et dis-moi ce que tu en penses.",
            )
          }
        }
        return sent
      } catch {
        return false
      }
    },
    [],
  )

  const notifyCanvasUpdated = useCallback(() => {
    if (statusRef.current !== 'connected' || !shareCanvasAutoRef.current) {
      return
    }
    if (autoSnapshotTimerRef.current !== null) {
      window.clearTimeout(autoSnapshotTimerRef.current)
    }
    autoSnapshotTimerRef.current = window.setTimeout(() => {
      autoSnapshotTimerRef.current = null
      void sendCanvasSnapshotNow(false)
    }, 2000)
  }, [sendCanvasSnapshotNow])

  return (
    <LiveMentorContext.Provider
      value={{
        status,
        isDockOpen,
        isExpanded,
        isMuted,
        isAiSpeaking,
        micLevel,
        mode,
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
        setEchoGuardEnabled,
        setShareCanvasAuto,
        connect,
        disconnect,
        interruptAi,
        toggleMute,
        clearTranscript,
        registerCanvasSnapshotProvider,
        notifyCanvasUpdated,
        sendCanvasSnapshotNow,
      }}
    >
      {children}
    </LiveMentorContext.Provider>
  )
}

export function useLiveMentor(): LiveMentorContextValue {
  const ctx = useContext(LiveMentorContext)
  if (!ctx) {
    throw new Error('useLiveMentor must be used inside LiveMentorProvider')
  }
  return ctx
}

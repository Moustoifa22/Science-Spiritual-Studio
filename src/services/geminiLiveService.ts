import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
  type Session,
} from '@google/genai'
import { getApiKey } from './geminiService'

const LIVE_MODEL_STORAGE_KEY = 'tafakkur_gemini_live_model_v1'
const ECHO_GUARD_STORAGE_KEY = 'tafakkur_live_echo_guard_v1'
export const DEFAULT_LIVE_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025'

export function getEchoGuardEnabled(): boolean {
  try {
    const saved = window.localStorage.getItem(ECHO_GUARD_STORAGE_KEY)
    if (saved === null) return true // Activé par défaut (mode Haut-parleur)
    return saved !== 'false'
  } catch {
    return true
  }
}

export function saveEchoGuardEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(ECHO_GUARD_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Ignore storage errors
  }
}

export const LIVE_MODEL_SUGGESTIONS = [
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-live-2.5-flash-native-audio',
  'gemini-4-live',
  'gemini-4-live-translate',
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
  'gemini-3.5-transcribe-live',
  'gemini-3.5-live-translate',
  'gemini-3-flash-live',
] as const

const DEPRECATED_INVALID_LIVE_MODELS = new Set([
  'gemini-3.5-flash-live',
])

export function getLiveModel(): string {
  try {
    const saved = window.localStorage.getItem(LIVE_MODEL_STORAGE_KEY)?.trim()
    if (!saved || DEPRECATED_INVALID_LIVE_MODELS.has(saved)) {
      return DEFAULT_LIVE_MODEL
    }
    return saved
  } catch {
    return DEFAULT_LIVE_MODEL
  }
}

export function saveLiveModel(model: string): void {
  const cleaned = model.trim() || DEFAULT_LIVE_MODEL
  try {
    window.localStorage.setItem(LIVE_MODEL_STORAGE_KEY, cleaned)
  } catch {
    // Ignore storage errors
  }
}

interface RawGeminiModelEntry {
  name?: string
  supportedGenerationMethods?: string[]
}

interface RawModelsListResponse {
  models?: RawGeminiModelEntry[]
  error?: { message?: string }
}

export interface DetectedLiveModelsResult {
  ok: boolean
  models: string[]
  apiVersionUsed?: 'v1beta' | 'v1alpha'
  error?: string
}

async function queryLiveModelsForVersion(
  apiKey: string,
  version: 'v1beta' | 'v1alpha',
): Promise<{ models: string[]; error?: string }> {
  try {
    const url = `https://generativelanguage.googleapis.com/${version}/models?pageSize=100&key=${encodeURIComponent(apiKey)}`
    const response = await fetch(url)
    const data = (await response.json()) as RawModelsListResponse
    if (!response.ok) {
      return {
        models: [],
        error: data?.error?.message || `HTTP ${response.status}`,
      }
    }
    const liveModels = (data.models ?? [])
      .filter((entry) =>
        Array.isArray(entry.supportedGenerationMethods) &&
        entry.supportedGenerationMethods.includes('bidiGenerateContent'),
      )
      .map((entry) => (entry.name ?? '').replace(/^models\//, '').trim())
      .filter((name) => name.length > 0)

    return { models: liveModels }
  } catch (err: unknown) {
    return {
      models: [],
      error: err instanceof Error ? err.message : 'Erreur réseau',
    }
  }
}

export async function fetchAvailableLiveModels(
  apiKey: string,
): Promise<DetectedLiveModelsResult> {
  const cleanedKey = apiKey.trim()
  if (!cleanedKey) {
    return {
      ok: false,
      models: [],
      error: 'Aucune clé API Gemini renseignée.',
    }
  }

  const beta = await queryLiveModelsForVersion(cleanedKey, 'v1beta')
  if (beta.models.length > 0) {
    return {
      ok: true,
      models: beta.models,
      apiVersionUsed: 'v1beta',
    }
  }

  const alpha = await queryLiveModelsForVersion(cleanedKey, 'v1alpha')
  if (alpha.models.length > 0) {
    return {
      ok: true,
      models: alpha.models,
      apiVersionUsed: 'v1alpha',
    }
  }

  return {
    ok: false,
    models: [],
    error:
      beta.error ||
      alpha.error ||
      'Aucun modèle compatible bidiGenerateContent détecté sur cette clé.',
  }
}

// Inline AudioWorkletProcessor (bundled as a Blob so it works 100% offline on GitHub Pages / PWA)
const PCM16_WORKLET_CODE = `
class Pcm16DownsamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.buffer = [];
    this.chunkSamples = 1600; // ~100ms at 16kHz
    this.srcIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }
    const channel = input[0];
    const ratio = sampleRate / this.targetRate;

    let sumSq = 0;
    for (let i = 0; i < channel.length; i++) {
      sumSq += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sumSq / channel.length);

    let pos = this.srcIndex;
    while (pos < channel.length) {
      const i0 = Math.floor(pos);
      const i1 = Math.min(i0 + 1, channel.length - 1);
      const frac = pos - i0;
      const sample = channel[i0] + (channel[i1] - channel[i0]) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      this.buffer.push(int16 | 0);
      pos += ratio;
    }
    this.srcIndex = pos - channel.length;

    if (this.buffer.length >= this.chunkSamples) {
      const out = new Int16Array(this.buffer.splice(0, this.chunkSamples));
      this.port.postMessage({ pcm: out.buffer, rms }, [out.buffer]);
    } else {
      this.port.postMessage({ rms });
    }
    return true;
  }
}
registerProcessor('pcm16-downsampler', Pcm16DownsamplerProcessor);
`

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

const NOISE_GATE_RMS = 0.012
const NOISE_GATE_HANGOVER_MS = 400
const MAX_CONSECUTIVE_SEND_ERRORS = 3
const SILENCE_PCM_BASE64 = arrayBufferToBase64(new Int16Array(1600).buffer)

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Int16Array(
    bytes.buffer,
    bytes.byteOffset,
    Math.floor(bytes.byteLength / 2),
  )
}

function parseSampleRate(mimeType?: string): number {
  if (!mimeType) return 24000
  const match = mimeType.match(/rate=(\d+)/i)
  if (match?.[1]) {
    const parsed = Number(match[1])
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000) {
      return parsed
    }
  }
  return 24000
}

function formatCloseDiagnostic(code?: number, reason?: string): string {
  if (code && reason) return `Code ${code} — ${reason}`
  if (code) return `Code WebSocket ${code}`
  if (reason) return reason
  return 'Fermeture WebSocket sans détail'
}

export interface LiveSessionCallbacks {
  onConnected?: () => void
  onDisconnected?: (reason?: string) => void
  onError?: (message: string) => void
  onMicLevel?: (level: number) => void
  onAiSpeakingChange?: (speaking: boolean) => void
  onTranscriptChunk?: (role: 'user' | 'model', text: string) => void
  onTurnComplete?: () => void
}

interface ConnectAttemptSpec {
  model: string
  apiVersion: 'v1beta' | 'v1alpha'
  includeTranscriptions: boolean
  includeAdvancedConfig: boolean
}

export class GeminiLiveClient {
  private session: Session | null = null
  private mediaStream: MediaStream | null = null
  private captureCtx: AudioContext | null = null
  private workletNode: AudioWorkletNode | null = null
  private playbackCtx: AudioContext | null = null
  private activeSources = new Set<AudioBufferSourceNode>()
  private nextPlayTime = 0
  private echoTailUntil = 0
  private voiceActiveUntil = 0
  private lastAudioChunkAt = 0
  private consecutiveSendErrors = 0
  private turnCompleteCleanupTimer: number | null = null
  private echoGuardEnabled = getEchoGuardEnabled()
  private muted = false
  private isClosing = false
  private callbacks: LiveSessionCallbacks = {}

  public setMuted(muted: boolean): void {
    this.muted = muted
    if (muted) {
      this.callbacks.onMicLevel?.(0)
    }
  }

  public setEchoGuardEnabled(enabled: boolean): void {
    this.echoGuardEnabled = enabled
    saveEchoGuardEnabled(enabled)
    if (!enabled) {
      this.echoTailUntil = 0
    }
  }

  public interruptAi(): void {
    this.stopPlayback()
    this.echoTailUntil = 0
  }

  private clearTurnCompleteCleanupTimer(): void {
    if (this.turnCompleteCleanupTimer !== null) {
      window.clearTimeout(this.turnCompleteCleanupTimer)
      this.turnCompleteCleanupTimer = null
    }
  }

  private isPlaybackOrCooldownActive(): boolean {
    const now = performance.now()

    // Garde-fou anti-deadlock : si l'AudioContext est suspendu/bloqué, tente de le relancer
    // et ne bloque jamais le micro plus de 1,5 s après le dernier chunk reçu.
    if (this.playbackCtx && this.playbackCtx.state !== 'running') {
      void this.playbackCtx.resume()
      if (this.lastAudioChunkAt > 0 && now - this.lastAudioChunkAt > 1500) {
        this.stopPlayback()
        this.echoTailUntil = 0
        return false
      }
    }

    // Garde-fou si un onended navigateur ne s'est pas déclenché après la fin réelle du buffer
    if (
      this.activeSources.size > 0 &&
      this.playbackCtx &&
      this.playbackCtx.currentTime >= this.nextPlayTime + 0.5 &&
      this.lastAudioChunkAt > 0 &&
      now - this.lastAudioChunkAt > 1500
    ) {
      this.stopPlayback()
      this.echoTailUntil = 0
      return false
    }

    if (this.activeSources.size > 0) return true
    if (this.playbackCtx && this.playbackCtx.currentTime < this.nextPlayTime) {
      return true
    }
    return now < this.echoTailUntil
  }

  public isConnected(): boolean {
    return this.session !== null
  }

  private async trySingleConnect(
    apiKey: string,
    spec: ConnectAttemptSpec,
    systemInstruction: string,
  ): Promise<{
    session?: Session
    closeCode?: number
    closeReason?: string
    errorDetail?: string
  }> {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: spec.apiVersion },
    })

    let closeCode: number | undefined
    let closeReason: string | undefined
    let setupCompleted = false

    const config = {
      responseModalities: [Modality.AUDIO],
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      ...(spec.includeTranscriptions
        ? {
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          }
        : {}),
      ...(spec.includeAdvancedConfig
        ? {
            realtimeInputConfig: {
              automaticActivityDetection: {
                disabled: false,
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                silenceDurationMs: 550,
                prefixPaddingMs: 120,
              },
            },
            contextWindowCompression: {
              slidingWindow: {},
            },
          }
        : {}),
    }

    try {
      const session = await ai.live.connect({
        model: spec.model,
        config,
        callbacks: {
          onopen: () => {
            setupCompleted = true
            this.callbacks.onConnected?.()
          },
          onmessage: (message: LiveServerMessage) => {
            this.handleServerMessage(message)
          },
          onerror: (event: ErrorEvent) => {
            // Do not overwrite an active setup retry or a real onclose reason
            if (!setupCompleted || this.isClosing) return
            if (closeCode || closeReason) return
            const detail = event?.message?.trim()
            if (detail && detail.toLowerCase() !== 'websocket error') {
              this.callbacks.onError?.(
                `Erreur Gemini Live (${spec.model}) : ${detail}`,
              )
            }
          },
          onclose: (event: CloseEvent) => {
            closeCode = event?.code
            closeReason = event?.reason?.trim() || undefined
            if (setupCompleted && !this.isClosing) {
              const diag = formatCloseDiagnostic(closeCode, closeReason)
              if (closeCode && closeCode !== 1000) {
                this.callbacks.onError?.(
                  `Session Live interrompue (${spec.model} / ${spec.apiVersion}) : ${diag}`,
                )
              }
              void this.disconnect(closeReason)
            }
          },
        },
      })

      return { session }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur WebSocket'
      const diag =
        closeCode || closeReason
          ? formatCloseDiagnostic(closeCode, closeReason)
          : msg
      return {
        closeCode,
        closeReason,
        errorDetail: diag,
      }
    }
  }

  public async connect(
    systemInstruction: string,
    callbacks: LiveSessionCallbacks,
  ): Promise<void> {
    this.callbacks = callbacks
    this.isClosing = false
    this.voiceActiveUntil = 0
    this.lastAudioChunkAt = 0
    this.consecutiveSendErrors = 0
    this.clearTurnCompleteCleanupTimer()

    const apiKey = getApiKey()
    if (!apiKey) {
      const msg =
        'Aucune clé API Gemini enregistrée. Configurez-la dans l’onglet Paramètres.'
      callbacks.onError?.(msg)
      throw new Error(msg)
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      const msg =
        'Votre navigateur ne supporte pas la capture micro (HTTPS requis).'
      callbacks.onError?.(msg)
      throw new Error(msg)
    }

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
          channelCount: 1,
        },
      })
    } catch (err: unknown) {
      const name = err instanceof DOMException ? err.name : ''
      let msg = 'Impossible d’accéder au microphone.'
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        msg =
          'Accès au microphone refusé. Autorisez le micro dans les paramètres du navigateur.'
      } else if (name === 'NotFoundError') {
        msg = 'Aucun microphone détecté sur cet appareil.'
      }
      callbacks.onError?.(msg)
      await this.disconnect()
      throw new Error(msg)
    }

    try {
      this.captureCtx = new AudioContext()
      this.playbackCtx = new AudioContext({ sampleRate: 24000 })
      if (this.captureCtx.state === 'suspended') {
        await this.captureCtx.resume()
      }
      if (this.playbackCtx.state === 'suspended') {
        await this.playbackCtx.resume()
      }

      // Auto-detect valid bidiGenerateContent models for this API key
      const detected = await fetchAvailableLiveModels(apiKey)
      const preferredModel = getLiveModel()

      const orderedModels: string[] = []
      const pushUnique = (m: string) => {
        if (m && !orderedModels.includes(m)) orderedModels.push(m)
      }
      const isSpecializedModel = (m: string) => /translate|transcribe/i.test(m)

      if (detected.ok && detected.models.length > 0) {
        if (detected.models.includes(preferredModel)) {
          pushUnique(preferredModel)
        }
        // Priorise les modèles conversationnels Live avant les variantes spécialisées (Translate / Transcribe)
        for (const m of detected.models) {
          if (!isSpecializedModel(m)) pushUnique(m)
        }
        for (const m of detected.models) {
          if (isSpecializedModel(m)) pushUnique(m)
        }
        pushUnique(preferredModel)
      } else {
        pushUnique(preferredModel)
      }

      // Ajoute le reste de la gamme Live connue en repli sans doublon
      for (const m of LIVE_MODEL_SUGGESTIONS) {
        if (!isSpecializedModel(m)) pushUnique(m)
      }
      for (const m of LIVE_MODEL_SUGGESTIONS) {
        if (isSpecializedModel(m)) pushUnique(m)
      }

      const primaryVersion: 'v1beta' | 'v1alpha' =
        detected.apiVersionUsed ?? 'v1beta'
      const secondaryVersion: 'v1beta' | 'v1alpha' =
        primaryVersion === 'v1beta' ? 'v1alpha' : 'v1beta'

      let lastDiagnostic = ''
      let lastModelTried = orderedModels[0] ?? preferredModel

      for (const candidateModel of orderedModels) {
        lastModelTried = candidateModel

        // Attempt 1: primary API version with transcriptions + VAD + context compression
        const res1 = await this.trySingleConnect(
          apiKey,
          {
            model: candidateModel,
            apiVersion: primaryVersion,
            includeTranscriptions: true,
            includeAdvancedConfig: true,
          },
          systemInstruction,
        )
        if (res1.session) {
          this.session = res1.session
          if (candidateModel !== preferredModel) saveLiveModel(candidateModel)
          break
        }
        lastDiagnostic = res1.errorDetail || lastDiagnostic

        // Si le modèle est introuvable (1008) sur la version principale, tente directement la version secondaire
        if (res1.closeCode !== 1008) {
          // Attempt 2: fallback without VAD / contextWindowCompression (if rejected by model)
          const res2 = await this.trySingleConnect(
            apiKey,
            {
              model: candidateModel,
              apiVersion: primaryVersion,
              includeTranscriptions: true,
              includeAdvancedConfig: false,
            },
            systemInstruction,
          )
          if (res2.session) {
            this.session = res2.session
            if (candidateModel !== preferredModel) saveLiveModel(candidateModel)
            break
          }
          lastDiagnostic = res2.errorDetail || lastDiagnostic

          // Attempt 3: minimal setup (without transcriptions)
          const res3 = await this.trySingleConnect(
            apiKey,
            {
              model: candidateModel,
              apiVersion: primaryVersion,
              includeTranscriptions: false,
              includeAdvancedConfig: false,
            },
            systemInstruction,
          )
          if (res3.session) {
            this.session = res3.session
            if (candidateModel !== preferredModel) saveLiveModel(candidateModel)
            break
          }
          lastDiagnostic = res3.errorDetail || lastDiagnostic
        }

        // Attempt 4: alternate API version (v1alpha <-> v1beta) with minimal setup
        const res4 = await this.trySingleConnect(
          apiKey,
          {
            model: candidateModel,
            apiVersion: secondaryVersion,
            includeTranscriptions: false,
            includeAdvancedConfig: false,
          },
          systemInstruction,
        )
        if (res4.session) {
          this.session = res4.session
          if (candidateModel !== preferredModel) saveLiveModel(candidateModel)
          break
        }
        lastDiagnostic = res4.errorDetail || lastDiagnostic
      }

      if (!this.session) {
        const msg = `Connexion Gemini Live refusée (${lastModelTried}) : ${lastDiagnostic || 'Aucun modèle Live compatible.'}`
        callbacks.onError?.(msg)
        await this.disconnect()
        throw new Error(msg)
      }

      // Start inline AudioWorklet for 16kHz PCM capture
      const blob = new Blob([PCM16_WORKLET_CODE], {
        type: 'application/javascript',
      })
      const workletUrl = URL.createObjectURL(blob)
      try {
        await this.captureCtx.audioWorklet.addModule(workletUrl)
      } finally {
        URL.revokeObjectURL(workletUrl)
      }

      const source = this.captureCtx.createMediaStreamSource(this.mediaStream)
      this.workletNode = new AudioWorkletNode(
        this.captureCtx,
        'pcm16-downsampler',
      )

      this.workletNode.port.onmessage = (evt: MessageEvent) => {
        const data = evt.data as { pcm?: ArrayBuffer; rms?: number }
        const now = performance.now()
        const rms = typeof data.rms === 'number' ? data.rms : 0
        const blockedByEchoGuard =
          this.echoGuardEnabled && this.isPlaybackOrCooldownActive()

        // Noise Gate avec hangover 400 ms pour ne jamais couper la fin d'un mot
        if (!this.muted && !blockedByEchoGuard && rms >= NOISE_GATE_RMS) {
          this.voiceActiveUntil = now + NOISE_GATE_HANGOVER_MS
        }

        const isVoiceOpen =
          !this.muted && !blockedByEchoGuard && now <= this.voiceActiveUntil

        if (typeof data.rms === 'number') {
          const normalized = isVoiceOpen ? Math.min(1, rms * 5.5) : 0
          this.callbacks.onMicLevel?.(normalized)
        }

        if (data.pcm && this.session && !this.isClosing) {
          // Sous le seuil (hors hangover) ou pendant l'anti-écho/mute :
          // on envoie un silence numérique pur afin que le VAD serveur déclenche immédiatement.
          const base64 = isVoiceOpen
            ? arrayBufferToBase64(data.pcm)
            : SILENCE_PCM_BASE64
          try {
            this.session.sendRealtimeInput({
              audio: {
                data: base64,
                mimeType: 'audio/pcm;rate=16000',
              },
            })
            this.consecutiveSendErrors = 0
          } catch (err: unknown) {
            if (this.isClosing) return
            this.consecutiveSendErrors += 1
            if (this.consecutiveSendErrors >= MAX_CONSECUTIVE_SEND_ERRORS) {
              const detail =
                err instanceof Error ? err.message : 'Erreur d’envoi WebSocket'
              this.callbacks.onError?.(
                `Connexion Live perdue (${detail}). Cliquez sur Reconnecter.`,
              )
              void this.disconnect('send_error')
            }
          }
        }
      }

      source.connect(this.workletNode)
      const silentGain = this.captureCtx.createGain()
      silentGain.gain.value = 0
      this.workletNode.connect(silentGain)
      silentGain.connect(this.captureCtx.destination)
    } catch (err: unknown) {
      if (!this.isClosing) {
        const detail = err instanceof Error ? err.message : 'Erreur inconnue'
        callbacks.onError?.(detail)
        await this.disconnect()
      }
      throw err
    }
  }

  public sendCanvasSnapshot(base64Jpeg: string): boolean {
    if (!this.session || !base64Jpeg.trim()) return false
    const commaIdx = base64Jpeg.indexOf(',')
    const cleanData =
      base64Jpeg.startsWith('data:') && commaIdx !== -1
        ? base64Jpeg.slice(commaIdx + 1)
        : base64Jpeg.trim()

    try {
      this.session.sendRealtimeInput({
        video: {
          data: cleanData,
          mimeType: 'image/jpeg',
        },
      })
      return true
    } catch {
      return false
    }
  }

  public sendTextHint(text: string): boolean {
    if (!this.session || !text.trim()) return false
    try {
      this.session.sendRealtimeInput({ text: text.trim() })
      return true
    } catch {
      return false
    }
  }

  public commitUserTurn(): boolean {
    if (!this.session || this.isClosing) return false
    this.stopPlayback()
    this.echoTailUntil = 0
    this.voiceActiveUntil = 0
    try {
      this.session.sendRealtimeInput({ audioStreamEnd: true })
      this.consecutiveSendErrors = 0
      return true
    } catch {
      return false
    }
  }

  public stopPlayback(): void {
    this.clearTurnCompleteCleanupTimer()
    for (const source of this.activeSources) {
      try {
        source.stop()
      } catch {
        // Already stopped
      }
      source.disconnect()
    }
    this.activeSources.clear()
    this.nextPlayTime = 0
    this.callbacks.onAiSpeakingChange?.(false)
  }

  private handleServerMessage(message: LiveServerMessage): void {
    const content = message.serverContent
    if (!content) return

    if (content.interrupted) {
      this.stopPlayback()
      return
    }

    if (content.inputTranscription?.text) {
      this.callbacks.onTranscriptChunk?.('user', content.inputTranscription.text)
    }

    if (content.outputTranscription?.text) {
      this.callbacks.onTranscriptChunk?.('model', content.outputTranscription.text)
    }

    const parts = content.modelTurn?.parts ?? []
    for (const part of parts) {
      const inline = part.inlineData
      if (inline?.data && inline.mimeType?.includes('audio/pcm')) {
        const rate = parseSampleRate(inline.mimeType)
        this.enqueuePcmPlayback(inline.data, rate)
      }
    }

    if (content.turnComplete) {
      this.callbacks.onTurnComplete?.()
      // Nettoyage de sécurité si un onended audio n'est pas déclenché par le navigateur
      this.clearTurnCompleteCleanupTimer()
      const remainingMs = this.playbackCtx
        ? Math.max(0, (this.nextPlayTime - this.playbackCtx.currentTime) * 1000)
        : 0
      const safetyDelay = Math.min(3500, Math.max(600, Math.round(remainingMs + 500)))
      this.turnCompleteCleanupTimer = window.setTimeout(() => {
        this.turnCompleteCleanupTimer = null
        if (this.activeSources.size > 0) {
          const ctxStopped =
            !this.playbackCtx ||
            this.playbackCtx.state !== 'running' ||
            this.playbackCtx.currentTime >= this.nextPlayTime - 0.05
          if (ctxStopped) {
            this.stopPlayback()
            this.echoTailUntil = performance.now() + 350
          }
        }
      }, safetyDelay)
    }
  }

  private enqueuePcmPlayback(base64Data: string, sampleRate: number): void {
    if (!this.playbackCtx) return
    this.clearTurnCompleteCleanupTimer()
    this.lastAudioChunkAt = performance.now()
    if (this.playbackCtx.state === 'suspended') {
      void this.playbackCtx.resume()
    }

    const int16 = base64ToInt16Array(base64Data)
    if (int16.length === 0) return

    const float32 = new Float32Array(int16.length)
    for (let i = 0; i < int16.length; i += 1) {
      float32[i] = int16[i] / 0x8000
    }

    const buffer = this.playbackCtx.createBuffer(1, float32.length, sampleRate)
    buffer.getChannelData(0).set(float32)

    const source = this.playbackCtx.createBufferSource()
    source.buffer = buffer
    source.connect(this.playbackCtx.destination)

    const now = this.playbackCtx.currentTime
    if (this.nextPlayTime < now + 0.015) {
      this.nextPlayTime = now + 0.02
    }

    const startTime = this.nextPlayTime
    this.nextPlayTime += buffer.duration

    this.activeSources.add(source)
    this.callbacks.onAiSpeakingChange?.(true)

    source.onended = () => {
      this.activeSources.delete(source)
      if (this.activeSources.size === 0) {
        // 450 ms acoustic echo cooldown before reopening mic in speaker mode
        this.echoTailUntil = performance.now() + 450
        this.callbacks.onAiSpeakingChange?.(false)
      }
    }

    source.start(startTime)
  }

  public async disconnect(reason?: string): Promise<void> {
    if (this.isClosing) return
    this.isClosing = true

    this.stopPlayback()

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null
        this.workletNode.disconnect()
      } catch {
        // Ignore
      }
      this.workletNode = null
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop()
        } catch {
          // Ignore
        }
      }
      this.mediaStream = null
    }

    if (this.captureCtx) {
      try {
        await this.captureCtx.close()
      } catch {
        // Ignore
      }
      this.captureCtx = null
    }

    if (this.playbackCtx) {
      try {
        await this.playbackCtx.close()
      } catch {
        // Ignore
      }
      this.playbackCtx = null
    }

    if (this.session) {
      try {
        this.session.close()
      } catch {
        // Ignore
      }
      this.session = null
    }

    this.callbacks.onMicLevel?.(0)
    this.callbacks.onAiSpeakingChange?.(false)
    this.callbacks.onDisconnected?.(reason)
  }
}

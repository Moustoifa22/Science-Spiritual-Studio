import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Radio,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react'
import {
  clearApiKey,
  GEMINI_FALLBACK_MODELS,
  getApiKey,
  getSelectedModel,
  saveApiKey,
  saveSelectedModel,
  testGeminiConnection,
  type GeminiConnectionTestResult,
} from '../services/geminiService'
import {
  fetchAvailableLiveModels,
  getLiveModel,
  LIVE_MODEL_SUGGESTIONS,
  saveLiveModel,
} from '../services/geminiLiveService'

export interface SettingsViewProps {
  onApiKeyChange?: () => void
}

const MODEL_OPTIONS: Array<{ value: string; label: string; hint: string }> = [
  {
    value: 'auto',
    label: 'Automatique (recommandé)',
    hint: 'Essaie la chaîne de fallback dans l’ordre optimal',
  },
  ...GEMINI_FALLBACK_MODELS.map((model, index) => ({
    value: model,
    label: model,
    hint: index === 0 ? 'Modèle principal Free Tier' : `Modèle de secours n°${index}`,
  })),
]

export function SettingsView({ onApiKeyChange }: SettingsViewProps) {
  const [apiKeyInput, setApiKeyInput] = useState<string>(() => getApiKey())
  const [hasSavedKey, setHasSavedKey] = useState<boolean>(() => Boolean(getApiKey()))
  const [showKey, setShowKey] = useState(false)
  const [selectedModel, setSelectedModel] = useState<string>(() => getSelectedModel())
  const [liveModel, setLiveModel] = useState<string>(() => getLiveModel())
  const [detectedLiveModels, setDetectedLiveModels] = useState<string[]>([])
  const [isDetectingLive, setIsDetectingLive] = useState(false)
  const [liveModelNotice, setLiveModelNotice] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)

  const handleDetectLiveModels = useCallback(async (silent = false) => {
    const key = getApiKey()
    if (!key) {
      if (!silent) {
        setLiveModelNotice('Enregistrez d’abord une clé API Gemini.')
      }
      return
    }
    setIsDetectingLive(true)
    if (!silent) setLiveModelNotice(null)
    try {
      const res = await fetchAvailableLiveModels(key)
      if (res.ok && res.models.length > 0) {
        setDetectedLiveModels(res.models)
        if (!res.models.includes(getLiveModel())) {
          setLiveModel(res.models[0])
          saveLiveModel(res.models[0])
        }
        if (!silent) {
          setLiveModelNotice(
            `${res.models.length} ${res.models.length > 1 ? 'modèles Live détectés' : 'modèle Live détecté'} (${res.apiVersionUsed}).`,
          )
        }
      } else if (!silent) {
        setLiveModelNotice(res.error || 'Aucun modèle Live détecté.')
      }
    } finally {
      setIsDetectingLive(false)
    }
  }, [])

  useEffect(() => {
    if (getApiKey()) {
      void handleDetectLiveModels(true)
    }
  }, [handleDetectLiveModels])
  const [isTesting, setIsTesting] = useState(false)
  const [testResult, setTestResult] = useState<GeminiConnectionTestResult | null>(null)

  const handleSaveKey = (event: React.FormEvent) => {
    event.preventDefault()
    saveApiKey(apiKeyInput)
    const nowSaved = Boolean(getApiKey())
    setHasSavedKey(nowSaved)
    setSaveNotice(
      nowSaved
        ? 'Clé API enregistrée localement sur cet appareil.'
        : 'Clé API effacée.',
    )
    setTestResult(null)
    onApiKeyChange?.()
    window.setTimeout(() => setSaveNotice(null), 3000)
  }

  const handleClearKey = () => {
    clearApiKey()
    setApiKeyInput('')
    setHasSavedKey(false)
    setTestResult(null)
    setSaveNotice('Clé API supprimée du stockage local.')
    onApiKeyChange?.()
    window.setTimeout(() => setSaveNotice(null), 3000)
  }

  const handleModelChange = (model: string) => {
    setSelectedModel(model)
    saveSelectedModel(model)
    setTestResult(null)
  }

  const handleSaveLiveModel = (nextModel?: string) => {
    const value = (nextModel ?? liveModel).trim()
    setLiveModel(value)
    saveLiveModel(value)
    setLiveModelNotice('Modèle Live enregistré.')
    window.setTimeout(() => setLiveModelNotice(null), 2200)
  }

  const handleTestConnection = async () => {
    if (apiKeyInput.trim() && apiKeyInput.trim() !== getApiKey()) {
      saveApiKey(apiKeyInput)
      setHasSavedKey(Boolean(getApiKey()))
      onApiKeyChange?.()
    }

    setIsTesting(true)
    setTestResult(null)
    try {
      const result = await testGeminiConnection()
      setTestResult(result)
    } finally {
      setIsTesting(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1.5">
        <p className="text-xs font-medium tracking-widest text-emerald-400 uppercase">
          Configuration locale
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100 md:text-3xl">
          Paramètres
        </h1>
        <p className="text-sm text-slate-400">
          Gérez votre clé API Gemini et le choix du modèle. Toutes vos données restent
          stockées localement dans votre navigateur.
        </p>
      </header>

      {/* Clé API Gemini */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 md:p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/20 bg-emerald-500/10 text-emerald-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-medium text-slate-100">Clé API Gemini</h2>
              <p className="text-xs text-slate-400">
                Stockée uniquement dans <code className="text-amber-300">localStorage</code>
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              hasSavedKey
                ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-400/25 bg-amber-500/10 text-amber-300'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                hasSavedKey ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            {hasSavedKey ? 'Configurée' : 'Non configurée'}
          </span>
        </div>

        <form onSubmit={handleSaveKey} className="space-y-4">
          <div className="relative">
            <label htmlFor="gemini-api-key" className="sr-only">
              Clé API Gemini
            </label>
            <input
              id="gemini-api-key"
              type={showKey ? 'text' : 'password'}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="AIzaSy..."
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F17] py-3 pr-12 pl-4 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? 'Masquer la clé API' : 'Afficher la clé API'}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-2 text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-200"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-medium text-slate-950 transition-colors hover:bg-emerald-400 active:scale-[0.99]"
            >
              <Save className="h-4 w-4" />
              Enregistrer la clé
            </button>

            {hasSavedKey && (
              <button
                type="button"
                onClick={handleClearKey}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-slate-300 transition-colors hover:border-rose-400/30 hover:bg-rose-500/10 hover:text-rose-200"
              >
                <Trash2 className="h-4 w-4" />
                Effacer
              </button>
            )}

            {saveNotice && (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
                <ShieldCheck className="h-4 w-4" />
                {saveNotice}
              </span>
            )}
          </div>
        </form>
      </section>

      {/* Sélecteur de modèle & chaîne de fallback */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 md:p-6">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-amber-300">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-medium text-slate-100">Modèle Gemini</h2>
            <p className="text-xs text-slate-400">
              Bascule automatiquement sur la chaîne de secours en cas de quota (429),
              indisponibilité (503 / 404) ou délai dépassé.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <label htmlFor="gemini-model-select" className="block text-xs font-medium text-slate-300">
            Modèle préféré
          </label>
          <select
            id="gemini-model-select"
            value={selectedModel}
            onChange={(e) => handleModelChange(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-3 text-sm text-slate-100 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
          >
            {MODEL_OPTIONS.map((option) => (
              <option key={option.value} value={option.value} className="bg-[#131A26]">
                {option.label} — {option.hint}
              </option>
            ))}
          </select>

          <div className="rounded-xl border border-white/10 bg-[#0B0F17]/70 p-3.5">
            <p className="mb-2 text-xs font-medium text-slate-400">
              Chaîne de fallback ordonnée :
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {GEMINI_FALLBACK_MODELS.map((model, index) => (
                <div key={model} className="inline-flex items-center gap-1.5">
                  <span
                    className={`rounded-lg border px-2 py-0.5 font-mono text-xs ${
                      selectedModel === model
                        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/10 bg-white/5 text-slate-300'
                    }`}
                  >
                    {model}
                  </span>
                  {index < GEMINI_FALLBACK_MODELS.length - 1 && (
                    <span className="text-xs text-slate-500">→</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Modèle Live (Voix temps réel) */}
          <div className="border-t border-white/10 pt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-emerald-400" />
                <label
                  htmlFor="gemini-live-model-input"
                  className="text-xs font-medium text-slate-200"
                >
                  Modèle Live (Mentor vocal temps réel)
                </label>
              </div>
              <button
                type="button"
                disabled={isDetectingLive}
                onClick={() => void handleDetectLiveModels(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/20 disabled:opacity-50"
              >
                {isDetectingLive ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>Détecter les modèles Live</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="gemini-live-model-input"
                type="text"
                value={liveModel}
                onChange={(e) => setLiveModel(e.target.value)}
                onBlur={() => handleSaveLiveModel()}
                placeholder="gemini-2.5-flash-native-audio-preview-12-2025"
                spellCheck={false}
                className="min-w-[220px] flex-1 rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleSaveLiveModel()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25"
              >
                <Save className="h-3.5 w-3.5" />
                Enregistrer
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">
                {detectedLiveModels.length > 0
                  ? 'Détectés sur votre clé :'
                  : 'Suggestions :'}
              </span>
              {(detectedLiveModels.length > 0
                ? detectedLiveModels
                : LIVE_MODEL_SUGGESTIONS
              ).map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => handleSaveLiveModel(suggestion)}
                  className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                    liveModel === suggestion
                      ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {suggestion}
                </button>
              ))}
              {liveModelNotice && (
                <span className="ml-1 text-[11px] text-emerald-300">
                  {liveModelNotice}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Test de connexion */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 md:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200">
              <Wifi className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-medium text-slate-100">Test de connexion</h2>
              <p className="text-xs text-slate-400">
                Envoie une requête minimale (<code className="text-amber-300">OK</code>) pour
                vérifier votre clé et la chaîne de modèles.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleTestConnection}
            disabled={isTesting}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-4 py-2.5 text-sm font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isTesting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Test en cours…
              </>
            ) : (
              <>
                <Wifi className="h-4 w-4" />
                Tester la connexion
              </>
            )}
          </button>
        </div>

        {testResult && (
          <div
            role="status"
            className={`mt-4 flex items-start gap-3 rounded-xl border p-4 text-sm ${
              testResult.ok
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            ) : (
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            )}
            <div className="space-y-1">
              <p className="font-medium">{testResult.message}</p>
              {testResult.modelUsed && (
                <p className="text-xs text-emerald-300/90">
                  Modèle ayant répondu :{' '}
                  <code className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-amber-300">
                    {testResult.modelUsed}
                  </code>
                </p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

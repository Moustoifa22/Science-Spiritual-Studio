import { MENTOR_SYSTEM_PROMPT, SESSION_FORMAT_INSTRUCTION } from '../data/mentorPrompt'
import type {
  AtelierRecallFeedback,
  CognitiveJourney,
  DemonstrationChallenge,
  ExplorationSession,
  FeynmanOralVerdict,
  ModelingStepBlock,
  ScienceDomainId,
  SessionMessage,
} from '../engine/sessionTypes'

const API_KEY_STORAGE_KEY = 'tafakkur_gemini_api_key_v1'
const MODEL_STORAGE_KEY = 'tafakkur_gemini_model_v1'
const DEFAULT_MODEL_SELECTION = 'auto'
const DEFAULT_TIMEOUT_MS = 25000

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

export const GEMINI_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const

export type GeminiFallbackModel = (typeof GEMINI_FALLBACK_MODELS)[number]

export interface CallGeminiParams {
  prompt: string
  systemInstruction?: string
  imageBase64?: string
  mimeType?: string
  expectJson?: boolean
  maxOutputTokens?: number
  timeoutMs?: number
}

export interface CallGeminiChatParams {
  history: SessionMessage[]
  systemInstruction?: string
  maxOutputTokens?: number
  timeoutMs?: number
}

export interface GeminiCallResult {
  ok: boolean
  text?: string
  modelUsed?: string
  error?: string
}

export interface GeminiConnectionTestResult {
  ok: boolean
  modelUsed?: string
  message: string
}

export interface GenerateSessionResult {
  ok: boolean
  session?: ExplorationSession
  error?: string
}

export type VisionActionMode = 'full' | 'verify' | 'explain' | 'latex'

export interface AnalyzeDemonstrationParams {
  imageBase64: string
  mimeType: string
  challengeContext?: string
  userNote?: string
  actionMode?: VisionActionMode
}

const VISION_CORRECTION_SYSTEM_PROMPT = `Tu es le Mentor de Tafakkur Lab spécialisé dans la lecture et la correction bienveillante de démonstrations manuscrites (équations mathématiques, physique, thermodynamique, circuits électriques, schémas de mécanique des fluides, calculs d'ingénierie).

Consignes impératives :
- Lis attentivement toute l'image (équations manuscrites, schémas, flèches, unités, étapes intermédiaires).
- Réponds en français clair et rigoureux, en utilisant du LaTeX propre ($...$ en inline et $$...$$ en display).
- Ne reste jamais vague : cite les expressions exactes vues sur la feuille.
- Structure OBLIGATOIREMENT ta réponse en exactement 4 sections courtes avec ces titres exacts :

### 1. Lecture de ta feuille
Résume brièvement et fidèlement ce que tu as déchiffré (équations, données, schéma) pour confirmer qu'il n'y a pas d'erreur de lecture.

### 2. Ce qui est juste
Valide précisément les étapes, hypothèses, lois ou formules correctes.

### 3. Point à corriger
Pointe précisément la première erreur rencontrée (signe, facteur $\\sqrt{3}$, unité, dérivée, intégrale, hypothèse oubliée) — ou félicite clairement si la démonstration est complète et exacte.

### 4. Prochaine piste
Donne une piste socratique courte pour permettre à l'utilisateur d'avancer par lui-même sans dévoiler toute la fin.`

const LASSO_VERIFY_SYSTEM_PROMPT = `Tu es le Mentor de Tafakkur Lab. L'utilisateur a entouré au Lasso une partie précise de sa feuille (un calcul, une équation ou une étape).
Réponds en français de façon concise et rigoureuse avec du LaTeX ($...$ / $$...$$) :
1. **Ce que je lis** : transcris brièvement l'expression entourée.
2. **Vérification** : indique clairement si c'est juste ou s'il y a une erreur (signe, facteur, dérivée, unité, hypothèse) et donne la correction exacte.`

const LASSO_EXPLAIN_SYSTEM_PROMPT = `Tu es le Mentor de Tafakkur Lab. L'utilisateur a entouré au Lasso une étape ou un schéma qu'il souhaite comprendre.
Réponds en français de façon pédagogique, claire et concise avec du LaTeX ($...$ / $$...$$) :
- Explique le sens physique ou mathématique de cette étape et le passage d'une ligne à l'autre.`

const LASSO_LATEX_SYSTEM_PROMPT = `Tu es un assistant de transcription mathématique et scientifique de haute précision.
Transcris fidèlement les équations ou expressions manuscrites présentes dans l'image en LaTeX propre.
Réponds d'abord par un bloc de code \`\`\`latex ... \`\`\` contenant uniquement le code LaTeX prêt à copier, puis affiche en dessous le rendu formaté entre \`$$...$$\` pour vérification.`

interface GeminiApiErrorBody {
  error?: {
    code?: number
    message?: string
    status?: string
  }
}

interface GeminiApiSuccessBody {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
      }>
    }
    finishReason?: string
  }>
  promptFeedback?: {
    blockReason?: string
  }
}

const FALLBACK_HTTP_STATUSES = new Set([404, 429, 503])

function safeGetStorageItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSetStorageItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function safeRemoveStorageItem(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Ignore storage errors
  }
}

export function getApiKey(): string {
  return (safeGetStorageItem(API_KEY_STORAGE_KEY) ?? '').trim()
}

export function saveApiKey(key: string): void {
  const cleaned = key.trim()
  if (!cleaned) {
    clearApiKey()
    return
  }
  safeSetStorageItem(API_KEY_STORAGE_KEY, cleaned)
}

export function clearApiKey(): void {
  safeRemoveStorageItem(API_KEY_STORAGE_KEY)
}

export function getSelectedModel(): string {
  const saved = (safeGetStorageItem(MODEL_STORAGE_KEY) ?? '').trim()
  return saved || DEFAULT_MODEL_SELECTION
}

export function saveSelectedModel(model: string): void {
  const cleaned = model.trim() || DEFAULT_MODEL_SELECTION
  safeSetStorageItem(MODEL_STORAGE_KEY, cleaned)
}

function buildModelSequence(selectedModel: string): string[] {
  if (!selectedModel || selectedModel === 'auto') {
    return [...GEMINI_FALLBACK_MODELS]
  }
  const rest = GEMINI_FALLBACK_MODELS.filter((m) => m !== selectedModel)
  return [selectedModel, ...rest]
}

function normalizeBase64(raw: string): string {
  const commaIndex = raw.indexOf(',')
  if (raw.startsWith('data:') && commaIndex !== -1) {
    return raw.slice(commaIndex + 1)
  }
  return raw.trim()
}

function attachCommonConfig(
  body: Record<string, unknown>,
  options: {
    systemInstruction?: string
    expectJson?: boolean
    maxOutputTokens?: number
  },
): Record<string, unknown> {
  if (options.systemInstruction?.trim()) {
    body.system_instruction = {
      parts: [{ text: options.systemInstruction.trim() }],
    }
  }

  const generationConfig: Record<string, unknown> = {}
  if (options.expectJson) {
    generationConfig.responseMimeType = 'application/json'
    generationConfig.temperature = 0.4
  }
  if (typeof options.maxOutputTokens === 'number' && options.maxOutputTokens > 0) {
    generationConfig.maxOutputTokens = options.maxOutputTokens
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig
  }

  return body
}

function buildRequestBody(params: CallGeminiParams): Record<string, unknown> {
  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }]

  if (params.imageBase64) {
    parts.push({
      inline_data: {
        mime_type: params.mimeType || 'image/png',
        data: normalizeBase64(params.imageBase64),
      },
    })
  }

  return attachCommonConfig(
    {
      contents: [
        {
          role: 'user',
          parts,
        },
      ],
    },
    params,
  )
}

function buildChatRequestBody(params: CallGeminiChatParams): Record<string, unknown> {
  const contents = params.history
    .filter((entry) => entry.text.trim().length > 0)
    .map((entry) => ({
      role: entry.role === 'model' ? 'model' : 'user',
      parts: [{ text: entry.text }],
    }))

  return attachCommonConfig({ contents }, params)
}

async function executeGeminiRequest(
  requestBody: Record<string, unknown>,
  timeoutMs: number,
): Promise<GeminiCallResult> {
  const apiKey = getApiKey()
  if (!apiKey) {
    return {
      ok: false,
      error: 'Aucune clé API Gemini enregistrée. Configurez-la dans Paramètres.',
    }
  }

  const models = buildModelSequence(getSelectedModel())
  const errors: string[] = []

  for (const model of models) {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), timeoutMs)

    try {
      const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      })

      window.clearTimeout(timer)

      if (!response.ok) {
        let detail = `HTTP ${response.status}`
        try {
          const errJson = (await response.json()) as GeminiApiErrorBody
          if (errJson?.error?.message) {
            detail = `${detail} — ${errJson.error.message}`
          }
        } catch {
          // Non-JSON error body
        }

        errors.push(`${model}: ${detail}`)

        if (FALLBACK_HTTP_STATUSES.has(response.status)) {
          continue
        }

        return {
          ok: false,
          error: detail,
        }
      }

      const data = (await response.json()) as GeminiApiSuccessBody
      const candidateParts = data.candidates?.[0]?.content?.parts ?? []
      const text = candidateParts
        .map((part) => part.text ?? '')
        .join('')
        .trim()

      if (!text) {
        const blockReason = data.promptFeedback?.blockReason
        const detail = blockReason
          ? `Réponse bloquée (${blockReason})`
          : 'Réponse vide retournée par le modèle'
        errors.push(`${model}: ${detail}`)
        continue
      }

      return {
        ok: true,
        text,
        modelUsed: model,
      }
    } catch (err: unknown) {
      window.clearTimeout(timer)
      const isAbort = err instanceof DOMException && err.name === 'AbortError'
      if (isAbort) {
        errors.push(`${model}: délai dépassé (${timeoutMs} ms)`)
        continue
      }
      const message = err instanceof Error ? err.message : 'Erreur réseau inconnue'
      errors.push(`${model}: ${message}`)
      continue
    }
  }

  return {
    ok: false,
    error:
      errors.length > 0
        ? `Tous les modèles de la chaîne ont échoué. Dernier détail : ${errors[errors.length - 1]}`
        : 'Impossible de joindre l’API Gemini.',
  }
}

export async function callGemini(params: CallGeminiParams): Promise<GeminiCallResult> {
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS
  return executeGeminiRequest(buildRequestBody(params), timeoutMs)
}

export async function callGeminiChat(
  params: CallGeminiChatParams,
): Promise<GeminiCallResult> {
  if (params.history.length === 0) {
    return {
      ok: false,
      error: 'Historique de conversation vide.',
    }
  }
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS
  return executeGeminiRequest(buildChatRequestBody(params), timeoutMs)
}

export async function testGeminiConnection(): Promise<GeminiConnectionTestResult> {
  const result = await callGemini({
    prompt: 'Réponds uniquement OK',
    maxOutputTokens: 32,
    timeoutMs: 15000,
  })

  if (result.ok) {
    return {
      ok: true,
      modelUsed: result.modelUsed,
      message: `Connexion établie (${result.text || 'OK'})`,
    }
  }

  return {
    ok: false,
    message: result.error || 'Échec du test de connexion.',
  }
}

const SESSION_XML_TAGS = [
  'title',
  'pretest_question',
  'pretest_hints',
  'modeling_step_1',
  'modeling_step_2',
  'modeling_step_3',
  'phenomenon',
  'contemplation',
  'visual_challenge',
  'challenge_title',
  'challenge_statement',
  'challenge_hint',
  'challenge_solution',
  'challenge_tools',
] as const

const MODELING_STEP_TITLES = [
  '1. Intuition & Mécanisme physique',
  '2. Mise en équation pas à pas',
  '3. Ordres de grandeur & Applications ingénieur',
] as const

const PRETEST_FEEDBACK_SYSTEM_PROMPT = `Tu es le Mentor bienveillant de Tafakkur Lab. L'élève vient de répondre à une question de pré-test d'intuition physique AVANT de lire le cours.
Consignes strictes :
- Réponds en français en 3 à 4 lignes maximum, chaleureux, clair et rigoureux.
- Pars TOUJOURS de ce que l'élève a proposé : valorise ce qui est juste dans son intuition, puis nuance ou corrige doucement la piste manquante.
- Ne balance pas tout le cours ni de longs calculs ; donne juste le déclic qui lui donne envie de découvrir la modélisation juste en dessous.`

function extractXmlTag(text: string, tagName: string): string {
  const closedRegex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i')
  const closedMatch = text.match(closedRegex)
  if (closedMatch?.[1]) {
    return closedMatch[1].trim()
  }

  const nextTagsPattern = SESSION_XML_TAGS.join('|')
  const unclosedRegex = new RegExp(
    `<${tagName}\\b[^>]*>([\\s\\S]*?)(?=<(?:${nextTagsPattern})\\b|$)`,
    'i',
  )
  const unclosedMatch = text.match(unclosedRegex)
  return unclosedMatch?.[1]?.trim() ?? ''
}

function parseToolsList(rawTools: string): string[] {
  if (!rawTools.trim()) {
    return ['Modélisation', 'Analyse physique']
  }
  const separator = rawTools.includes('|') ? '|' : ','
  const parsed = rawTools
    .split(separator)
    .map((item) => item.replace(/^[-*•\s]+/, '').trim())
    .filter((item) => item.length > 0)

  return parsed.length > 0 ? parsed : ['Modélisation', 'Analyse physique']
}

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export async function generateExplorationSession(params: {
  topicPrompt: string
  domain: ScienceDomainId | 'libre'
}): Promise<GenerateSessionResult> {
  const cleanedPrompt = params.topicPrompt.trim()
  if (!cleanedPrompt) {
    return {
      ok: false,
      error: 'Veuillez saisir un sujet ou une question à explorer.',
    }
  }

  const result = await callGemini({
    prompt: cleanedPrompt,
    systemInstruction: `${MENTOR_SYSTEM_PROMPT}\n\n${SESSION_FORMAT_INSTRUCTION}`,
    expectJson: false,
    maxOutputTokens: 4096,
    timeoutMs: 45000,
  })

  if (!result.ok || !result.text) {
    return {
      ok: false,
      error: result.error || 'La génération de la session a échoué.',
    }
  }

  const rawText = result.text.trim()
  const title = extractXmlTag(rawText, 'title') || cleanedPrompt.slice(0, 80)
  const pretestQuestion = extractXmlTag(rawText, 'pretest_question') || undefined
  const rawPretestHints = extractXmlTag(rawText, 'pretest_hints')
  const pretestHints = rawPretestHints
    ? rawPretestHints
        .split('|')
        .map((item) => item.replace(/^[-*•\s]+/, '').trim())
        .filter((item) => item.length > 0)
    : []

  const step1 = extractXmlTag(rawText, 'modeling_step_1')
  const step2 = extractXmlTag(rawText, 'modeling_step_2')
  const step3 = extractXmlTag(rawText, 'modeling_step_3')
  const modelingSteps: ModelingStepBlock[] = [step1, step2, step3]
    .map((markdown, idx) => ({
      title: MODELING_STEP_TITLES[idx],
      markdown: markdown.trim(),
    }))
    .filter((block) => block.markdown.length > 0)

  const rawPhenomenon = extractXmlTag(rawText, 'phenomenon')
  const phenomenonMarkdown =
    rawPhenomenon ||
    (modelingSteps.length > 0
      ? modelingSteps
          .map((block) => `### ${block.title}\n\n${block.markdown}`)
          .join('\n\n')
      : '')

  const contemplationMarkdown =
    extractXmlTag(rawText, 'contemplation') ||
    "Prenez un instant pour contempler la cohérence mathématique et l'équilibre des lois physiques qui gouvernent ce phénomène."
  const visualChallenge = extractXmlTag(rawText, 'visual_challenge') || undefined
  const challengeTitle = extractXmlTag(rawText, 'challenge_title') || 'Défi de démonstration'
  const challengeStatement = extractXmlTag(rawText, 'challenge_statement')
  const challengeHint =
    extractXmlTag(rawText, 'challenge_hint') ||
    "Identifiez les grandeurs physiques en jeu, posez le bilan fondamental et vérifiez l'homogénéité des unités."
  const challengeSolution =
    extractXmlTag(rawText, 'challenge_solution') ||
    'Utilisez le fil de discussion avec le Mentor ci-dessous pour dérouler la démonstration étape par étape.'
  const toolsNeeded = parseToolsList(extractXmlTag(rawText, 'challenge_tools'))

  if (!phenomenonMarkdown && !challengeStatement) {
    console.error('[Tafakkur Lab] Réponse XML du Mentor non reconnue:', {
      modelUsed: result.modelUsed,
      rawText,
    })
    return {
      ok: false,
      error:
        'La réponse du Mentor n’a pas suivi le format structuré attendu. Veuillez réessayer.',
    }
  }

  const challenge: DemonstrationChallenge = {
    title: challengeTitle,
    statementMarkdown:
      challengeStatement ||
      'Proposez une mise en équation et une estimation d’ordre de grandeur du phénomène présenté ci-dessus.',
    hintMarkdown: challengeHint,
    fullSolutionMarkdown: challengeSolution,
    toolsNeeded,
  }

  const cognitiveJourney: CognitiveJourney = {
    currentStep: pretestQuestion ? 1 : 2,
    completedSteps: [],
    pretest: pretestQuestion
      ? {
          question: pretestQuestion,
          hints: pretestHints.length > 0 ? pretestHints : undefined,
          userAttempt: '',
          feedback: '',
        }
      : undefined,
    masteryScore: 0,
  }

  const session: ExplorationSession = {
    id: createSessionId(),
    createdAt: new Date().toISOString(),
    domain: params.domain,
    title,
    phenomenonMarkdown:
      phenomenonMarkdown ||
      'Explorez le phénomène ci-dessous à partir du défi proposé et posez vos questions au Mentor.',
    contemplationMarkdown,
    challenge,
    messages: [],
    modelUsed: result.modelUsed,
    pretestQuestion,
    pretestHints: pretestHints.length > 0 ? pretestHints : undefined,
    modelingSteps: modelingSteps.length > 0 ? modelingSteps : undefined,
    visualChallenge,
    cognitiveJourney,
  }

  return {
    ok: true,
    session,
  }
}

export async function evaluatePretestIntuition(params: {
  topicTitle: string
  pretestQuestion: string
  userAttempt: string
  phenomenonContext?: string
}): Promise<GeminiCallResult> {
  const attempt = params.userAttempt.trim()
  if (!attempt) {
    return {
      ok: false,
      error: 'Écris quelques mots sur ton intuition avant de la tester.',
    }
  }

  const prompt = [
    `Sujet : ${params.topicTitle}`,
    `Question de pré-test : ${params.pretestQuestion}`,
    params.phenomenonContext
      ? `Repère scientifique (ne pas réciter, juste pour vérifier la justesse) : ${params.phenomenonContext.slice(0, 700)}`
      : '',
    `Intuition proposée par l'élève : "${attempt}"`,
    `Donne un retour bienveillant et ciblé en 3 à 4 lignes maximum.`,
  ]
    .filter(Boolean)
    .join('\n\n')

  return callGemini({
    prompt,
    systemInstruction: PRETEST_FEEDBACK_SYSTEM_PROMPT,
    maxOutputTokens: 450,
    timeoutMs: 25000,
  })
}

export async function analyzeDemonstration(
  params: AnalyzeDemonstrationParams,
): Promise<GeminiCallResult> {
  if (!params.imageBase64.trim()) {
    return {
      ok: false,
      error: 'Aucune image ou écriture à analyser.',
    }
  }

  const promptParts: string[] = []

  const mode = params.actionMode ?? 'full'

  if (mode === 'full') {
    if (params.challengeContext?.trim()) {
      promptParts.push(
        `Contexte du défi en cours :\n${params.challengeContext.trim()}`,
      )
    } else {
      promptParts.push(
        'Mode libre : analyse cette démonstration, ce calcul ou ce schéma scientifique manuscrit.',
      )
    }
  } else if (mode === 'verify') {
    promptParts.push(
      'Vérifie uniquement ce calcul ou cette étape entourée au Lasso.',
    )
    if (params.challengeContext?.trim()) {
      promptParts.push(`Contexte du défi :\n${params.challengeContext.trim()}`)
    }
  } else if (mode === 'explain') {
    promptParts.push(
      'Explique clairement étape par étape ce qui est écrit dans cette sélection.',
    )
  } else if (mode === 'latex') {
    promptParts.push(
      'Convertis fidèlement ces équations manuscrites en code LaTeX propre.',
    )
  }

  if (params.userNote?.trim()) {
    promptParts.push(`Précision de l'utilisateur : ${params.userNote.trim()}`)
  }

  if (mode === 'full') {
    promptParts.push(
      'Examine attentivement la feuille jointe et réponds en suivant exactement les 4 sections demandées.',
    )
  }

  const systemInstruction =
    mode === 'verify'
      ? LASSO_VERIFY_SYSTEM_PROMPT
      : mode === 'explain'
        ? LASSO_EXPLAIN_SYSTEM_PROMPT
        : mode === 'latex'
          ? LASSO_LATEX_SYSTEM_PROMPT
          : VISION_CORRECTION_SYSTEM_PROMPT

  return callGemini({
    prompt: promptParts.join('\n\n'),
    systemInstruction,
    imageBase64: params.imageBase64,
    mimeType: params.mimeType || 'image/png',
    maxOutputTokens: 2048,
    timeoutMs: 45000,
  })
}

export interface EvaluateActiveRecallParams {
  imageBase64: string
  mimeType?: string
  conceptTitle: string
  visualChallenge?: string
  demoChallenge?: string
  isBlankSheetMode: boolean
}

export interface EvaluateActiveRecallResult {
  ok: boolean
  feedback?: AtelierRecallFeedback
  modelUsed?: string
  error?: string
}

const ACTIVE_RECALL_SYSTEM_PROMPT = `Tu es le Mentor évaluateur de Tafakkur Lab. Tu évalues la feuille manuscrite d'un élève ingénieur (schémas, courbes, équations, unités, axes) dans une logique de Rappel Actif et de Double Codage.

Barème pédagogique réaliste et bienveillant :
- Récompense la démarche physique, la clarté du schéma (axes nommés, flèches, sens physique) et l'ordre de grandeur, pas uniquement le résultat final.
- Si la feuille est vide ou illisible, donne un score bas (0 à 15) et explique gentiment quoi commencer à tracer.
- Un bon schéma + bonne loi fondamentale même avec une petite erreur de calcul mérite entre 70 et 85.

Réponds UNIQUEMENT avec ces 4 balises XML exactes (sans bloc markdown \`\`\` autour) :
<score>Entier entre 0 et 100</score>
<validated>
- Point court 1 correctement restitué ou bien schématisé (avec LaTeX $...$ si utile)
- Point court 2
</validated>
<missing>
- Point court 1 à consolider (trou de mémoire, erreur de signe, d'unité ou d'axe)
- Point court 2
</missing>
<targeted_hint>Une piste ciblée courte (1 à 2 phrases) pour corriger le point principal sans dévoiler toute la solution.</targeted_hint>`

const RECALL_XML_TAGS = ['score', 'validated', 'missing', 'targeted_hint'] as const

function extractRecallTag(text: string, tagName: string): string {
  const closedRegex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i')
  const closedMatch = text.match(closedRegex)
  if (closedMatch?.[1]) {
    return closedMatch[1].trim()
  }
  const nextTagsPattern = RECALL_XML_TAGS.join('|')
  const unclosedRegex = new RegExp(
    `<${tagName}\\b[^>]*>([\\s\\S]*?)(?=<(?:${nextTagsPattern})\\b|$)`,
    'i',
  )
  return text.match(unclosedRegex)?.[1]?.trim() ?? ''
}

function parseBulletLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((line) => line.length > 0)
}

export async function evaluateActiveRecallSheet(
  params: EvaluateActiveRecallParams,
): Promise<EvaluateActiveRecallResult> {
  if (!params.imageBase64.trim()) {
    return {
      ok: false,
      error: 'Aucune feuille à évaluer.',
    }
  }

  const promptParts: string[] = [
    `Concept évalué : ${params.conceptTitle}`,
    params.isBlankSheetMode
      ? 'Mode : FEUILLE BLANCHE (test de rappel actif pur, sans formule affichée).'
      : 'Mode : Atelier guidé (double codage schéma + démonstration).',
  ]

  if (params.visualChallenge?.trim()) {
    promptParts.push(`Défi Schéma (Double codage) : ${params.visualChallenge.trim()}`)
  }
  if (params.demoChallenge?.trim()) {
    promptParts.push(`Défi Démo (Calcul) : ${params.demoChallenge.trim()}`)
  }
  promptParts.push(
    'Examine attentivement la feuille manuscrite jointe et renvoie le verdict structuré dans les 4 balises XML demandées.',
  )

  const res = await callGemini({
    prompt: promptParts.join('\n\n'),
    systemInstruction: ACTIVE_RECALL_SYSTEM_PROMPT,
    imageBase64: params.imageBase64,
    mimeType: params.mimeType || 'image/png',
    maxOutputTokens: 1024,
    timeoutMs: 45000,
  })

  if (!res.ok || !res.text) {
    return {
      ok: false,
      error: res.error || 'Impossible d’évaluer la feuille pour le moment.',
    }
  }

  const rawText = res.text.trim()
  const rawScore = extractRecallTag(rawText, 'score')
  const scoreMatch = rawScore.match(/\d{1,3}/) ?? rawText.match(/(\d{1,3})\s*\/\s*100/)
  const parsedScore = scoreMatch
    ? Math.max(0, Math.min(100, Number.parseInt(scoreMatch[1] ?? scoreMatch[0], 10)))
    : 50

  const validatedPoints = parseBulletLines(extractRecallTag(rawText, 'validated')).slice(0, 4)
  const missingPoints = parseBulletLines(extractRecallTag(rawText, 'missing')).slice(0, 3)
  const targetedHint =
    extractRecallTag(rawText, 'targeted_hint') ||
    'Reprends les grandeurs clés sur ton schéma, vérifie les unités SI et le sens des flèches avant de relancer une restitution.'

  const feedback: AtelierRecallFeedback = {
    score: Number.isFinite(parsedScore) ? parsedScore : 50,
    validatedPoints:
      validatedPoints.length > 0
        ? validatedPoints
        : ['Tentative enregistrée — continue à structurer ton schéma et tes équations.'],
    missingPoints,
    targetedHint,
  }

  return {
    ok: true,
    feedback,
    modelUsed: res.modelUsed,
  }
}

export interface EvaluateFeynmanOralResult {
  ok: boolean
  verdict?: FeynmanOralVerdict
  modelUsed?: string
  error?: string
}

const FEYNMAN_ORAL_SYSTEM_PROMPT = `Tu es l'évaluateur pédagogique du Défi Feynman (Effet Protégé) de Tafakkur Lab.
Un étudiant ingénieur vient d'expliquer à l'oral un concept scientifique à un « élève curieux ».
Évalue UNIQUEMENT la clarté pédagogique, la justesse physique et l'absence de jargon opaque dans les prises de parole de l'utilisateur.

Barème réaliste et bienveillant :
- Explication très courte ou vide : score 10 à 30.
- Bonne intuition physique + au moins une analogie ou explication simple sans jargon non expliqué : score >= 70.
- Explication fluide, rigoureuse et limpide : score 85 à 100.

Réponds UNIQUEMENT avec ces 4 balises XML exactes (sans bloc markdown \`\`\` autour) :
<score>Entier entre 0 et 100</score>
<strengths>
- Point fort court 1 (bonne analogie, intuition claire, explication fluide)
- Point fort court 2
</strengths>
<gaps>
- Zone floue ou jargon non vulgarisé 1
- Zone floue ou raccourci logique 2
</gaps>
<takeaway>Un conseil court et actionnable (1 à 2 phrases) pour rendre l'explication encore plus limpide.</takeaway>`

const FEYNMAN_XML_TAGS = ['score', 'strengths', 'gaps', 'takeaway'] as const

function extractFeynmanTag(text: string, tagName: string): string {
  const closedRegex = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i')
  const closedMatch = text.match(closedRegex)
  if (closedMatch?.[1]) {
    return closedMatch[1].trim()
  }
  const nextTagsPattern = FEYNMAN_XML_TAGS.join('|')
  const unclosedRegex = new RegExp(
    `<${tagName}\\b[^>]*>([\\s\\S]*?)(?=<(?:${nextTagsPattern})\\b|$)`,
    'i',
  )
  return text.match(unclosedRegex)?.[1]?.trim() ?? ''
}

export async function evaluateFeynmanOralTranscript(
  session: ExplorationSession,
  transcript: Array<{ role: 'user' | 'model'; text: string }>,
): Promise<EvaluateFeynmanOralResult> {
  const userUtterances = transcript
    .filter((entry) => entry.role === 'user' && entry.text.trim().length > 0)
    .map((entry) => entry.text.trim())

  if (userUtterances.length === 0 || userUtterances.join(' ').length < 15) {
    return {
      ok: false,
      error:
        'Ta prise de parole est trop courte pour être évaluée. Explique le concept à voix haute pendant quelques phrases puis relance l’évaluation.',
    }
  }

  const dialogue = transcript
    .filter((entry) => entry.text.trim().length > 0)
    .map(
      (entry) =>
        `${entry.role === 'user' ? 'ÉLÈVE (à évaluer)' : 'ÉTUDIANT CURIEUX (IA)'} : ${entry.text.trim()}`,
    )
    .join('\n')

  const prompt = [
    `Concept cible : ${session.title}`,
    `Repère scientifique : ${session.phenomenonMarkdown.slice(0, 750)}`,
    `Transcription de l'échange oral :\n${dialogue}`,
    `Évalue l'explication orale de l'ÉLÈVE et renvoie le verdict dans les 4 balises XML demandées.`,
  ].join('\n\n')

  const res = await callGemini({
    prompt,
    systemInstruction: FEYNMAN_ORAL_SYSTEM_PROMPT,
    maxOutputTokens: 900,
    timeoutMs: 35000,
  })

  if (!res.ok || !res.text) {
    return {
      ok: false,
      error: res.error || 'Impossible d’évaluer ton explication orale pour le moment.',
    }
  }

  const rawText = res.text.trim()
  const rawScore = extractFeynmanTag(rawText, 'score')
  const scoreMatch = rawScore.match(/\d{1,3}/) ?? rawText.match(/(\d{1,3})\s*\/\s*100/)
  const parsedScore = scoreMatch
    ? Math.max(0, Math.min(100, Number.parseInt(scoreMatch[1] ?? scoreMatch[0], 10)))
    : 60

  const clarityStrengths = parseBulletLines(extractFeynmanTag(rawText, 'strengths')).slice(
    0,
    3,
  )
  const jargonOrGaps = parseBulletLines(extractFeynmanTag(rawText, 'gaps')).slice(0, 3)
  const keyTakeaway =
    extractFeynmanTag(rawText, 'takeaway') ||
    'Appuie-toi sur une analogie concrète du quotidien avant d’introduire les grandeurs techniques.'

  const verdict: FeynmanOralVerdict = {
    score: Number.isFinite(parsedScore) ? parsedScore : 60,
    clarityStrengths:
      clarityStrengths.length > 0
        ? clarityStrengths
        : ['Bonne initiative de reformulation orale avec tes propres mots.'],
    jargonOrGaps,
    keyTakeaway,
  }

  return {
    ok: true,
    verdict,
    modelUsed: res.modelUsed,
  }
}

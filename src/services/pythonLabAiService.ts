import { callGemini } from './geminiService'

export type PythonLabAiMode = 'graph3d' | 'schematic' | 'exercise'

export interface GeneratePythonLabOptions {
  prompt: string
  mode: PythonLabAiMode
  noGraph?: boolean
  contextNote?: string
  sheetImageBase64?: string | null
}

export interface GeneratedPythonLabScript {
  ok: boolean
  title?: string
  subject?: string
  code?: string
  modelUsed?: string
  error?: string
}

const COMMON_RULES = `Règles absolues Pyodide :
- Utilise UNIQUEMENT numpy, matplotlib.pyplot, matplotlib.patches, mpl_toolkits.mplot3d, sympy, math, random (aucune librairie externe).
- N'appelle JAMAIS plt.show() bloquant.
- N'utilise JAMAIS de balises HTML (<br>, <i>, <b>, <p>, etc.) dans les textes : uniquement du texte brut, des sauts de ligne \\n et du LaTeX KaTeX ($...$ ou $$...$$).
- Réponds UNIQUEMENT avec ces 3 balises XML exactes (sans bloc \`\`\` autour) :
<title>Titre court (4 à 8 mots)</title>
<subject>Matière (ex: Méca Fluides, RDM, Thermodynamique, Électricité, Maths)</subject>
<code>
# Code Python complet prêt à exécuter
</code>`

const GRAPH3D_SYSTEM_PROMPT = `Tu génères un script Python de graphique scientifique 2D ou 3D exécutable dans Pyodide.
- Pour une courbe 2D : fond blanc, unités SI, grille légère, police lisible sur tablette, légende claire.
- Pour la 3D (surface, champ, trajectoire spatiale) : utilise "from mpl_toolkits.mplot3d import Axes3D" et "fig.add_subplot(111, projection='3d')" avec plot_surface / plot_wireframe / plot, colormap lisible (ex: viridis), colorbar et axes labellisés.
${COMMON_RULES}`

const SCHEMATIC_SYSTEM_PROMPT = `Tu génères un script Python de schéma technique vectoriel propre via matplotlib.patches (FancyBboxPatch, Rectangle, Circle, Polygon, FancyArrowPatch, Arc) exécutable dans Pyodide.
- Utilise ax.set_aspect('equal') et ax.axis('off') sur fond blanc.
- Électricité : sources circulaires avec +/-, résistances en rectangle ou zigzag, condensateurs, bobines, flèches de tension U et courant I bien espacées.
- Thermo / Fluides : pompes, échangeurs, vannes, conduites et flèches de flux colorées (chaud rouge/orange, froid bleu).
- RDM : poutres épaisses, appuis triangulaires/encastrements, forces fléchées et cotations claires.
${COMMON_RULES}`

function buildExerciseSystemPrompt(noGraph: boolean): string {
  const visualRule = noGraph
    ? `- MODE CALCUL PUR SANS GRAPHIQUE : ne crée AUCUNE figure matplotlib (n'importe pas ou n'appelle pas plt.subplots/plt.figure). Génère uniquement les calculs et EXERCISE_DATA.`
    : `- Trace une figure matplotlib claire (courbe ou schéma technique coté via matplotlib.patches) illustrant l'énoncé SANS révéler la solution ni les valeurs calculées.`

  return `Tu génères un script Python générateur d'exercices aléatoires exécutable dans Pyodide.
- Utilise le module random pour tirer des données physiques réalistes à chaque exécution.
${visualRule}
- Définis OBLIGATOIREMENT la variable globale Python :
  EXERCISE_DATA = {"title": "...", "statement": "...", "solution": "..."}
  en Markdown + LaTeX KaTeX ($...$ / $$...$$), SANS AUCUNE balise HTML (<br>, <i>, <b> strictement interdits ; utilise \\n pour les sauts de ligne et **gras** / *italique*).
${COMMON_RULES}`
}

function stripCodeFences(raw: string): string {
  const match = raw.match(/```(?:python|py)?\s*([\s\S]*?)```/i)
  return (match?.[1] ?? raw).trim()
}

export async function generatePythonLabScript(
  options: GeneratePythonLabOptions,
): Promise<GeneratedPythonLabScript> {
  const cleaned = options.prompt.trim()
  if (!cleaned && !options.sheetImageBase64) {
    return { ok: false, error: 'Décris le schéma ou l’exercice à générer.' }
  }

  const promptParts: string[] = []
  if (options.contextNote?.trim()) {
    promptParts.push(`Contexte actif : ${options.contextNote.trim().slice(0, 350)}`)
  }
  if (options.sheetImageBase64) {
    promptParts.push(
      'Une capture de la feuille de travail actuelle est jointe. Analyse ce qui est écrit ou tracé dessus et cale le script Python directement sur cet exercice/sujet.',
    )
  }
  promptParts.push(
    cleaned
      ? `Demande : ${cleaned}`
      : 'Génère un script Python adapté à la feuille jointe.',
  )

  const systemInstruction =
    options.mode === 'exercise'
      ? buildExerciseSystemPrompt(Boolean(options.noGraph))
      : options.mode === 'schematic'
        ? SCHEMATIC_SYSTEM_PROMPT
        : GRAPH3D_SYSTEM_PROMPT

  const res = await callGemini({
    prompt: promptParts.join('\n\n'),
    systemInstruction,
    imageBase64: options.sheetImageBase64 || undefined,
    mimeType: options.sheetImageBase64 ? 'image/jpeg' : undefined,
    maxOutputTokens: 2000,
    timeoutMs: 40000,
  })

  if (!res.ok || !res.text) {
    return {
      ok: false,
      error: res.error || 'Impossible de générer le script Python.',
    }
  }

  const raw = res.text.trim()
  const title =
    raw.match(/<title\b[^>]*>([\s\S]*?)(?:<\/title>|<subject|<code|$)/i)?.[1]?.trim() ||
    cleaned.slice(0, 60) ||
    'Script Python'
  const subject =
    raw.match(/<subject\b[^>]*>([\s\S]*?)(?:<\/subject>|<code|$)/i)?.[1]?.trim() ||
    'Sciences'
  const rawCode =
    raw.match(/<code\b[^>]*>([\s\S]*?)(?:<\/code>|$)/i)?.[1]?.trim() || raw
  const code = stripCodeFences(rawCode)

  if (!code) {
    return {
      ok: false,
      error: 'Aucun code Python exploitable dans la réponse.',
    }
  }

  return {
    ok: true,
    title,
    subject,
    code,
    modelUsed: res.modelUsed,
  }
}

/**
 * Ajuste un script Python existant de façon ciblée (mode Éco-Tokens).
 */
export async function refinePythonLabScript(
  currentCode: string,
  instruction: string,
  sheetImageBase64?: string | null,
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const cleanedInstruction = instruction.trim()
  if (!cleanedInstruction) {
    return { ok: false, error: 'Précise la modification souhaitée.' }
  }

  const promptParts = [
    `Script Python actuel :\n\`\`\`python\n${currentCode}\n\`\`\``,
    `Modification demandée : ${cleanedInstruction}`,
  ]
  if (sheetImageBase64) {
    promptParts.push(
      'Tiens aussi compte de la feuille jointe si pertinent pour l’ajustement.',
    )
  }
  promptParts.push(
    'Modifie UNIQUEMENT ce qui est nécessaire dans ce script sans casser le reste. Renvoie UNIQUEMENT le code Python complet mis à jour (pas de texte autour, pas de balises HTML dans EXERCISE_DATA).',
  )

  const res = await callGemini({
    prompt: promptParts.join('\n\n'),
    systemInstruction:
      'Tu es un expert Python scientifique (Pyodide : numpy, matplotlib, matplotlib.patches, mplot3d, sympy). Renvoie uniquement du code Python pur exécutable, sans plt.show() et sans aucune balise HTML dans les chaînes de texte.',
    imageBase64: sheetImageBase64 || undefined,
    mimeType: sheetImageBase64 ? 'image/jpeg' : undefined,
    maxOutputTokens: 2000,
    timeoutMs: 35000,
  })

  if (!res.ok || !res.text) {
    return {
      ok: false,
      error: res.error || 'Impossible d’ajuster ce script.',
    }
  }

  return {
    ok: true,
    code: stripCodeFences(res.text),
  }
}

export async function fixPythonLabScript(
  code: string,
  errorMessage: string,
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const res = await callGemini({
    prompt: `Script Python :\n\`\`\`python\n${code}\n\`\`\`\n\nErreur Pyodide :\n${errorMessage}\n\nCorrige le script. Renvoie UNIQUEMENT le code Python corrigé complet (sans explication).`,
    systemInstruction:
      'Tu es un expert Python scientifique (Pyodide : numpy, matplotlib, sympy). Renvoie uniquement du code Python pur valide, sans texte autour et sans balise HTML dans EXERCISE_DATA.',
    maxOutputTokens: 1800,
    timeoutMs: 30000,
  })

  if (!res.ok || !res.text) {
    return {
      ok: false,
      error: res.error || 'Impossible d’auto-corriger ce script.',
    }
  }

  return {
    ok: true,
    code: stripCodeFences(res.text),
  }
}

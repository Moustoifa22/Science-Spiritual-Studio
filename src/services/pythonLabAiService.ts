import { callGemini } from './geminiService'

export interface GeneratedPythonLabScript {
  ok: boolean
  title?: string
  subject?: string
  code?: string
  modelUsed?: string
  error?: string
}

const SCHEMA_SYSTEM_PROMPT = `Tu génères du code Python pur exécutable dans Pyodide (UNIQUEMENT numpy, matplotlib.pyplot, sympy, math, random — aucune autre librairie).
Consignes strictes :
- Figure matplotlib propre sur fond blanc, police lisible sur tablette, unités SI, grille légère, légende claire.
- N'appelle JAMAIS plt.show() bloquant.
- Réponds UNIQUEMENT avec ces 3 balises XML exactes (sans bloc \`\`\` autour) :
<title>Titre court (4 à 8 mots)</title>
<subject>Matière (ex: Méca Fluides, RDM, Thermodynamique, Électricité, Maths)</subject>
<code>
# Code Python complet prêt à exécuter
</code>`

const EXERCISE_SYSTEM_PROMPT = `Tu génères un script Python générateur d'exercices aléatoires exécutable dans Pyodide (UNIQUEMENT numpy, matplotlib.pyplot, sympy, math, random).
Consignes strictes :
- Utilise le module random pour tirer des données physiques réalistes à chaque exécution.
- Trace une figure matplotlib claire (schéma coté ou courbe de l'énoncé) SANS révéler la solution ni les résultats calculés dessus.
- Définis OBLIGATOIREMENT la variable globale Python :
  EXERCISE_DATA = {"title": "...", "statement": "...", "solution": "..."}
  avec des formules LaTeX compatibles KaTeX ($...$ ou $$...$$, en échappant bien les antislashs dans les chaînes Python, ex: r"..." ou "\\frac{...}{...}").
- N'appelle JAMAIS plt.show() bloquant.
- Réponds UNIQUEMENT avec ces 3 balises XML exactes (sans bloc \`\`\` autour) :
<title>Titre court (4 à 8 mots)</title>
<subject>Matière (ex: RDM, Thermodynamique, Méca Fluides, Électricité, Maths)</subject>
<code>
# Code Python complet prêt à exécuter
</code>`

function stripCodeFences(raw: string): string {
  const match = raw.match(/```(?:python|py)?\s*([\s\S]*?)```/i)
  return (match?.[1] ?? raw).trim()
}

export async function generatePythonLabScript(
  prompt: string,
  kind: 'schema' | 'exercise',
  contextNote?: string,
): Promise<GeneratedPythonLabScript> {
  const cleaned = prompt.trim()
  if (!cleaned) {
    return { ok: false, error: 'Décris le schéma ou l’exercice à générer.' }
  }

  const userPrompt = contextNote?.trim()
    ? `Contexte actif : ${contextNote.trim().slice(0, 350)}\n\nDemande : ${cleaned}`
    : `Demande : ${cleaned}`

  const res = await callGemini({
    prompt: userPrompt,
    systemInstruction:
      kind === 'exercise' ? EXERCISE_SYSTEM_PROMPT : SCHEMA_SYSTEM_PROMPT,
    maxOutputTokens: 1800,
    timeoutMs: 35000,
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
    cleaned.slice(0, 60)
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

export async function fixPythonLabScript(
  code: string,
  errorMessage: string,
): Promise<{ ok: boolean; code?: string; error?: string }> {
  const res = await callGemini({
    prompt: `Script Python :\n\`\`\`python\n${code}\n\`\`\`\n\nErreur Pyodide :\n${errorMessage}\n\nCorrige le script. Renvoie UNIQUEMENT le code Python corrigé complet (sans explication).`,
    systemInstruction:
      'Tu es un expert Python scientifique (Pyodide : numpy, matplotlib, sympy). Renvoie uniquement du code Python pur valide, sans texte autour.',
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

export type AngleMode = 'DEG' | 'RAD'

export interface CalcEvaluationResult {
  ok: boolean
  value?: number
  approx?: string
  exact?: string
  error?: string
}

export interface QuadraticSolution {
  discriminant: number
  kind: 'two_real' | 'one_real' | 'complex' | 'linear' | 'degenerate'
  roots: string[]
  steps: string[]
}

export interface LinearSystemSolution {
  ok: boolean
  values?: number[]
  formatted?: string[]
  error?: string
}

export interface StatsSummary {
  count: number
  sum: number
  mean: number
  variancePop: number
  stdPop: number
  stdSample: number
  min: number
  q1: number
  median: number
  q3: number
  max: number
}

export const PHYSICAL_CONSTANTS: Array<{
  symbol: string
  label: string
  insert: string
  unit: string
}> = [
  { symbol: 'g', label: 'Pesanteur', insert: '9.81', unit: 'm/s²' },
  { symbol: 'c', label: 'Vitesse lumière', insert: '2.99792458e8', unit: 'm/s' },
  { symbol: 'R', label: 'Gaz parfaits', insert: '8.31446', unit: 'J/(mol·K)' },
  { symbol: 'N_A', label: 'Avogadro', insert: '6.02214e23', unit: 'mol⁻¹' },
  { symbol: 'h', label: 'Planck', insert: '6.62607e-34', unit: 'J·s' },
  { symbol: 'k_B', label: 'Boltzmann', insert: '1.38065e-23', unit: 'J/K' },
  { symbol: 'cp_eau', label: 'Capacité eau', insert: '4185', unit: 'J/(kg·K)' },
]

// =========================================================================
// 1. TOKENIZER & PARSER RÉCURSIF DESCENDANT (SÉCURISÉ, < 1 MS)
// =========================================================================

type TokenType = 'num' | 'id' | 'op' | 'lparen' | 'rparen' | 'comma'

interface Token {
  type: TokenType
  value: string
}

function normalizeExpression(raw: string): string {
  return raw
    .replace(/\s+/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/–/g, '-')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/π/g, 'pi')
    .replace(/√\(/g, 'sqrt(')
    .replace(/√([0-9.a-zA-Z_]+)/g, 'sqrt($1)')
    .replace(/\*10\^/g, 'e')
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const len = expr.length

  while (i < len) {
    const ch = expr[i]

    // Numbers (including scientific notation like 1.5e-3 or 2e8)
    if (/[0-9.]/.test(ch)) {
      let start = i
      while (i < len && /[0-9.]/.test(expr[i])) i += 1
      if (
        i < len &&
        (expr[i] === 'e' || expr[i] === 'E') &&
        (i + 1 < len && (/[0-9]/.test(expr[i + 1]) || ((expr[i + 1] === '+' || expr[i + 1] === '-') && i + 2 < len && /[0-9]/.test(expr[i + 2]))))
      ) {
        i += 1
        if (expr[i] === '+' || expr[i] === '-') i += 1
        while (i < len && /[0-9]/.test(expr[i])) i += 1
      }
      tokens.push({ type: 'num', value: expr.slice(start, i) })
      continue
    }

    // Identifiers (functions, constants, variables)
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i
      while (i < len && /[a-zA-Z0-9_]/.test(expr[i])) i += 1
      tokens.push({ type: 'id', value: expr.slice(start, i) })
      continue
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', value: ch })
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ch })
      i += 1
      continue
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ch })
      i += 1
      continue
    }
    if ('+-*/^%!'.includes(ch)) {
      tokens.push({ type: 'op', value: ch })
      i += 1
      continue
    }

    throw new Error(`Caractère inattendu : "${ch}"`)
  }

  // Insert implicit multiplication: 2pi, 2(3+1), (2)(3), 3sin(x), pi(2)
  const withImplicit: Token[] = []
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const curr = tokens[idx]
    const prev = withImplicit[withImplicit.length - 1]
    if (prev) {
      const prevEndsValue =
        prev.type === 'num' ||
        prev.type === 'rparen' ||
        (prev.type === 'op' && prev.value === '!') ||
        (prev.type === 'id' && curr.type === 'lparen' ? false : prev.type === 'id')
      const currStartsValue =
        curr.type === 'num' || curr.type === 'id' || curr.type === 'lparen'

      // Careful: id followed by '(' is a function call, NOT multiplication (unless id is pi, e, Ans, x, A..F)
      const isKnownConstantOrVar =
        prev.type === 'id' &&
        ['pi', 'e', 'ans', 'x', 'a', 'b', 'c', 'd', 'f'].includes(
          prev.value.toLowerCase(),
        )

      if (
        currStartsValue &&
        ((prev.type === 'num') ||
          prev.type === 'rparen' ||
          (prev.type === 'op' && prev.value === '!') ||
          (isKnownConstantOrVar && curr.type === 'lparen') ||
          (prevEndsValue && prev.type === 'id' && curr.type !== 'lparen'))
      ) {
        withImplicit.push({ type: 'op', value: '*' })
      }
    }
    withImplicit.push(curr)
  }

  return withImplicit
}

function factorial(n: number): number {
  if (!Number.isFinite(n) || n < 0 || Math.abs(n - Math.round(n)) > 1e-9) {
    throw new Error('Factorielle définie pour entiers ≥ 0')
  }
  const k = Math.round(n)
  if (k > 170) return Infinity
  let acc = 1
  for (let i = 2; i <= k; i += 1) acc *= i
  return acc
}

function nCr(n: number, r: number): number {
  const ni = Math.round(n)
  const ri = Math.round(r)
  if (ri < 0 || ni < 0 || ri > ni) return 0
  const k = Math.min(ri, ni - ri)
  let res = 1
  for (let i = 1; i <= k; i += 1) {
    res = (res * (ni - k + i)) / i
  }
  return Math.round(res)
}

function nPr(n: number, r: number): number {
  const ni = Math.round(n)
  const ri = Math.round(r)
  if (ri < 0 || ni < 0 || ri > ni) return 0
  let res = 1
  for (let i = 0; i < ri; i += 1) {
    res *= ni - i
  }
  return res
}

export interface EvalScope {
  angleMode: AngleMode
  ans?: number
  x?: number
  vars?: Record<string, number>
}

export function evaluateRawNumber(rawExpr: string, scope: EvalScope): number {
  const normalized = normalizeExpression(rawExpr)
  if (!normalized) throw new Error('Expression vide')
  const tokens = tokenize(normalized)
  let pos = 0

  const peek = (): Token | undefined => tokens[pos]
  const consume = (): Token => tokens[pos++]

  const toRad = (v: number) =>
    scope.angleMode === 'DEG' ? (v * Math.PI) / 180 : v
  const fromRad = (v: number) =>
    scope.angleMode === 'DEG' ? (v * 180) / Math.PI : v

  function parseExpression(): number {
    let left = parseTerm()
    while (peek()?.type === 'op' && (peek()?.value === '+' || peek()?.value === '-')) {
      const op = consume().value
      const right = parseTerm()
      left = op === '+' ? left + right : left - right
    }
    return left
  }

  function parseTerm(): number {
    let left = parseUnary()
    while (
      peek()?.type === 'op' &&
      (peek()?.value === '*' || peek()?.value === '/' || peek()?.value === '%')
    ) {
      const op = consume().value
      const right = parseUnary()
      if (op === '*') left *= right
      else if (op === '/') {
        if (right === 0) throw new Error('Division par zéro')
        left /= right
      } else {
        left %= right
      }
    }
    return left
  }

  function parseUnary(): number {
    if (peek()?.type === 'op' && (peek()?.value === '+' || peek()?.value === '-')) {
      const op = consume().value
      const val = parseUnary()
      return op === '-' ? -val : val
    }
    return parsePower()
  }

  function parsePower(): number {
    let base = parsePostfix()
    if (peek()?.type === 'op' && peek()?.value === '^') {
      consume()
      const exp = parseUnary()
      base = Math.pow(base, exp)
    }
    return base
  }

  function parsePostfix(): number {
    let val = parsePrimary()
    while (peek()?.type === 'op' && peek()?.value === '!') {
      consume()
      val = factorial(val)
    }
    return val
  }

  function parsePrimary(): number {
    const tok = peek()
    if (!tok) throw new Error('Fin d’expression inattendue')

    if (tok.type === 'num') {
      consume()
      const n = Number(tok.value)
      if (Number.isNaN(n)) throw new Error(`Nombre invalide : ${tok.value}`)
      return n
    }

    if (tok.type === 'lparen') {
      consume()
      const val = parseExpression()
      if (peek()?.type === 'rparen') consume()
      return val
    }

    if (tok.type === 'id') {
      consume()
      const name = tok.value.toLowerCase()

      // Function call
      if (peek()?.type === 'lparen') {
        consume()
        const args: number[] = []
        if (peek()?.type !== 'rparen') {
          args.push(parseExpression())
          while (peek()?.type === 'comma') {
            consume()
            args.push(parseExpression())
          }
        }
        if (peek()?.type === 'rparen') consume()

        const a = args[0] ?? 0
        const b = args[1] ?? 0
        switch (name) {
          case 'sin':
            return Math.sin(toRad(a))
          case 'cos':
            return Math.cos(toRad(a))
          case 'tan':
            return Math.tan(toRad(a))
          case 'asin':
          case 'arcsin':
            return fromRad(Math.asin(a))
          case 'acos':
          case 'arccos':
            return fromRad(Math.acos(a))
          case 'atan':
          case 'arctan':
            return fromRad(Math.atan(a))
          case 'sinh':
            return Math.sinh(a)
          case 'cosh':
            return Math.cosh(a)
          case 'tanh':
            return Math.tanh(a)
          case 'sqrt':
            if (a < 0) throw new Error('Racine d’un nombre négatif')
            return Math.sqrt(a)
          case 'ln':
            if (a <= 0) throw new Error('ln défini pour x > 0')
            return Math.log(a)
          case 'log':
          case 'log10':
            if (a <= 0) throw new Error('log défini pour x > 0')
            return Math.log10(a)
          case 'exp':
            return Math.exp(a)
          case 'abs':
            return Math.abs(a)
          case 'round':
            return args.length >= 2
              ? Number(a.toFixed(Math.max(0, Math.min(10, Math.round(b)))))
              : Math.round(a)
          case 'floor':
            return Math.floor(a)
          case 'ceil':
            return Math.ceil(a)
          case 'ncr':
          case 'comb':
            return nCr(a, b)
          case 'npr':
          case 'perm':
            return nPr(a, b)
          case 'fact':
            return factorial(a)
          default:
            throw new Error(`Fonction inconnue : ${tok.value}`)
        }
      }

      // Constants & Variables
      if (name === 'pi') return Math.PI
      if (name === 'e') return Math.E
      if (name === 'ans') return scope.ans ?? 0
      if (name === 'x') return scope.x ?? 0
      if (scope.vars && tok.value.toUpperCase() in scope.vars) {
        return scope.vars[tok.value.toUpperCase()]
      }
      throw new Error(`Symbole inconnu : ${tok.value}`)
    }

    throw new Error(`Syntaxe invalide près de "${tok.value}"`)
  }

  const result = parseExpression()
  if (pos < tokens.length) {
    throw new Error(`Syntaxe invalide près de "${tokens[pos].value}"`)
  }
  if (!Number.isFinite(result)) {
    throw new Error('Résultat hors domaine (∞ ou NaN)')
  }
  return Math.abs(result) < 1e-14 ? 0 : result
}

// =========================================================================
// 2. FORMATAGE DOUBLE (EXACT / APPROCHÉ) FAÇON NUMWORKS
// =========================================================================

export function formatApproxNumber(val: number): string {
  if (!Number.isFinite(val)) return String(val)
  if (val === 0) return '0'
  const abs = Math.abs(val)
  if (abs >= 1e9 || abs < 1e-4) {
    const expStr = val.toExponential(6)
    const [mantissa, exponent] = expStr.split('e')
    const cleanMantissa = mantissa.replace(/\.?0+$/, '')
    const cleanExp = Number.parseInt(exponent, 10)
    return `${cleanMantissa}×10^${cleanExp}`
  }
  return Number(val.toPrecision(9)).toString()
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a)
  let y = Math.abs(b)
  while (y !== 0) {
    const t = y
    y = x % y
    x = t
  }
  return x || 1
}

function findSimpleFraction(
  value: number,
  maxDen = 120,
  tol = 1e-9,
): { num: number; den: number } | null {
  if (!Number.isFinite(value)) return null
  const sign = value < 0 ? -1 : 1
  const abs = Math.abs(value)
  if (Math.abs(abs - Math.round(abs)) < tol) return null // Already an integer

  for (let den = 2; den <= maxDen; den += 1) {
    const num = Math.round(abs * den)
    if (Math.abs(abs - num / den) < tol) {
      const g = gcd(num, den)
      return { num: sign * (num / g), den: den / g }
    }
  }
  return null
}

function tryExactRepresentation(value: number): string | undefined {
  if (!Number.isFinite(value) || value === 0) return undefined

  // 1. Simple irreducible fraction (e.g. 1/2, 3/4, 2/3)
  const frac = findSimpleFraction(value, 120)
  if (frac) {
    return `${frac.num}/${frac.den}`
  }

  // 2. Multiple of pi (e.g. π/2, 2π/3, 3π)
  const piRatio = value / Math.PI
  if (Math.abs(piRatio - Math.round(piRatio)) < 1e-9 && Math.abs(Math.round(piRatio)) <= 24) {
    const k = Math.round(piRatio)
    if (k === 1) return 'π'
    if (k === -1) return '-π'
    if (k !== 0) return `${k}π`
  }
  const piFrac = findSimpleFraction(piRatio, 24)
  if (piFrac) {
    const numStr = piFrac.num === 1 ? 'π' : piFrac.num === -1 ? '-π' : `${piFrac.num}π`
    return `${numStr}/${piFrac.den}`
  }

  // 3. Simple square root multiple (√2, √3, √2/2, √3/2, √5)
  for (const rad of [2, 3, 5, 6, 7, 10]) {
    const ratio = value / Math.sqrt(rad)
    if (Math.abs(ratio - Math.round(ratio)) < 1e-9 && Math.abs(Math.round(ratio)) <= 12) {
      const k = Math.round(ratio)
      if (k === 1) return `√${rad}`
      if (k === -1) return `-√${rad}`
      if (k !== 0) return `${k}√${rad}`
    }
    const rFrac = findSimpleFraction(ratio, 12)
    if (rFrac) {
      const nStr =
        rFrac.num === 1 ? `√${rad}` : rFrac.num === -1 ? `-√${rad}` : `${rFrac.num}√${rad}`
      return `${nStr}/${rFrac.den}`
    }
  }

  return undefined
}

export function evaluateCalculation(
  expr: string,
  scope: EvalScope,
): CalcEvaluationResult {
  try {
    const value = evaluateRawNumber(expr, scope)
    const approx = formatApproxNumber(value)
    const exact = tryExactRepresentation(value)
    return {
      ok: true,
      value,
      approx,
      exact: exact && exact !== approx ? exact : undefined,
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erreur de syntaxe',
    }
  }
}

// =========================================================================
// 3. SOLVEUR D'ÉQUATIONS (2ND DEGRÉ, SYSTÈMES 2×2 / 3×3, NUMÉRIQUE)
// =========================================================================

export function solveQuadratic(a: number, b: number, c: number): QuadraticSolution {
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) < 1e-12) {
      return {
        discriminant: 0,
        kind: 'degenerate',
        roots: [Math.abs(c) < 1e-12 ? 'Infinité de solutions' : 'Aucune solution'],
        steps: ['Équation dégénérée (a = 0, b = 0)'],
      }
    }
    const x = -c / b
    return {
      discriminant: 0,
      kind: 'linear',
      roots: [`x = ${formatApproxNumber(x)}`],
      steps: [`Équation du 1er degré : ${b}x + ${c} = 0`],
    }
  }

  const delta = b * b - 4 * a * c
  const steps = [`Δ = b² − 4ac = ${formatApproxNumber(delta)}`]

  if (delta > 1e-12) {
    const sqrtD = Math.sqrt(delta)
    const x1 = (-b - sqrtD) / (2 * a)
    const x2 = (-b + sqrtD) / (2 * a)
    return {
      discriminant: delta,
      kind: 'two_real',
      roots: [`x₁ = ${formatApproxNumber(x1)}`, `x₂ = ${formatApproxNumber(x2)}`],
      steps,
    }
  }

  if (Math.abs(delta) <= 1e-12) {
    const x0 = -b / (2 * a)
    return {
      discriminant: 0,
      kind: 'one_real',
      roots: [`x₀ = ${formatApproxNumber(x0)} (double)`],
      steps,
    }
  }

  const re = -b / (2 * a)
  const im = Math.sqrt(-delta) / Math.abs(2 * a)
  const reStr = formatApproxNumber(re)
  const imStr = formatApproxNumber(im)
  return {
    discriminant: delta,
    kind: 'complex',
    roots: [`z₁ = ${reStr} − ${imStr}i`, `z₂ = ${reStr} + ${imStr}i`],
    steps: [...steps, 'Δ < 0 : 2 racines complexes conjuguées'],
  }
}

export function solveLinearSystem(
  matrixA: number[][],
  vectorB: number[],
): LinearSystemSolution {
  const n = matrixA.length
  const aug = matrixA.map((row, i) => [...row, vectorB[i]])

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivotRow][col])) {
        pivotRow = r
      }
    }
    if (Math.abs(aug[pivotRow][col]) < 1e-12) {
      return { ok: false, error: 'Système singulier (déterminant nul)' }
    }
    ;[aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]]

    const pivot = aug[col][col]
    for (let j = col; j <= n; j += 1) aug[col][j] /= pivot

    for (let r = 0; r < n; r += 1) {
      if (r === col) continue
      const factor = aug[r][col]
      for (let j = col; j <= n; j += 1) {
        aug[r][j] -= factor * aug[col][j]
      }
    }
  }

  const values = aug.map((row) => (Math.abs(row[n]) < 1e-12 ? 0 : row[n]))
  const labels = ['x', 'y', 'z']
  return {
    ok: true,
    values,
    formatted: values.map((v, i) => `${labels[i] ?? `x${i + 1}`} = ${formatApproxNumber(v)}`),
  }
}

/**
 * Résout numériquement f(x) = g(x) sur [xMin, xMax] par balayage + dichotomie.
 */
export function solveNumericEquation(
  equationStr: string,
  xMin: number,
  xMax: number,
  angleMode: AngleMode,
): { ok: boolean; roots: number[]; error?: string } {
  const parts = equationStr.split('=')
  const lhs = parts[0]?.trim() ?? ''
  const rhs = parts[1]?.trim() ?? '0'
  if (!lhs) return { ok: false, roots: [], error: 'Équation vide' }

  const f = (x: number): number => {
    const v1 = evaluateRawNumber(lhs, { angleMode, x })
    const v2 = evaluateRawNumber(rhs, { angleMode, x })
    return v1 - v2
  }

  const steps = 400
  const dx = (xMax - xMin) / steps
  const roots: number[] = []

  try {
    let prevX = xMin
    let prevY = f(prevX)

    for (let i = 1; i <= steps; i += 1) {
      const currX = xMin + i * dx
      let currY: number
      try {
        currY = f(currX)
      } catch {
        prevX = currX
        prevY = NaN
        continue
      }

      if (Number.isFinite(prevY) && Number.isFinite(currY)) {
        if (Math.abs(currY) < 1e-10) {
          if (!roots.some((r) => Math.abs(r - currX) < 1e-4)) roots.push(currX)
        } else if (prevY * currY < 0) {
          let lo = prevX
          let hi = currX
          let yLo = prevY
          for (let iter = 0; iter < 50; iter += 1) {
            const mid = (lo + hi) / 2
            const yMid = f(mid)
            if (Math.abs(yMid) < 1e-11) {
              lo = hi = mid
              break
            }
            if (yLo * yMid <= 0) {
              hi = mid
            } else {
              lo = mid
              yLo = yMid
            }
          }
          const root = (lo + hi) / 2
          if (!roots.some((r) => Math.abs(r - root) < 1e-4)) {
            roots.push(Math.abs(root) < 1e-10 ? 0 : root)
          }
        }
      }
      prevX = currX
      prevY = currY
    }
    return { ok: true, roots }
  } catch (err) {
    return {
      ok: false,
      roots: [],
      error: err instanceof Error ? err.message : 'Erreur de résolution numérique',
    }
  }
}

// =========================================================================
// 4. STATISTIQUES & PROBABILITÉS
// =========================================================================

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  if (lo === hi) return sorted[lo]
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

export function computeStatistics(
  entries: Array<{ value: number; freq?: number }>,
): StatsSummary | null {
  const expanded: number[] = []
  for (const e of entries) {
    if (!Number.isFinite(e.value)) continue
    const f = Math.max(1, Math.round(e.freq ?? 1))
    for (let i = 0; i < Math.min(f, 5000); i += 1) {
      expanded.push(e.value)
    }
  }
  if (expanded.length === 0) return null

  expanded.sort((a, b) => a - b)
  const count = expanded.length
  const sum = expanded.reduce((acc, v) => acc + v, 0)
  const mean = sum / count
  const sqDiffSum = expanded.reduce((acc, v) => acc + (v - mean) ** 2, 0)
  const variancePop = sqDiffSum / count
  const stdPop = Math.sqrt(variancePop)
  const stdSample = count > 1 ? Math.sqrt(sqDiffSum / (count - 1)) : 0

  return {
    count,
    sum,
    mean,
    variancePop,
    stdPop,
    stdSample,
    min: expanded[0],
    q1: quantile(expanded, 0.25),
    median: quantile(expanded, 0.5),
    q3: quantile(expanded, 0.75),
    max: expanded[count - 1],
  }
}

// Error function approximation (Abramowitz & Stegun 7.1.26, error < 1.5e-7)
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * ax)
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax)
  return sign * y
}

export function normalCdf(x: number, mu: number, sigma: number): number {
  if (sigma <= 0) return x >= mu ? 1 : 0
  return 0.5 * (1 + erf((x - mu) / (sigma * Math.SQRT2)))
}

export function normalBetween(a: number, b: number, mu: number, sigma: number): number {
  return Math.max(0, normalCdf(b, mu, sigma) - normalCdf(a, mu, sigma))
}

export function binomialPmf(k: number, n: number, p: number): number {
  const ki = Math.round(k)
  const ni = Math.round(n)
  if (ki < 0 || ki > ni || p < 0 || p > 1) return 0
  return nCr(ni, ki) * Math.pow(p, ki) * Math.pow(1 - p, ni - ki)
}

export function binomialCdf(k: number, n: number, p: number): number {
  const ki = Math.min(Math.round(k), Math.round(n))
  let total = 0
  for (let i = 0; i <= ki; i += 1) {
    total += binomialPmf(i, n, p)
  }
  return Math.min(1, total)
}

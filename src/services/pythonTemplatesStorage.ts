export type PythonTemplateKind = 'schema' | 'exercise' | 'calc'

export interface PythonLabTemplate {
  id: string
  title: string
  kind: PythonTemplateKind
  subject: string
  code: string
  createdAt: number
  isBuiltIn?: boolean
}

const STORAGE_KEY = 'tafakkur_python_lab_templates_v1'

export const BUILTIN_PYTHON_TEMPLATES: PythonLabTemplate[] = [
  {
    id: 'builtin-pompe-hq',
    title: 'Courbe Pompe H(Q) & Réseau',
    kind: 'schema',
    subject: 'Méca Fluides',
    createdAt: 1,
    isBuiltIn: true,
    code: `import numpy as np
import matplotlib.pyplot as plt

# Paramètres hydrauliques
Q = np.linspace(0, 12, 300)  # Débit en m^3/h
H_pompe = 12.0 - 0.045 * Q**2
H_reseau = 2.0 + 0.12 * Q**2

# Point de fonctionnement (intersection analytique)
Q_star = np.sqrt((12.0 - 2.0) / (0.12 + 0.045))
H_star = 2.0 + 0.12 * Q_star**2

fig, ax = plt.subplots(figsize=(6.8, 4.4))
ax.plot(Q, H_pompe, color='#1D4ED8', lw=2.3, label=r'Pompe $H_p(Q) = 12 - 0{,}045\,Q^2$')
ax.plot(Q, H_reseau, color='#DC2626', lw=2.3, label=r'Réseau $H_r(Q) = 2 + 0{,}12\,Q^2$')

ax.scatter([Q_star], [H_star], color='#059669', s=75, zorder=5)
ax.vlines(Q_star, 0, H_star, color='#059669', ls='--', lw=1.2)
ax.hlines(H_star, 0, Q_star, color='#059669', ls='--', lw=1.2)
ax.annotate(
    f'Point de fonctionnement\\n$Q^* = {Q_star:.2f}$ m³/h, $H^* = {H_star:.2f}$ m',
    xy=(Q_star, H_star),
    xytext=(Q_star + 1.0, H_star + 1.8),
    fontsize=9.5,
    fontweight='bold',
    color='#065F46',
    arrowprops=dict(arrowstyle='->', color='#059669', lw=1.4),
    bbox=dict(boxstyle='round,pad=0.35', fc='#ECFDF5', ec='#10B981', lw=1),
)

ax.set_xlim(0, 12)
ax.set_ylim(0, 14)
ax.set_xlabel(r'Débit volumique $Q$ ($\mathrm{m^3/h}$)', fontsize=10.5)
ax.set_ylabel(r'Hauteur manométrique $H$ ($\mathrm{mCE}$)', fontsize=10.5)
ax.set_title('Intersection Pompe / Réseau — Point de fonctionnement', fontsize=11.5, fontweight='bold')
ax.grid(True, linestyle=':', alpha=0.55)
ax.legend(loc='upper right', fontsize=9)
print(f"Point de fonctionnement : Q* = {Q_star:.2f} m3/h | H* = {H_star:.2f} mCE")`,
  },
  {
    id: 'builtin-rdm-poutre',
    title: 'Exo aléatoire — Poutre sur 2 appuis',
    kind: 'exercise',
    subject: 'RDM',
    createdAt: 2,
    isBuiltIn: true,
    code: `import random
import numpy as np
import matplotlib.pyplot as plt

# Tirage aléatoire de paramètres réalistes (0 token !)
L = random.choice([2.0, 3.0, 4.0, 5.0, 6.0, 8.0])
ratio = random.choice([0.25, 0.3, 0.4, 0.5, 0.6, 0.75])
a = round(L * ratio, 2)
b = round(L - a, 2)
F = random.choice([4, 6, 8, 10, 12, 15, 20])  # kN

# Calculs exacts pour la correction (masquée par défaut)
R_B = F * a / L
R_A = F - R_B
M_max = R_A * a  # kN.m

# Schéma coté de l'énoncé (sans spoiler R_A, R_B ni M_max)
fig, ax = plt.subplots(figsize=(7.0, 3.2))
ax.plot([0, L], [0, 0], color='#0F172A', lw=5, solid_capstyle='butt')

# Appui simple A (triangle) et appui B (triangle + rouleaux)
tri_size = L * 0.045
ax.fill([0, -tri_size, tri_size], [0, -0.45, -0.45], color='#334155')
ax.fill([L, L - tri_size, L + tri_size], [0, -0.45, -0.45], color='#334155')
ax.plot([L - tri_size * 1.2, L + tri_size * 1.2], [-0.56, -0.56], color='#334155', lw=2)
ax.text(0, -0.82, 'A', ha='center', fontsize=11, fontweight='bold', color='#0F172A')
ax.text(L, -0.82, 'B', ha='center', fontsize=11, fontweight='bold', color='#0F172A')

# Charge ponctuelle F
ax.annotate(
    '',
    xy=(a, 0.05),
    xytext=(a, 1.35),
    arrowprops=dict(arrowstyle='-|>', color='#DC2626', lw=2.6, mutation_scale=16),
)
ax.text(a, 1.48, f'F = {F} kN', ha='center', fontsize=11, fontweight='bold', color='#B91C1C')

# Cotations a et L
ax.annotate('', xy=(0, -1.15), xytext=(a, -1.15), arrowprops=dict(arrowstyle='<->', color='#0284C7', lw=1.4))
ax.text(a / 2, -1.38, f'a = {a} m', ha='center', fontsize=9.5, color='#0369A1', fontweight='bold')
ax.annotate('', xy=(0, -1.68), xytext=(L, -1.68), arrowprops=dict(arrowstyle='<->', color='#475569', lw=1.3))
ax.text(L / 2, -1.92, f'L = {L} m', ha='center', fontsize=9.5, color='#334155', fontweight='bold')

ax.set_xlim(-L * 0.12, L * 1.12)
ax.set_ylim(-2.15, 1.85)
ax.axis('off')
ax.set_title('Poutre isostatique sur 2 appuis — Charge ponctuelle', fontsize=11, fontweight='bold')

EXERCISE_DATA = {
    "title": f"Poutre sur 2 appuis (L = {L} m, F = {F} kN)",
    "statement": (
        f"Une poutre horizontale $AB$ de longueur $L = {L}\\,\\mathrm{{m}}$ repose sur deux appuis simples en $A$ et $B$. "
        f"Elle supporte une charge ponctuelle verticale $F = {F}\\,\\mathrm{{kN}}$ appliquée à la distance $a = {a}\\,\\mathrm{{m}}$ de l'appui $A$.\\n\\n"
        "1. Déterminer les réactions d'appui verticales $R_A$ et $R_B$.\\n"
        "2. Calculer le moment fléchissant maximal $M_{\\max}$ sous la charge."
    ),
    "solution": (
        f"**1. Réactions d'appui (PFS) :**\\n"
        f"- Moment en $A$ : $\\sum M_A = 0 \\implies R_B \\cdot L - F \\cdot a = 0 \\implies R_B = \\frac{{F \\cdot a}}{{L}} = \\frac{{{F} \\times {a}}}{{{L}}} = {R_B:.2f}\\,\\mathrm{{kN}}$\\n"
        f"- Somme des forces verticales : $R_A = F - R_B = {F} - {R_B:.2f} = {R_A:.2f}\\,\\mathrm{{kN}}$\\n\\n"
        f"**2. Moment fléchissant maximal :**\\n"
        f"Il est atteint au droit de la charge ($x = a = {a}\\,\\mathrm{{m}}$) :\\n"
        f"$$M_{{\\max}} = R_A \\cdot a = {R_A:.2f} \\times {a} = {M_max:.2f}\\,\\mathrm{{kN\\cdot m}}$$"
    ),
}`,
  },
  {
    id: 'builtin-thermo-circulateur',
    title: 'Exo aléatoire — Bilan thermique / Circulateur',
    kind: 'exercise',
    subject: 'Thermodynamique',
    createdAt: 3,
    isBuiltIn: true,
    code: `import random
import numpy as np
import matplotlib.pyplot as plt

# Tirage aléatoire de paramètres réalistes de chaufferie
P_kw = random.choice([40, 60, 80, 100, 120, 150, 200])
T_dep = random.choice([70, 75, 80, 85])
dT = random.choice([10, 15, 20])
T_ret = T_dep - dT

cp = 4185.0  # J/(kg.K)
rho = 975.0  # kg/m^3

# Résolution exacte
m_dot = (P_kw * 1000.0) / (cp * dT)          # kg/s
q_v_s = m_dot / rho                          # m^3/s
q_v_h = q_v_s * 3600.0                       # m^3/h

# Profil de température le long de l'émetteur (schéma d'énoncé sans révéler les débits)
x = np.linspace(0, 1, 100)
T_x = T_dep - dT * (1 - np.exp(-2.2 * x)) / (1 - np.exp(-2.2))

fig, ax = plt.subplots(figsize=(6.6, 3.8))
ax.plot(x * 100, T_x, color='#EA580C', lw=2.6, label='Température fluide $T(x)$')
ax.fill_between(x * 100, T_ret - 3, T_x, color='#FED7AA', alpha=0.35)
ax.scatter([0, 100], [T_dep, T_ret], color=['#DC2626', '#2563EB'], s=65, zorder=5)

ax.text(2, T_dep + 1.2, f'Départ $T_d = {T_dep}^\\circ$C', color='#B91C1C', fontweight='bold', fontsize=9.5)
ax.text(72, T_ret + 1.4, f'Retour $T_r = {T_ret}^\\circ$C', color='#1D4ED8', fontweight='bold', fontsize=9.5)
ax.annotate(
    f'$P = {P_kw}$ kW\\n$\\Delta T = {dT}$ K',
    xy=(50, (T_dep + T_ret) / 2),
    xytext=(55, T_dep - 2),
    fontsize=9.5,
    fontweight='bold',
    bbox=dict(boxstyle='round,pad=0.35', fc='#FFF7ED', ec='#F97316'),
)

ax.set_xlabel('Avancement dans le circuit de chauffage (%)', fontsize=10)
ax.set_ylabel('Température (°C)', fontsize=10)
ax.set_ylim(T_ret - 5, T_dep + 6)
ax.set_title('Chute de température sur une boucle de chauffage à eau', fontsize=11, fontweight='bold')
ax.grid(True, linestyle=':', alpha=0.55)

EXERCISE_DATA = {
    "title": f"Bilan thermique — Chaufferie {P_kw} kW (ΔT = {dT} K)",
    "statement": (
        f"Une chaufferie délivre une puissance thermique $P = {P_kw}\\,\\mathrm{{kW}}$ sur un réseau d'eau chaude "
        f"en régime \${T_dep}^\\circ\\mathrm{{C}} / {T_ret}^\\circ\\mathrm{{C}}$ ($\\Delta T = {dT}\\,\\mathrm{{K}}$). "
        f"On donne $c_p = {int(cp)}\\,\\mathrm{{J/(kg\\cdot K)}}$ et $\\rho = {int(rho)}\\,\\mathrm{{kg/m^3}}$.\\n\\n"
        "1. Calculer le débit massique $\\dot{m}$ (en $\\mathrm{kg/s}$).\\n"
        "2. En déduire le débit volumique $Q_v$ à fournir par le circulateur (en $\\mathrm{m^3/h}$)."
    ),
    "solution": (
        f"**1. Débit massique :**\\n"
        f"$$\\dot{{m}} = \\frac{{P}}{{c_p \\cdot \\Delta T}} = \\frac{{{P_kw} \\times 10^3}}{{{int(cp)} \\times {dT}}} = {m_dot:.3f}\\,\\mathrm{{kg/s}}$$\\n\\n"
        f"**2. Débit volumique du circulateur :**\\n"
        f"$$q_v = \\frac{{\\dot{{m}}}}{{\\rho}} = \\frac{{{m_dot:.3f}}}{{{int(rho)}}} = {q_v_s:.5f}\\,\\mathrm{{m^3/s}}$$\\n"
        f"$$Q_v = 3600 \\cdot q_v = {q_v_h:.2f}\\,\\mathrm{{m^3/h}}$$"
    ),
}`,
  },
]

function loadUserTemplates(): PythonLabTemplate[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is PythonLabTemplate =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).id === 'string' &&
          typeof (item as Record<string, unknown>).title === 'string' &&
          typeof (item as Record<string, unknown>).code === 'string',
      )
      .map((item) => ({
        id: item.id,
        title: item.title,
        kind:
          item.kind === 'schema' || item.kind === 'exercise' || item.kind === 'calc'
            ? item.kind
            : 'schema',
        subject: item.subject || 'Sciences',
        code: item.code,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        isBuiltIn: false,
      }))
  } catch {
    return []
  }
}

function writeUserTemplates(items: PythonLabTemplate[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Ignore quota errors
  }
}

export function getAllPythonTemplates(): PythonLabTemplate[] {
  const userItems = loadUserTemplates().sort((a, b) => b.createdAt - a.createdAt)
  return [...userItems, ...BUILTIN_PYTHON_TEMPLATES]
}

export function savePythonTemplate(input: {
  title: string
  kind: PythonTemplateKind
  subject: string
  code: string
}): PythonLabTemplate {
  const existing = loadUserTemplates()
  const created: PythonLabTemplate = {
    id: `pytpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: input.title.trim() || 'Script Python',
    kind: input.kind,
    subject: input.subject.trim() || 'Sciences',
    code: input.code,
    createdAt: Date.now(),
    isBuiltIn: false,
  }
  writeUserTemplates([created, ...existing])
  return created
}

export function deletePythonTemplate(id: string): PythonLabTemplate[] {
  const remaining = loadUserTemplates().filter((t) => t.id !== id)
  writeUserTemplates(remaining)
  return [...remaining, ...BUILTIN_PYTHON_TEMPLATES]
}

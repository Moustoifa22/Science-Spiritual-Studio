import type { ScienceDomainId, ScienceTopic } from '../engine/sessionTypes'

export interface ScienceDomainMeta {
  id: ScienceDomainId
  label: string
  badgeClass: string
  dotClass: string
}

export const SCIENCE_DOMAINS: readonly ScienceDomainMeta[] = [
  {
    id: 'energetique',
    label: 'Énergétique & Thermo',
    badgeClass: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
    dotClass: 'bg-amber-400',
  },
  {
    id: 'electricite',
    label: 'Électricité & Ondes',
    badgeClass: 'border-sky-400/25 bg-sky-400/10 text-sky-300',
    dotClass: 'bg-sky-400',
  },
  {
    id: 'fluides',
    label: 'Mécanique des Fluides',
    badgeClass: 'border-cyan-400/25 bg-cyan-400/10 text-cyan-300',
    dotClass: 'bg-cyan-400',
  },
  {
    id: 'cosmologie',
    label: 'Cosmos & Lumière',
    badgeClass: 'border-violet-400/25 bg-violet-400/10 text-violet-300',
    dotClass: 'bg-violet-400',
  },
  {
    id: 'biologie',
    label: 'Vivant & Biomimétisme',
    badgeClass: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
    dotClass: 'bg-emerald-400',
  },
  {
    id: 'maths',
    label: 'Maths dans la Nature',
    badgeClass: 'border-rose-400/25 bg-rose-400/10 text-rose-300',
    dotClass: 'bg-rose-400',
  },
] as const

export function getDomainMeta(domain: ScienceDomainId | 'libre'): {
  label: string
  badgeClass: string
} {
  if (domain === 'libre') {
    return {
      label: 'Exploration libre',
      badgeClass: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300',
    }
  }
  const found = SCIENCE_DOMAINS.find((item) => item.id === domain)
  return (
    found ?? {
      label: 'Science',
      badgeClass: 'border-white/15 bg-white/5 text-slate-300',
    }
  )
}

export const STARTER_TOPICS: readonly ScienceTopic[] = [
  {
    id: 'cycle-eau-machine-thermique',
    domain: 'energetique',
    title: "Le cycle de l'eau comme machine thermique planétaire",
    subtitle: 'Chaleur latente de vaporisation, rayonnement solaire et bilan énergétique global.',
    promptSeed:
      "Explique comment le cycle de l'eau fonctionne comme une immense machine thermique alimentée par le rayonnement solaire : chaleur latente de vaporisation, convection atmosphérique, condensation et bilan énergétique planétaire. Propose un défi quantitatif d'ordre de grandeur sur la puissance solaire mobilisée par l'évaporation des océans.",
  },
  {
    id: 'transport-electricite-haute-tension',
    domain: 'electricite',
    title: "Pourquoi le transport d'électricité se fait en haute tension",
    subtitle: "Pertes Joule P = R·I², loi d'Ohm et rôle des transformateurs sur les réseaux.",
    promptSeed:
      "Explique rigoureusement pourquoi le transport longue distance de l'énergie électrique impose d'élever la tension : pertes par effet Joule P = R I^2, loi d'Ohm, puissance apparente et transformateurs. Propose un défi de calcul comparant les pertes en ligne entre 20 kV et 400 kV pour une puissance donnée.",
  },
  {
    id: 'arbres-montee-seve-100m',
    domain: 'fluides',
    title: "Comment les arbres font monter l'eau à 100 mètres sans pompe",
    subtitle: 'Capillarité, pression négative (cohésion-tension), loi de Jurin et loi de Poiseuille.',
    promptSeed:
      "Explique la physique de la montée de la sève dans les séquoias géants jusqu'à 100 mètres sans pompe mécanique : limites de la loi de Jurin seule, théorie de la cohésion-tension dans le xylème, évapotranspiration et pertes de charge visqueuses selon Hagen-Poiseuille. Propose un défi d'estimation de hauteur capillaire et de pression hydrostatique.",
  },
  {
    id: 'photon-solaire-zone-habitable',
    domain: 'cosmologie',
    title: "L'énergie d'un photon solaire et la zone habitable",
    subtitle: 'Loi de Planck, loi de Stefan-Boltzmann et bilan radiatif terrestre.',
    promptSeed:
      "Relie l'énergie d'un photon solaire (loi de Planck E = hν = hc/λ) au bilan radiatif d'une planète (loi de Stefan-Boltzmann et albédo) pour expliquer la notion de zone habitable et la température d'équilibre de la Terre. Propose un défi de démonstration de la température d'équilibre radiative sans effet de serre.",
  },
  {
    id: 'efficacite-coeur-vaisseaux',
    domain: 'biologie',
    title: "L'efficacité énergétique du cœur humain et des vaisseaux",
    subtitle: 'Loi de Murray, pertes de charge vasculaires et travail mécanique cardiaque.',
    promptSeed:
      "Analyse l'efficacité énergétique du système cardiovasculaire humain : travail mécanique du cœur (P·ΔV), débit cardiaque et loi de Murray (r_0^3 = r_1^3 + r_2^3) qui minimise la puissance dissipée par viscosité et le coût métabolique du volume sanguin. Propose un défi d'optimisation par dérivation conduisant à la loi de Murray.",
  },
  {
    id: 'alveoles-abeilles-hexagonales',
    domain: 'maths',
    title: 'Pourquoi les alvéoles d’abeilles sont hexagonales',
    subtitle: 'Optimisation géométrique périmètre/aire par dérivation et pavage du plan.',
    promptSeed:
      "Explique mathématiquement pourquoi le pavage hexagonal régulier des alvéoles d'abeilles minimise la quantité de cire nécessaire pour une surface donnée (comparaison avec le triangle équilatéral et le carré, théorème du nid d'abeille de Thomas Hales). Propose un défi de comparaison analytique du périmètre à aire constante entre triangle, carré et hexagone régulier.",
  },
] as const

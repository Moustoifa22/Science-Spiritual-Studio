export type ScienceDomainId =
  | 'energetique'
  | 'electricite'
  | 'fluides'
  | 'cosmologie'
  | 'biologie'
  | 'maths'

export interface ScienceTopic {
  id: string
  domain: ScienceDomainId
  title: string
  subtitle: string
  promptSeed: string
}

export interface DemonstrationChallenge {
  title: string
  statementMarkdown: string
  hintMarkdown: string
  fullSolutionMarkdown: string
  toolsNeeded: string[]
}

export interface SessionMessage {
  role: 'user' | 'model'
  text: string
}

export interface ExplorationSession {
  id: string
  createdAt: string
  domain: ScienceDomainId | 'libre'
  title: string
  phenomenonMarkdown: string
  contemplationMarkdown: string
  challenge: DemonstrationChallenge
  messages: SessionMessage[]
  modelUsed?: string
}

export interface SavedLibraryItem extends ExplorationSession {
  savedAt: string
  personalNotes?: string
}

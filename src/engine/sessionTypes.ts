import type { SpacedRepetitionState } from './spacedRepetition'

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

export type CognitiveStep = 1 | 2 | 3 | 4 | 5

export interface PretestState {
  question: string
  hints?: string[]
  userAttempt: string
  feedback: string
  completedAt?: number
}

export interface ModelingStepCheckpoint {
  question: string
  hint: string
  expectedIdea: string
}

export interface ModelingStepBlock {
  title: string
  markdown: string
  checkpoint?: ModelingStepCheckpoint
}

export interface SourceDocumentMeta {
  id: string
  name: string
  kind: 'text' | 'pdf' | 'image' | 'atelier'
  pageRange?: string
  mode?: 'text-eco' | 'vision'
}

export interface ProfessorIntermediateStep {
  question: string
  hint: string
  keyIdea: string
}

export interface ProfessorQuestionItem {
  id: string
  originalQuestion: string
  userAttemptStatus?: 'none' | 'partial' | 'correct' | 'to_fix'
  intermediateSteps: ProfessorIntermediateStep[]
}

export interface AtelierRecallFeedback {
  score: number
  validatedPoints: string[]
  missingPoints: string[]
  targetedHint: string
}

export interface AtelierRecallState {
  bestScore: number
  attempts: number
  lastFeedback?: AtelierRecallFeedback
  completedAt?: number
}

export interface FeynmanOralVerdict {
  score: number
  clarityStrengths: string[]
  jargonOrGaps: string[]
  keyTakeaway: string
}

export interface FeynmanOralState {
  bestScore: number
  attempts: number
  lastVerdict?: FeynmanOralVerdict
  completedAt?: number
}

export interface CognitiveJourney {
  currentStep: CognitiveStep
  completedSteps: number[]
  pretest?: PretestState
  atelierRecall?: AtelierRecallState
  feynmanOral?: FeynmanOralState
  spacedRepetition?: SpacedRepetitionState
  linkedNotebookId?: string
  linkedPageId?: string
  masteryScore?: number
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
  pretestQuestion?: string
  pretestHints?: string[]
  modelingSteps?: ModelingStepBlock[]
  visualChallenge?: string
  sourceDocuments?: SourceDocumentMeta[]
  sourceDigest?: string
  professorQuestions?: ProfessorQuestionItem[]
  cognitiveJourney?: CognitiveJourney
}

export interface SavedLibraryItem extends ExplorationSession {
  savedAt: string
  personalNotes?: string
}

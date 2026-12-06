import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  BookMarked,
  BookOpen,
  CheckCircle2,
  Compass,
  Download,
  Eye,
  EyeOff,
  FileText,
  FlaskConical,
  GraduationCap,
  MessageSquare,
  PenTool,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react'
import { useLiveMentor } from '../context/LiveMentorContext'
import { getDomainMeta, SCIENCE_DOMAINS } from '../data/scienceTopics'
import type { SavedLibraryItem, ScienceDomainId } from '../engine/sessionTypes'
import {
  deleteLibraryItem,
  exportLibraryToJson,
  getLibraryItems,
  importLibraryFromJson,
  updateItemNotes,
} from '../services/libraryService'
import { CognitiveProgressBar } from './CognitiveProgressBar'
import { MathMarkdown } from './MathMarkdown'

export interface LibraryViewProps {
  onOpenInExplore: (item: SavedLibraryItem) => void
  onOpenInAtelier: (item: SavedLibraryItem) => void
  onGoToExplore: () => void
  onLibraryChanged?: () => void
}

type DomainFilter = 'all' | ScienceDomainId | 'libre'

interface SyncNotice {
  ok: boolean
  message: string
}

function formatFrenchDate(isoString: string): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function buildPlainExcerpt(markdown: string, maxLength = 145): string {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' [équation] ')
    .replace(/\$[^$]+\$/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (cleaned.length <= maxLength) return cleaned
  return `${cleaned.slice(0, maxLength).trimEnd()}…`
}

export function LibraryView({
  onOpenInExplore,
  onOpenInAtelier,
  onGoToExplore,
  onLibraryChanged,
}: LibraryViewProps) {
  const { openFeynmanChallenge } = useLiveMentor()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [items, setItems] = useState<SavedLibraryItem[]>(() => getLibraryItems())
  const [searchQuery, setSearchQuery] = useState('')
  const [domainFilter, setDomainFilter] = useState<DomainFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [syncNotice, setSyncNotice] = useState<SyncNotice | null>(null)

  // Detail view states
  const [showSolution, setShowSolution] = useState(false)
  const [notesDraft, setNotesDraft] = useState('')
  const [notesSavedLabel, setNotesSavedLabel] = useState<string | null>(null)

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId],
  )

  useEffect(() => {
    setShowSolution(false)
    setNotesSavedLabel(null)
    setNotesDraft(selectedItem?.personalNotes ?? '')
  }, [selectedItem?.id])

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    return items.filter((item) => {
      if (domainFilter !== 'all' && item.domain !== domainFilter) {
        return false
      }
      if (!query) return true
      const haystack = [
        item.title,
        item.phenomenonMarkdown,
        item.contemplationMarkdown,
        item.challenge.title,
        item.personalNotes ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  }, [items, searchQuery, domainFilter])

  const handleExport = () => {
    if (items.length === 0) return
    exportLibraryToJson()
    setSyncNotice({
      ok: true,
      message: `${items.length} ${items.length > 1 ? 'fiches exportées' : 'fiche exportée'} au format JSON.`,
    })
  }

  const handleImportFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    const reader = new FileReader()
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : ''
      const result = importLibraryFromJson(content)
      if (!result.ok || !result.items) {
        setSyncNotice({
          ok: false,
          message: result.error || "Échec de l'import JSON.",
        })
        return
      }

      setItems(result.items)
      onLibraryChanged?.()

      const parts: string[] = []
      if (result.added > 0) {
        parts.push(
          `${result.added} ${result.added > 1 ? 'fiches importées' : 'fiche importée'}`,
        )
      }
      if (result.updated > 0) {
        parts.push(
          `${result.updated} ${result.updated > 1 ? 'mises à jour' : 'mise à jour'}`,
        )
      }
      const summary =
        parts.length > 0
          ? parts.join(', ')
          : 'Aucune nouvelle fiche à importer (déjà à jour)'

      setSyncNotice({
        ok: true,
        message: `${summary} · ${result.total} au total.`,
      })
    }
    reader.onerror = () => {
      setSyncNotice({
        ok: false,
        message: 'Impossible de lire le fichier sélectionné.',
      })
    }
    reader.readAsText(file)
  }

  const handleDelete = (id: string) => {
    const next = deleteLibraryItem(id)
    setItems(next)
    setConfirmDeleteId(null)
    if (selectedId === id) {
      setSelectedId(null)
    }
    onLibraryChanged?.()
  }

  const handleSaveNotes = (nextText?: string) => {
    if (!selectedItem) return
    const textToSave = nextText ?? notesDraft
    const next = updateItemNotes(selectedItem.id, textToSave)
    setItems(next)
    setNotesSavedLabel('Notes enregistrées')
    window.setTimeout(() => setNotesSavedLabel(null), 2200)
  }

  // =========================================================================
  // VUE DÉTAIL D'UNE FICHE SAUVEGARDÉE
  // =========================================================================
  if (selectedItem) {
    const domainMeta = getDomainMeta(selectedItem.domain)

    return (
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Barre supérieure */}
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#131A26] px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:border-white/20 hover:text-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Retour à la Bibliothèque
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${domainMeta.badgeClass}`}
              >
                {domainMeta.label}
              </span>
              <span className="rounded-full border border-white/10 bg-[#131A26] px-2.5 py-1 text-[11px] text-slate-400">
                Enregistrée le {formatFrenchDate(selectedItem.savedAt)}
              </span>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100 md:text-3xl">
              {selectedItem.title}
            </h1>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openFeynmanChallenge(selectedItem)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:border-amber-400/50 hover:bg-amber-400/20"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                Défi Feynman (Oral)
              </button>

              <button
                type="button"
                onClick={() => onOpenInExplore(selectedItem)}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#131A26] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-400/35 hover:text-emerald-200"
              >
                <Compass className="h-3.5 w-3.5 text-emerald-400" />
                Rouvrir dans Explorer
              </button>

              <button
                type="button"
                onClick={() => onOpenInAtelier(selectedItem)}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
              >
                <PenTool className="h-3.5 w-3.5" />
                {selectedItem.cognitiveJourney?.linkedPageId
                  ? 'Ouvrir sa page Atelier →'
                  : "Résoudre dans l'Atelier →"}
              </button>
            </div>
          </div>

          <CognitiveProgressBar journey={selectedItem.cognitiveJourney} />
        </header>

        {/* Phénomène & Lois */}
        <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2.5 border-b border-white/10 pb-3.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/20 bg-sky-400/10 text-sky-300">
              <FlaskConical className="h-4 w-4" />
            </div>
            <h2 className="text-base font-semibold text-slate-100">
              Phénomène &amp; Lois
            </h2>
          </div>
          <MathMarkdown content={selectedItem.phenomenonMarkdown} />
        </section>

        {/* Contemplation */}
        <section className="rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-[#131A26] via-[#131D27] to-[#171C24] p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2.5 border-b border-emerald-400/15 pb-3.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-300">
              <Sparkles className="h-4 w-4" />
            </div>
            <h2 className="text-base font-semibold text-slate-100">
              Contemplation (Tafakkur)
            </h2>
          </div>
          <MathMarkdown content={selectedItem.contemplationMarkdown} />
        </section>

        {/* Défi & Solution repliable */}
        <section className="rounded-2xl border border-amber-400/20 bg-[#131A26] p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-400/25 bg-amber-400/10 text-amber-300">
                <BookMarked className="h-4 w-4" />
              </div>
              <div>
                <p className="text-[11px] font-medium tracking-wider text-amber-300 uppercase">
                  Défi &amp; Solution
                </p>
                <h2 className="text-base font-semibold text-slate-100">
                  {selectedItem.challenge.title}
                </h2>
              </div>
            </div>

            {selectedItem.challenge.toolsNeeded.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Wrench className="mr-0.5 h-3.5 w-3.5 text-slate-500" />
                {selectedItem.challenge.toolsNeeded.map((tool) => (
                  <span
                    key={tool}
                    className="rounded-lg border border-white/10 bg-[#0B0F17] px-2.5 py-0.5 text-xs text-slate-300"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            )}
          </div>

          <MathMarkdown content={selectedItem.challenge.statementMarkdown} />

          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowSolution((prev) => !prev)}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-400/35 hover:text-emerald-200"
            >
              {showSolution ? (
                <EyeOff className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <Eye className="h-3.5 w-3.5 text-emerald-400" />
              )}
              {showSolution
                ? 'Masquer la démonstration'
                : 'Afficher la démonstration complète'}
            </button>
          </div>

          {showSolution && (
            <div className="mt-4 rounded-xl border border-emerald-400/25 bg-[#0B0F17]/80 p-4 sm:p-5">
              <MathMarkdown content={selectedItem.challenge.fullSolutionMarkdown} />
            </div>
          )}
        </section>

        {/* Notes personnelles */}
        <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/20 bg-emerald-500/10 text-emerald-400">
                <FileText className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Notes personnelles
                </h2>
                <p className="text-xs text-slate-400">
                  Vos remarques, formules clés ou liens avec d&apos;autres sujets.
                </p>
              </div>
            </div>

            {notesSavedLabel && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {notesSavedLabel}
              </span>
            )}
          </div>

          <textarea
            rows={4}
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={() => {
              if (notesDraft !== (selectedItem.personalNotes ?? '')) {
                handleSaveNotes(notesDraft)
              }
            }}
            placeholder="Notez ici vos formules à retenir, idées ou pistes de réflexion…"
            className="w-full resize-y rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
          />

          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => handleSaveNotes()}
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25"
            >
              <Save className="h-3.5 w-3.5" />
              Enregistrer les notes
            </button>
          </div>
        </section>

        {/* Aperçu du fil socratique sauvegardé (si présent) */}
        {selectedItem.messages.length > 0 && (
          <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-slate-100">
                  Échanges enregistrés avec le Mentor ({selectedItem.messages.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => openFeynmanChallenge(selectedItem)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:border-amber-400/50 hover:bg-amber-400/20"
              >
                <GraduationCap className="h-3.5 w-3.5" />
                Défi Feynman (Oral)
              </button>

              <button
                type="button"
                onClick={() => onOpenInExplore(selectedItem)}
                className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
              >
                Continuer la discussion →
              </button>
            </div>
            <div className="space-y-3">
              {selectedItem.messages.map((msg, index) => (
                <div
                  key={`${msg.role}-${index}`}
                  className={`rounded-xl border p-3.5 ${
                    msg.role === 'user'
                      ? 'border-emerald-400/20 bg-emerald-500/8'
                      : 'border-white/10 bg-[#0B0F17]/80'
                  }`}
                >
                  <p
                    className={`mb-1 text-[11px] font-semibold uppercase ${
                      msg.role === 'user' ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {msg.role === 'user' ? 'Vous' : 'Mentor Tafakkur'}
                  </p>
                  <MathMarkdown content={msg.text} className="text-sm" />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    )
  }

  // =========================================================================
  // VUE LISTE / GRILLE DE LA BIBLIOTHÈQUE
  // =========================================================================
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* En-tête & Synchronisation JSON */}
      <section className="rounded-2xl border border-white/10 bg-[#131A26] p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-500/10 px-3 py-0.5 text-xs font-medium text-emerald-300">
                <BookOpen className="h-3.5 w-3.5" />
                {items.length}{' '}
                {items.length > 1 ? 'fiches sauvegardées' : 'fiche sauvegardée'}
              </span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100 md:text-3xl">
              Bibliothèque
            </h1>
            <p className="text-sm text-slate-400">
              Votre carnet personnel hors-ligne de lois physiques, démonstrations et
              méditations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:text-amber-200"
            >
              <Upload className="h-3.5 w-3.5 text-amber-300" />
              Importer JSON
            </button>

            <button
              type="button"
              disabled={items.length === 0}
              onClick={handleExport}
              className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              Exporter JSON
            </button>
          </div>
        </div>

        {syncNotice && (
          <div
            role="status"
            className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              syncNotice.ok
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-400/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {syncNotice.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              )}
              <span>{syncNotice.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="shrink-0 underline opacity-80 hover:opacity-100"
            >
              Fermer
            </button>
          </div>
        )}
      </section>

      {/* Recherche & Filtres par domaine */}
      {items.length > 0 && (
        <section className="space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher dans vos titres, lois physiques ou notes personnelles…"
              className="w-full rounded-xl border border-white/10 bg-[#131A26] py-2.5 pr-4 pl-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none"
            />
          </div>

          <div
            className="flex flex-wrap items-center gap-2"
            role="tablist"
            aria-label="Filtrer la bibliothèque par domaine"
          >
            <button
              type="button"
              role="tab"
              aria-selected={domainFilter === 'all'}
              onClick={() => setDomainFilter('all')}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                domainFilter === 'all'
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-[#131A26] text-slate-400 hover:border-white/20 hover:text-slate-200'
              }`}
            >
              Tous
            </button>

            {SCIENCE_DOMAINS.map((domain) => {
              const isActive = domainFilter === domain.id
              return (
                <button
                  key={domain.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setDomainFilter(domain.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    isActive
                      ? domain.badgeClass
                      : 'border-white/10 bg-[#131A26] text-slate-400 hover:border-white/20 hover:text-slate-200'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${domain.dotClass}`} />
                  {domain.label}
                </button>
              )
            })}

            <button
              type="button"
              role="tab"
              aria-selected={domainFilter === 'libre'}
              onClick={() => setDomainFilter('libre')}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                domainFilter === 'libre'
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/10 bg-[#131A26] text-slate-400 hover:border-white/20 hover:text-slate-200'
              }`}
            >
              Libre
            </button>
          </div>
        </section>
      )}

      {/* État vide ou Grille des fiches */}
      {items.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-white/15 bg-[#131A26]/70 p-10 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-400/20 bg-emerald-500/10 text-emerald-400">
            <BookOpen className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-100">
            Votre bibliothèque est encore vide
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-400">
            Lancez une session dans <strong className="text-slate-200">Explorer</strong>{' '}
            puis cliquez sur{' '}
            <strong className="text-emerald-300">
              Enregistrer dans la Bibliothèque
            </strong>
            , ou importez une sauvegarde JSON depuis un autre appareil.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onGoToExplore}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
            >
              <Compass className="h-4 w-4" />
              Aller dans Explorer
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B0F17] px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:text-amber-200"
            >
              <Upload className="h-4 w-4 text-amber-300" />
              Importer un fichier JSON
            </button>
          </div>
        </section>
      ) : filteredItems.length === 0 ? (
        <section className="rounded-2xl border border-white/10 bg-[#131A26] p-8 text-center">
          <p className="text-sm font-medium text-slate-200">
            Aucune fiche ne correspond à votre filtre.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('')
              setDomainFilter('all')
            }}
            className="mt-3 text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Réinitialiser la recherche
          </button>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredItems.map((item) => {
            const domainMeta = getDomainMeta(item.domain)
            const isConfirming = confirmDeleteId === item.id
            const excerpt = buildPlainExcerpt(item.phenomenonMarkdown)

            return (
              <article
                key={item.id}
                className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#131A26] p-5 transition-colors hover:border-emerald-400/30"
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className="space-y-3 text-left"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${domainMeta.badgeClass}`}
                    >
                      {domainMeta.label}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatFrenchDate(item.savedAt)}
                    </span>
                  </div>

                  <h2 className="text-base font-semibold leading-snug text-slate-100 hover:text-emerald-300">
                    {item.title}
                  </h2>

                  <p className="text-xs leading-relaxed text-slate-400">{excerpt}</p>
                </button>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    {item.personalNotes?.trim() && (
                      <span className="inline-flex items-center gap-1 text-amber-300/90">
                        <FileText className="h-3 w-3" />
                        Notes
                      </span>
                    )}
                    {item.messages.length > 0 && (
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <MessageSquare className="h-3 w-3" />
                        {item.messages.length}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="font-medium text-emerald-400 hover:text-emerald-300"
                    >
                      Ouvrir la fiche
                    </button>
                    {item.cognitiveJourney?.linkedPageId && (
                      <button
                        type="button"
                        onClick={() => onOpenInAtelier(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20"
                      >
                        <PenTool className="h-3 w-3" />
                        Ouvrir sa page Atelier
                      </button>
                    )}
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id)}
                        className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/30"
                      >
                        Confirmer
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-white/10 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        Annuler
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(item.id)}
                      aria-label={`Supprimer ${item.title}`}
                      className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </section>
      )}
    </div>
  )
}

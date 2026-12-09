import { useCallback, useState } from 'react'
import {
  Atom,
  BookOpen,
  Compass,
  Mic,
  PenTool,
  Radio,
  Settings,
} from 'lucide-react'
import { AtelierView } from './components/AtelierView'
import { ExploreView } from './components/ExploreView'
import { LibraryView } from './components/LibraryView'
import { LiveMentorDock } from './components/LiveMentorDock'
import { SettingsView } from './components/SettingsView'
import { LiveMentorProvider, useLiveMentor } from './context/LiveMentorContext'
import type {
  CognitiveJourney,
  CognitiveStep,
  ExplorationSession,
  SavedLibraryItem,
} from './engine/sessionTypes'
import { getDueSessions } from './engine/spacedRepetition'
import { ensureLinkedAtelierPage } from './services/atelierDb'
import { getApiKey, getSelectedModel } from './services/geminiService'
import { getLibraryItems, saveSessionToLibrary } from './services/libraryService'

type TabId = 'explorer' | 'atelier' | 'bibliotheque' | 'parametres'

interface NavItem {
  id: TabId
  label: string
  icon: typeof Compass
}

const NAV_ITEMS: NavItem[] = [
  { id: 'explorer', label: 'Explorer', icon: Compass },
  { id: 'atelier', label: 'Atelier', icon: PenTool },
  { id: 'bibliotheque', label: 'Bibliothèque', icon: BookOpen },
  { id: 'parametres', label: 'Paramètres', icon: Settings },
]

function AppShell() {
  const [activeTab, setActiveTab] = useState<TabId>('explorer')
  const [activeSession, setActiveSession] = useState<ExplorationSession | null>(null)
  const [hasApiKey, setHasApiKey] = useState<boolean>(() => Boolean(getApiKey()))
  const [selectedModel, setSelectedModel] = useState<string>(() => getSelectedModel())
  const [libraryCount, setLibraryCount] = useState<number>(() => getLibraryItems().length)
  const [dueCount, setDueCount] = useState<number>(
    () => getDueSessions(getLibraryItems()).length,
  )
  const [isAtelierFullscreen, setIsAtelierFullscreen] = useState(false)
  const [startBlankSheetNonce, setStartBlankSheetNonce] = useState(0)
  const [focusedAtelierQuestion, setFocusedAtelierQuestion] = useState<string | null>(
    null,
  )
  const [targetAtelierPage, setTargetAtelierPage] = useState<{
    notebookId: string
    pageId: string
  } | null>(null)

  const { status: liveStatus, openDock, connect: connectLive } = useLiveMentor()

  const handleQuickLiveAccess = useCallback(() => {
    openDock(true)
    if (liveStatus === 'idle' || liveStatus === 'error') {
      void connectLive()
    }
  }, [connectLive, liveStatus, openDock])

  const handleSelectTab = useCallback((tab: TabId) => {
    setActiveTab(tab)
    if (tab !== 'atelier') {
      setIsAtelierFullscreen(false)
    }
  }, [])

  const handleToggleFullscreen = useCallback((next?: boolean) => {
    setIsAtelierFullscreen((prev) => (next !== undefined ? next : !prev))
  }, [])

  const refreshApiStatus = useCallback(() => {
    setHasApiKey(Boolean(getApiKey()))
    setSelectedModel(getSelectedModel())
  }, [])

  const refreshLibraryCount = useCallback(() => {
    const all = getLibraryItems()
    setLibraryCount(all.length)
    setDueCount(getDueSessions(all).length)
  }, [])

  const handleOpenInAtelier = useCallback(
    async (
      session: ExplorationSession,
      options?: { blankSheet?: boolean; focusQuestion?: string },
    ) => {
      try {
        const { notebookId, pageId } = await ensureLinkedAtelierPage({
          conceptTitle: session.title,
          challengeTitle: session.challenge.title,
          existingNotebookId: session.cognitiveJourney?.linkedNotebookId,
          existingPageId: session.cognitiveJourney?.linkedPageId,
        })

        const prevJourney: CognitiveJourney = session.cognitiveJourney ?? {
          currentStep: session.pretestQuestion ? 1 : 2,
          completedSteps: [],
          masteryScore: 0,
        }

        const updatedSession: ExplorationSession = {
          ...session,
          cognitiveJourney: {
            ...prevJourney,
            currentStep: Math.max(prevJourney.currentStep, 3) as CognitiveStep,
            linkedNotebookId: notebookId,
            linkedPageId: pageId,
          },
        }

        saveSessionToLibrary(updatedSession)
        refreshLibraryCount()
        setActiveSession(updatedSession)
        setTargetAtelierPage({ notebookId, pageId })
        setFocusedAtelierQuestion(options?.focusQuestion ?? null)
        if (options?.blankSheet) {
          setStartBlankSheetNonce((n) => n + 1)
        }
        setActiveTab('atelier')
      } catch {
        setActiveSession(session)
        setFocusedAtelierQuestion(options?.focusQuestion ?? null)
        if (options?.blankSheet) {
          setStartBlankSheetNonce((n) => n + 1)
        }
        setActiveTab('atelier')
      }
    },
    [refreshLibraryCount],
  )

  const handleOpenSavedInExplore = useCallback((item: SavedLibraryItem) => {
    setActiveSession(item)
    setActiveTab('explorer')
  }, [])

  const handleUpdateSession = useCallback(
    (updated: ExplorationSession) => {
      setActiveSession(updated)
      saveSessionToLibrary(updated)
      refreshLibraryCount()
    },
    [refreshLibraryCount],
  )

  const hideChrome = activeTab === 'atelier' && isAtelierFullscreen
  const isLiveActive = liveStatus === 'connected' || liveStatus === 'connecting'

  return (
    <div className="min-h-dvh bg-[#0B0F17] text-slate-100 md:flex">
      {/* Barre latérale compacte — Tablette / Desktop (md+) */}
      {!hideChrome && (
        <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-64 md:shrink-0 md:flex-col md:border-r md:border-white/10 md:bg-[#0E1420]">
          <div className="flex items-center gap-3 border-b border-white/10 px-5 py-5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-500/10 text-emerald-400">
              <Atom className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold tracking-tight text-slate-100">
                Tafakkur Lab
              </p>
              <p className="truncate text-[11px] text-slate-400">
                Science, Ingénierie &amp; Contemplation
              </p>
            </div>
          </div>

          <nav className="flex-1 space-y-1.5 p-3" aria-label="Navigation principale">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const isActive = activeTab === item.id
              const showCount = item.id === 'bibliotheque' && libraryCount > 0
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'border border-emerald-400/25 bg-emerald-500/12 text-emerald-300'
                      : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </span>
                  {showCount && (
                    <span className="flex items-center gap-1">
                      {dueCount > 0 && (
                        <span
                          title={`${dueCount} concept(s) à réactiver aujourd'hui`}
                          className="rounded-md border border-amber-400/40 bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                        >
                          {dueCount}
                        </span>
                      )}
                      <span className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                        {libraryCount}
                      </span>
                    </span>
                  )}
                </button>
              )
            })}

            {/* Accès direct 1-clic Mentor Live */}
            <div className="pt-2">
              <button
                type="button"
                onClick={handleQuickLiveAccess}
                className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                  isLiveActive
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.2)]'
                    : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400/50 hover:bg-emerald-500/18'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Mic
                    className={`h-4 w-4 shrink-0 ${
                      isLiveActive ? 'animate-pulse text-emerald-300' : 'text-emerald-400'
                    }`}
                  />
                  Live
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isLiveActive
                      ? 'bg-emerald-500/30 text-emerald-200'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {isLiveActive ? 'Actif' : '1-clic'}
                </span>
              </button>
            </div>
          </nav>

          <div className="border-t border-white/10 p-4">
            <button
              type="button"
              onClick={() => handleSelectTab('parametres')}
              className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-[#131A26] px-3 py-2.5 text-left transition-colors hover:border-white/20"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-200">API Gemini</p>
                <p className="truncate font-mono text-[11px] text-slate-400">
                  {selectedModel === 'auto' ? 'mode auto' : selectedModel}
                </p>
              </div>
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  hasApiKey
                    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]'
                    : 'bg-amber-400'
                }`}
                title={hasApiKey ? 'Clé API configurée' : 'Clé API non configurée'}
              />
            </button>
          </div>
        </aside>
      )}

      {/* En-tête mobile (< md) */}
      {!hideChrome && (
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-white/10 bg-[#0B0F17]/90 px-4 py-3 backdrop-blur-md md:hidden">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-400/25 bg-emerald-500/10 text-emerald-400">
              <Atom className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold tracking-tight text-slate-100">
                Tafakkur Lab
              </p>
              <p className="text-[10px] text-slate-400">
                Science, Ingénierie &amp; Contemplation
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleQuickLiveAccess}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                isLiveActive
                  ? 'border-emerald-400/50 bg-emerald-500/25 text-emerald-200'
                  : 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200'
              }`}
            >
              <Radio
                className={`h-3.5 w-3.5 ${
                  isLiveActive ? 'animate-pulse text-emerald-300' : 'text-emerald-400'
                }`}
              />
              Live
            </button>

            <button
              type="button"
              onClick={() => handleSelectTab('parametres')}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                hasApiKey
                  ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-400/25 bg-amber-500/10 text-amber-300'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  hasApiKey ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {hasApiKey ? 'API' : 'Clé'}
            </button>
          </div>
        </header>
      )}

      {/* Contenu principal */}
      <main
        className={
          hideChrome
            ? 'flex-1'
            : 'flex-1 px-4 pt-6 pb-28 sm:px-6 md:px-10 md:py-8'
        }
      >
        {activeTab === 'explorer' && (
          <ExploreView
            activeSession={activeSession}
            onSessionChange={setActiveSession}
            hasApiKey={hasApiKey}
            onOpenSettings={() => handleSelectTab('parametres')}
            onOpenInAtelier={handleOpenInAtelier}
            onLibraryChanged={refreshLibraryCount}
          />
        )}

        {activeTab === 'atelier' && (
          <AtelierView
            activeSession={activeSession}
            targetPage={targetAtelierPage}
            initialBlankSheetNonce={startBlankSheetNonce}
            focusedQuestion={focusedAtelierQuestion}
            onUpdateSession={handleUpdateSession}
            onBackToExplore={() => handleSelectTab('explorer')}
            isFullscreen={isAtelierFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
            onGoToSettings={() => handleSelectTab('parametres')}
          />
        )}

        {activeTab === 'bibliotheque' && (
          <LibraryView
            onOpenInExplore={handleOpenSavedInExplore}
            onOpenInAtelier={handleOpenInAtelier}
            onGoToExplore={() => {
              setActiveSession(null)
              handleSelectTab('explorer')
            }}
            onLibraryChanged={refreshLibraryCount}
          />
        )}

        {activeTab === 'parametres' && (
          <SettingsView onApiKeyChange={refreshApiStatus} />
        )}
      </main>

      {/* Barre de navigation fixe en bas — Mobile (< md) */}
      {!hideChrome && (
        <nav
          aria-label="Navigation mobile"
          className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0E1420]/95 backdrop-blur-md md:hidden"
        >
          <div className="grid grid-cols-5 px-1.5 py-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon
              const isActive = activeTab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors ${
                    isActive
                      ? 'text-emerald-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  <span>{item.label}</span>
                </button>
              )
            })}
            <button
              type="button"
              onClick={handleQuickLiveAccess}
              className={`flex flex-col items-center justify-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition-colors ${
                isLiveActive
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-emerald-400 hover:bg-emerald-500/10'
              }`}
            >
              <Mic className={`h-5 w-5 ${isLiveActive ? 'animate-pulse' : ''}`} />
              <span>Live</span>
            </button>
          </div>
        </nav>
      )}

      {/* Dock flottant Mentor Live (persistant sur tous les onglets + Plein Écran) */}
      <LiveMentorDock
        onLibraryChanged={refreshLibraryCount}
        onSessionUpdated={(updated) => {
          setActiveSession((prev) => (prev?.id === updated.id ? updated : prev))
        }}
        onGoToSettings={() => handleSelectTab('parametres')}
      />
    </div>
  )
}

export function App() {
  return (
    <LiveMentorProvider>
      <AppShell />
    </LiveMentorProvider>
  )
}

export default App

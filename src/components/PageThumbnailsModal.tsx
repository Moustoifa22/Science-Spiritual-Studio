import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  LayoutGrid,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import type { AtelierPage } from '../services/atelierDb'
import { renderAtelierPageToDataUrl } from '../utils/canvasRenderer'

export interface PageThumbnailsModalProps {
  notebookTitle: string
  pages: AtelierPage[]
  activePageId: string
  onSelectPage: (pageId: string) => void
  onAddPage: () => void
  onDuplicatePage: (pageId: string) => void
  onReorderPages: (orderedIds: string[]) => void
  onDeletePage: (pageId: string) => void
  onClose: () => void
}

export function PageThumbnailsModal({
  notebookTitle,
  pages,
  activePageId,
  onSelectPage,
  onAddPage,
  onDuplicatePage,
  onReorderPages,
  onDeletePage,
  onClose,
}: PageThumbnailsModalProps) {
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({})
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const cacheRef = useRef<Map<string, { stamp: number; url: string }>>(new Map())

  useEffect(() => {
    let cancelled = false

    const generateThumbnails = async () => {
      for (const page of pages) {
        if (cancelled) return
        const cached = cacheRef.current.get(page.id)
        if (cached && cached.stamp === page.updatedAt) {
          setThumbnails((prev) =>
            prev[page.id] === cached.url ? prev : { ...prev, [page.id]: cached.url },
          )
          continue
        }
        try {
          const rendered = await renderAtelierPageToDataUrl(page, {
            maxDimension: 360,
            targetScale: 0.45,
            format: 'jpeg',
            jpegQuality: 0.72,
          })
          if (cancelled) return
          cacheRef.current.set(page.id, {
            stamp: page.updatedAt,
            url: rendered.dataUrl,
          })
          setThumbnails((prev) => ({ ...prev, [page.id]: rendered.dataUrl }))
        } catch {
          // Ignore single thumbnail failure
        }
      }
    }

    void generateThumbnails()
    return () => {
      cancelled = true
    }
  }, [pages])

  const movePage = (index: number, delta: -1 | 1) => {
    const targetIndex = index + delta
    if (targetIndex < 0 || targetIndex >= pages.length) return
    const next = [...pages]
    const [moved] = next.splice(index, 1)
    next.splice(targetIndex, 0, moved)
    onReorderPages(next.map((p) => p.id))
  }

  const handleDropOn = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null)
      return
    }
    const fromIdx = pages.findIndex((p) => p.id === draggedId)
    const toIdx = pages.findIndex((p) => p.id === targetId)
    setDraggedId(null)
    if (fromIdx < 0 || toIdx < 0) return
    const next = [...pages]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved)
    onReorderPages(next.map((p) => p.id))
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Miniatures des pages — ${notebookTitle}`}
    >
      <div className="flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0E1420] shadow-2xl">
        {/* En-tête */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/30 bg-emerald-500/15 text-emerald-300">
              <LayoutGrid className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-medium tracking-wider text-emerald-300 uppercase">
                Vue grille · {pages.length} {pages.length > 1 ? 'pages' : 'page'}
              </p>
              <h2 className="truncate text-sm font-semibold text-slate-100 sm:text-base">
                {notebookTitle}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onAddPage}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Nouvelle page
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la vue miniatures"
              className="rounded-xl border border-white/10 bg-[#131A26] p-2 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Grille des miniatures */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {pages.map((pg, idx) => {
              const isActive = pg.id === activePageId
              const thumbUrl = thumbnails[pg.id]
              const isConfirming = confirmDeleteId === pg.id
              const strokeCount = pg.strokes?.length ?? 0
              const imageCount = pg.images?.length ?? 0

              return (
                <div
                  key={pg.id}
                  draggable
                  onDragStart={() => setDraggedId(pg.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropOn(pg.id)}
                  onDragEnd={() => setDraggedId(null)}
                  className={`group flex flex-col overflow-hidden rounded-xl border bg-[#131A26] transition-all ${
                    isActive
                      ? 'border-emerald-400 ring-2 ring-emerald-400/30'
                      : draggedId === pg.id
                        ? 'border-sky-400/60 opacity-60'
                        : 'border-white/10 hover:border-white/25'
                  }`}
                >
                  {/* Aperçu cliquable */}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectPage(pg.id)
                      onClose()
                    }}
                    className="relative aspect-[4/3] w-full overflow-hidden bg-[#0B0F17]"
                    title={`Aller à ${pg.title}`}
                  >
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={pg.title}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-500">
                        <Loader2 className="h-4 w-4 animate-spin" />
                      </div>
                    )}

                    <span className="absolute top-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-100 backdrop-blur-sm">
                      {idx + 1}
                    </span>

                    {isActive && (
                      <span className="absolute top-1.5 right-1.5 rounded-md bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-slate-950">
                        Active
                      </span>
                    )}
                  </button>

                  {/* Infos + Actions */}
                  <div className="flex flex-col gap-1.5 border-t border-white/10 p-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-[11px] font-medium text-slate-200">
                        {pg.title}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-500">
                        {strokeCount > 0 ? `${strokeCount}t` : ''}
                        {imageCount > 0 ? ` ${imageCount}img` : ''}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      {/* Réordonner ← → */}
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => movePage(idx, -1)}
                          title="Déplacer avant"
                          aria-label="Déplacer la page avant"
                          className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100 disabled:opacity-30"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === pages.length - 1}
                          onClick={() => movePage(idx, 1)}
                          title="Déplacer après"
                          aria-label="Déplacer la page après"
                          className="rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-slate-100 disabled:opacity-30"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Dupliquer & Supprimer */}
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onDuplicatePage(pg.id)}
                          title="Dupliquer cette page"
                          aria-label={`Dupliquer ${pg.title}`}
                          className="rounded-md p-1 text-slate-400 hover:bg-sky-500/15 hover:text-sky-300"
                        >
                          <CopyPlus className="h-3.5 w-3.5" />
                        </button>

                        {isConfirming ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null)
                              onDeletePage(pg.id)
                            }}
                            className="rounded-md bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/35"
                          >
                            Suppr.
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(pg.id)}
                            title="Supprimer cette page"
                            aria-label={`Supprimer ${pg.title}`}
                            className="rounded-md p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

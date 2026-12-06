export type PyodideRuntimeStatus =
  | 'idle'
  | 'loading_runtime'
  | 'loading_packages'
  | 'ready'
  | 'error'

export interface PythonExerciseData {
  title: string
  statement: string
  solution: string
  hints?: string[]
}

export interface PythonFigureItem {
  dataUrl: string
  is3d: boolean
  elev?: number
  azim?: number
}

export interface PythonExecutionResult {
  ok: boolean
  images: string[]
  figures?: PythonFigureItem[]
  stdout: string
  stderr: string
  htmlOutput?: string
  exerciseData?: PythonExerciseData
  error?: string
}

interface PyodideInstance {
  loadPackage: (packages: string | string[]) => Promise<void>
  loadPackagesFromImports?: (code: string) => Promise<void>
  runPythonAsync: (code: string) => Promise<unknown>
  globals: {
    set: (name: string, value: unknown) => void
    delete: (name: string) => void
  }
}

declare global {
  interface Window {
    loadPyodide?: (config?: { indexURL?: string }) => Promise<PyodideInstance>
  }
}

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
const PYODIDE_SCRIPT_URL = `${PYODIDE_INDEX_URL}pyodide.js`

let runtimeStatus: PyodideRuntimeStatus = 'idle'
let pyodideInstance: PyodideInstance | null = null
let initPromise: Promise<PyodideInstance> | null = null
const statusListeners = new Set<(status: PyodideRuntimeStatus) => void>()

function setStatus(next: PyodideRuntimeStatus) {
  runtimeStatus = next
  for (const listener of statusListeners) {
    listener(next)
  }
}

export function getPyodideStatus(): PyodideRuntimeStatus {
  return runtimeStatus
}

export function subscribePyodideStatus(
  listener: (status: PyodideRuntimeStatus) => void,
): () => void {
  statusListeners.add(listener)
  listener(runtimeStatus)
  return () => {
    statusListeners.delete(listener)
  }
}

function loadPyodideScriptTag(): Promise<void> {
  if (typeof window.loadPyodide === 'function') {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PYODIDE_SCRIPT_URL}"]`,
    )
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener(
        'error',
        () => reject(new Error('Impossible de charger Pyodide depuis le CDN.')),
        { once: true },
      )
      return
    }

    const script = document.createElement('script')
    script.src = PYODIDE_SCRIPT_URL
    script.async = true
    script.onload = () => resolve()
    script.onerror = () =>
      reject(
        new Error(
          'Impossible de charger le moteur Python (vérifie ta connexion internet pour le 1er chargement).',
        ),
      )
    document.head.appendChild(script)
  })
}

/**
 * Charge Pyodide + numpy, matplotlib, sympy uniquement à la demande (singleton).
 */
export async function ensurePyodideReady(
  onStatus?: (status: PyodideRuntimeStatus) => void,
): Promise<PyodideInstance> {
  if (pyodideInstance) {
    onStatus?.('ready')
    return pyodideInstance
  }

  const unsub = onStatus ? subscribePyodideStatus(onStatus) : null

  if (!initPromise) {
    initPromise = (async () => {
      try {
        setStatus('loading_runtime')
        await loadPyodideScriptTag()
        if (typeof window.loadPyodide !== 'function') {
          throw new Error('loadPyodide introuvable après chargement du script.')
        }
        const instance = await window.loadPyodide({
          indexURL: PYODIDE_INDEX_URL,
        })

        setStatus('loading_packages')
        await instance.loadPackage(['numpy', 'matplotlib', 'sympy'])

        // Configure headless matplotlib backend once
        await instance.runPythonAsync(`
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
plt.rcParams['figure.facecolor'] = 'white'
plt.rcParams['axes.facecolor'] = 'white'
plt.rcParams['savefig.facecolor'] = 'white'
`)

        pyodideInstance = instance
        setStatus('ready')
        return instance
      } catch (err) {
        initPromise = null
        setStatus('error')
        throw err
      }
    })()
  }

  try {
    return await initPromise
  } finally {
    unsub?.()
  }
}

const PYTHON_RUNNER_WRAPPER = `
import io, sys, json, base64, traceback
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

_stdout_buf = io.StringIO()
_stderr_buf = io.StringIO()
_orig_stdout, _orig_stderr = sys.stdout, sys.stderr
_orig_show = plt.show

plt.close('all')
plt.show = lambda *args, **kwargs: None

_ns = {"__name__": "__main__"}
_error_msg = None

try:
    sys.stdout = _stdout_buf
    sys.stderr = _stderr_buf
    exec(_tafakkur_user_code, _ns)
except Exception as _exc:
    _tb_lines = traceback.format_exception(type(_exc), _exc, _exc.__traceback__)
    # Garde un traceback court et lisible (en filtrant le wrapper interne)
    _filtered = [l for l in _tb_lines if '<string>' in l or l.startswith('Traceback') or not l.startswith('  File ')]
    _error_msg = ''.join(_filtered[-6:]).strip() or str(_exc)
finally:
    sys.stdout = _orig_stdout
    sys.stderr = _orig_stderr
    plt.show = _orig_show

_images = []
_figures_meta = []
_tafakkur_3d_figs = {}

for _idx, _fig_num in enumerate(plt.get_fignums()):
    _fig = plt.figure(_fig_num)
    _axes_3d = [ax for ax in _fig.axes if getattr(ax, 'name', '') == '3d']
    _is_3d = len(_axes_3d) > 0
    _buf = io.BytesIO()
    _fig.savefig(_buf, format='png', dpi=150, bbox_inches='tight', facecolor='white')
    _buf.seek(0)
    _data_url = 'data:image/png;base64,' + base64.b64encode(_buf.read()).decode('ascii')
    _images.append(_data_url)

    if _is_3d:
        _ax0 = _axes_3d[0]
        _elev = float(getattr(_ax0, 'elev', 30.0) or 30.0)
        _azim = float(getattr(_ax0, 'azim', -60.0) or -60.0)
        _orig_lims = [
            (ax.get_xlim3d(), ax.get_ylim3d(), ax.get_zlim3d())
            for ax in _axes_3d
        ]
        _tafakkur_3d_figs[_idx] = {
            'fig': _fig,
            'axes': _axes_3d,
            'orig_lims': _orig_lims,
        }
        _figures_meta.append({
            'dataUrl': _data_url,
            'is3d': True,
            'elev': _elev,
            'azim': _azim,
        })
    else:
        _figures_meta.append({
            'dataUrl': _data_url,
            'is3d': False,
        })
        plt.close(_fig)

_exercise_data = None
_raw_ex = _ns.get('EXERCISE_DATA')
if isinstance(_raw_ex, dict):
    _hints = _raw_ex.get('hints')
    _exercise_data = {
        "title": str(_raw_ex.get('title', 'Exercice généré')),
        "statement": str(_raw_ex.get('statement', '')),
        "solution": str(_raw_ex.get('solution', '')),
        "hints": [str(h) for h in _hints] if isinstance(_hints, list) else None,
    }

_html_output = None
_raw_html = _ns.get('HTML_OUTPUT')
if isinstance(_raw_html, str) and _raw_html.strip():
    _html_output = _raw_html.strip()

json.dumps({
    "ok": _error_msg is None,
    "images": _images,
    "figures": _figures_meta,
    "stdout": _stdout_buf.getvalue(),
    "stderr": _stderr_buf.getvalue(),
    "htmlOutput": _html_output,
    "exerciseData": _exercise_data,
    "error": _error_msg,
})
`

export async function runPythonScript(
  code: string,
  onStatus?: (status: PyodideRuntimeStatus) => void,
): Promise<PythonExecutionResult> {
  const cleaned = code.trim()
  if (!cleaned) {
    return {
      ok: false,
      images: [],
      stdout: '',
      stderr: '',
      error: 'Le script Python est vide.',
    }
  }

  let pyodide: PyodideInstance
  try {
    pyodide = await ensurePyodideReady(onStatus)
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Impossible d’initialiser le moteur Python (Pyodide).'
    return {
      ok: false,
      images: [],
      stdout: '',
      stderr: '',
      error: msg,
    }
  }

  try {
    // Auto-détecte et charge les paquets Pyodide importés (scipy, pandas, PIL, networkx, etc.)
    if (typeof pyodide.loadPackagesFromImports === 'function') {
      try {
        await pyodide.loadPackagesFromImports(cleaned)
      } catch {
        // Laisse Python remonter l'erreur d'import exacte si le paquet n'existe pas dans Pyodide
      }
    }

    pyodide.globals.set('_tafakkur_user_code', cleaned)
    const rawJson = await pyodide.runPythonAsync(PYTHON_RUNNER_WRAPPER)
    pyodide.globals.delete('_tafakkur_user_code')

    const parsed = JSON.parse(String(rawJson)) as {
      ok: boolean
      images?: string[]
      figures?: PythonFigureItem[]
      stdout?: string
      stderr?: string
      htmlOutput?: string | null
      exerciseData?: PythonExerciseData | null
      error?: string | null
    }

    return {
      ok: Boolean(parsed.ok),
      images: Array.isArray(parsed.images) ? parsed.images : [],
      figures: Array.isArray(parsed.figures) ? parsed.figures : undefined,
      stdout: typeof parsed.stdout === 'string' ? parsed.stdout : '',
      stderr: typeof parsed.stderr === 'string' ? parsed.stderr : '',
      htmlOutput: parsed.htmlOutput ?? undefined,
      exerciseData: parsed.exerciseData ?? undefined,
      error: parsed.error ?? undefined,
    }
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Erreur inattendue lors de l’exécution Python.'
    return {
      ok: false,
      images: [],
      stdout: '',
      stderr: '',
      error: msg,
    }
  }
}

const UPDATE_3D_VIEW_SCRIPT = `
import io, base64

_entry = _tafakkur_3d_figs.get(_tafakkur_3d_idx)
_out_url = ""
if _entry is not None:
    _fig = _entry['fig']
    _axes = _entry['axes']
    _orig_lims = _entry['orig_lims']
    _z = max(0.35, min(6.0, float(_tafakkur_3d_zoom)))
    for _ax, (_xl, _yl, _zl) in zip(_axes, _orig_lims):
        _ax.view_init(elev=float(_tafakkur_3d_elev), azim=float(_tafakkur_3d_azim))
        _xc, _hx = (_xl[0] + _xl[1]) / 2.0, (_xl[1] - _xl[0]) / 2.0
        _yc, _hy = (_yl[0] + _yl[1]) / 2.0, (_yl[1] - _yl[0]) / 2.0
        _zc, _hz = (_zl[0] + _zl[1]) / 2.0, (_zl[1] - _zl[0]) / 2.0
        _ax.set_xlim3d(_xc - _hx / _z, _xc + _hx / _z)
        _ax.set_ylim3d(_yc - _hy / _z, _yc + _hy / _z)
        _ax.set_zlim3d(_zc - _hz / _z, _zc + _hz / _z)
    _buf = io.BytesIO()
    _fig.savefig(_buf, format='png', dpi=int(_tafakkur_3d_dpi), bbox_inches='tight', facecolor='white')
    _buf.seek(0)
    _out_url = 'data:image/png;base64,' + base64.b64encode(_buf.read()).decode('ascii')
_out_url
`

/**
 * Fait pivoter et zoomer une figure matplotlib 3D vivante dans Pyodide
 * sans ré-exécuter le script utilisateur.
 */
export async function updatePyodide3dView(
  figIndex: number,
  elev: number,
  azim: number,
  zoom: number,
  highRes = false,
): Promise<string | null> {
  if (!pyodideInstance) return null
  try {
    pyodideInstance.globals.set('_tafakkur_3d_idx', figIndex)
    pyodideInstance.globals.set('_tafakkur_3d_elev', elev)
    pyodideInstance.globals.set('_tafakkur_3d_azim', azim)
    pyodideInstance.globals.set('_tafakkur_3d_zoom', zoom)
    pyodideInstance.globals.set('_tafakkur_3d_dpi', highRes ? 150 : 105)
    const out = await pyodideInstance.runPythonAsync(UPDATE_3D_VIEW_SCRIPT)
    const url = String(out || '')
    return url.startsWith('data:image/png') ? url : null
  } catch {
    return null
  }
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { allCommands, search } from '../lib/commands'

/** Palette de commandes (Ctrl+K, ou Tab quand rien n'a le focus) : tout l'atelier au clavier. */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  // Relu à chaque ouverture : les libellés suivent l'état de l'atelier.
  const cmds = useMemo(() => (open ? allCommands() : []), [open])
  const found = useMemo(() => search(cmds, q), [cmds, q])
  useEffect(() => { if (open) { setQ(''); setAt(0) } }, [open])
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [at, found])
  if (!open) return null

  const run = (i: number) => { const c = found[i]; if (!c) return; onClose(); c.run() }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' || (e.key === 'Tab' && !q)) { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((x) => Math.min(found.length - 1, x + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => Math.max(0, x - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); run(at) }
  }

  return (
    <div className="cmd-veil" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cmd" role="dialog" aria-label="Commandes">
        <div className="cmd-input">
          <Search size={15} />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }} onKeyDown={onKey}
            placeholder="Chercher une commande, une scène, un réglage…" role="combobox" aria-expanded="true" aria-controls="cmd-list" />
          <kbd>Échap</kbd>
        </div>
        <div className="cmd-list" id="cmd-list" role="listbox" ref={listRef}>
          {found.length === 0 && <div className="cmd-empty">Rien ne correspond à « {q} »</div>}
          {found.map((c, i) => (
            <div key={c.id} role="option" aria-selected={i === at} className="cmd-item" onPointerMove={() => setAt(i)} onClick={() => run(i)}>
              <span className="cmd-group">{c.group}</span>
              <span className="cmd-label">{c.label}</span>
              {c.on && <span className="cmd-on">actif</span>}
              {c.keys && <kbd>{c.keys}</kbd>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

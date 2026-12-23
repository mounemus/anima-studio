import { useState } from 'react'
import { Sparkles, X, Loader, Play, ArrowLeft, Wand2, Image as ImageIcon } from 'lucide-react'
import { proposeLocal, sanitizeProposals, buildScenes, previewPrompt, SUGGESTIONS, MECANIQUES, STATE_LABEL, type Proposal } from '../lib/installation'
import { useSceneStore } from '../store/sceneStore'
import { useConduite } from '../lib/conduite'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** D'une phrase à une installation : trois propositions (concept, scénario, script), puis les scènes et la conduite. */
export function InstallationWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [lieu, setLieu] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [props, setProps] = useState<Proposal[] | null>(null)
  const [pick, setPick] = useState(0)
  const [provider, setProvider] = useState('')
  // Aperçus générés, par proposition : adresse de l'image, ou message d'erreur.
  const [shots, setShots] = useState<Record<number, { url?: string; err?: string; busy?: boolean }>>({})
  const add = useSceneStore((s) => s.add)
  if (!open) return null

  const propose = async () => {
    if (!prompt.trim() || busy) return
    setBusy(true); setNote('')
    let found: Proposal[] = []
    let why = ''
    try {
      const res = await fetch('/api/installation', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt, lieu }) })
      // La réponse arrive en flux : des espaces pendant l'écriture, puis le JSON.
      const text = (await res.text()).trim()
      let body: any = null
      try { body = JSON.parse(text) } catch { /* réponse coupée */ }
      if (res.ok && body?.answer) { found = sanitizeProposals(body.answer); setProvider(body.provider ?? '') }
      else why = body?.error ?? (res.status === 401 ? 'session fermée' : res.status === 403 ? 'accès à l\'IA non ouvert à ce compte' : res.ok ? 'réponse coupée' : `erreur ${res.status}`)
      if (res.ok && body?.answer && !found.length) why = 'réponse inutilisable'
    } catch { why = 'modèle injoignable' }
    if (!found.length) {
      found = proposeLocal(prompt)
      setProvider('')
      setNote(`Propositions composées sur place d'après les mots de ta description (${why}). Le modèle, lui, écrit un scénario sur mesure.`)
    }
    setProps(found); setPick(0); setShots({}); setBusy(false)
  }

  // Aperçu réaliste de l'installation en salle, par le générateur d'images du coffre (fal.ai, payant : environ 0,003 $).
  const preview = async () => {
    const p = props?.[pick]
    if (!p || shots[pick]?.busy) return
    const i = pick
    setShots((s) => ({ ...s, [i]: { busy: true } }))
    try {
      const r = await fetch('/api/fal/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ prompt: previewPrompt(p), size: 'landscape' }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.url) throw new Error(d.error || (r.status === 401 ? 'session fermée' : r.status === 403 ? 'accès à l\'IA non ouvert à ce compte' : `erreur ${r.status}`))
      setShots((s) => ({ ...s, [i]: { url: d.url } }))
    } catch (e) { setShots((s) => ({ ...s, [i]: { err: (e as Error).message } })) }
  }

  const create = async () => {
    const p = props?.[pick]
    if (!p) return
    const { scenes, installation } = buildScenes(p)
    // Dans l'ordre inverse : la première scène de l'installation reste la scène ouverte.
    for (const s of [...scenes].reverse()) await add(s)
    const c = useConduite.getState()
    c.save(installation)
    c.play(installation)
    setProps(null); setPrompt(''); onClose()
  }

  const p = props?.[pick]
  return (
    <div className="cmd-veil" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="wiz" role="dialog" aria-label="Créer une installation">
        <div className="wiz-head">
          <Wand2 size={16} /> <strong>Créer une installation</strong>
          <span className="wiz-step">{props ? '2 · choisir une proposition' : '1 · décrire l\'idée'}</span>
          <button className="ghost icon" onClick={onClose} title="Fermer" disabled={busy}><X size={15} /></button>
        </div>

        {!props && (
          <div className="wiz-body">
            <label className="wiz-label" htmlFor="wiz-prompt">Ton idée, en une ou deux phrases</label>
            <textarea id="wiz-prompt" autoFocus rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void propose() }}
              placeholder="Ce que le public voit, ce qu'il fait, ce que le mur lui répond…" />
            <label className="wiz-label" htmlFor="wiz-lieu">Lieu et public <span>(facultatif)</span></label>
            <input id="wiz-lieu" value={lieu} onChange={(e) => setLieu(e.target.value)} placeholder="Hall d'accueil, passants pressés, mur blanc de 4 m…" />
            <div className="wiz-label">Pour partir de quelque chose</div>
            <div className="wiz-chips">
              {SUGGESTIONS.map((s) => <button key={s} onClick={() => setPrompt(s)}>{s}</button>)}
            </div>
            <div className="wiz-foot">
              <span className="wiz-hint">Tu recevras trois propositions : concept, scénario en actes, script, réglages et fiche technique.</span>
              <button className="primary" onClick={propose} disabled={!prompt.trim() || busy}>
                {busy ? <><Loader size={14} className="spin" /> Écriture des scénarios (jusqu'à une minute)…</> : <><Sparkles size={14} /> Proposer <kbd>Ctrl ↵</kbd></>}
              </button>
            </div>
          </div>
        )}

        {props && p && (
          <div className="wiz-body">
            {note && <div className="wiz-note">{note}</div>}
            <div className="wiz-tabs" role="tablist">
              {props.map((x, i) => (
                <button key={i} role="tab" aria-selected={i === pick} className={i === pick ? 'active' : ''} onClick={() => setPick(i)}>
                  <span>{x.title}</span>
                  <small>{MECANIQUES.find((m) => m.id === x.mecanique)?.nom}</small>
                </button>
              ))}
            </div>
            {provider && <div className="wiz-by">Scénarios écrits par {provider}</div>}
            <p className="wiz-concept">{p.concept}</p>
            <div className="wiz-shot">
              {shots[pick]?.url
                ? <img src={shots[pick].url} alt={`Aperçu généré : ${p.title}`} />
                : <button onClick={preview} disabled={shots[pick]?.busy} title="Une image générée par fal.ai d'après le concept : une vue d'artiste, pas une capture de l'atelier. Payant, environ 0,003 $ l'image.">
                    {shots[pick]?.busy ? <><Loader size={14} className="spin" /> Génération de l'aperçu…</> : <><ImageIcon size={14} /> Voir un aperçu en salle (image IA, env. 0,003 $)</>}
                  </button>}
              {shots[pick]?.url && <small>Vue d'artiste générée par IA : elle donne l'ambiance, pas le rendu exact de l'atelier.</small>}
              {shots[pick]?.err && <small className="err">Aperçu impossible : {shots[pick].err}</small>}
            </div>
            <div className="wiz-label">Scénario et script · {clock(p.acts.reduce((n, a) => n + a.duration, 0))} par cycle</div>
            <ol className="wiz-acts">
              {p.acts.map((a, i) => (
                <li key={i}>
                  <span className="wiz-act-dot" style={{ background: a.palette.primary, borderColor: a.palette.glow }} />
                  <div>
                    <strong>{a.title}</strong> <em>{a.title !== STATE_LABEL[a.state] ? `${STATE_LABEL[a.state]} · ` : ''}{clock(a.duration)} · {a.organism.kind}</em>
                    <div><b>Le public</b> {a.public}</div>
                    <div><b>L'image</b> {a.image}</div>
                  </div>
                </li>
              ))}
            </ol>
            <div className="wiz-label">Fiche technique</div>
            <ul className="wiz-fiche">
              {p.fiche.capteurs.length > 0 && <li><b>Capteurs</b> {p.fiche.capteurs.join(' · ')}</li>}
              {p.fiche.surface && <li><b>Surface</b> {p.fiche.surface}</li>}
              {p.fiche.lumiere && <li><b>Lumière</b> {p.fiche.lumiere}</li>}
              {p.fiche.conseils.map((c, i) => <li key={i}>{c}</li>)}
            </ul>
            <div className="wiz-foot">
              <button onClick={() => setProps(null)}><ArrowLeft size={14} /> Revoir l'idée</button>
              <span className="wiz-hint">Crée {p.acts.length} scènes et lance la conduite ; tout reste réglable ensuite.</span>
              <button className="primary" onClick={create}><Play size={14} /> Créer cette installation</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

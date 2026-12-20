import { useEffect, useState } from 'react'
import { Users, UserPlus, Trash2, KeyRound, Ban, CircleCheck, Sparkles, Dices } from 'lucide-react'
import { ATELIERS } from '../ui/ateliers'
import { ATELIER_PATHS } from '../lib/access'

interface User { id: string; email: string; name: string; ateliers: string[]; ai: boolean; disabled: boolean; created_at: string; last_login_at: string | null }

const nameOf = (p: string) => ATELIERS.find((a) => a.path === p)?.name ?? p
const colorOf = (p: string) => ATELIERS.find((a) => a.path === p)?.color ?? '#9aa3b8'
/** Mot de passe lisible à transmettre (sans 0/O, 1/l). */
const newPassword = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('')
const date = (s: string | null) => s ? new Date(s).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' }) : 'jamais'

async function call(method: string, body?: object) {
  const r = await fetch('/api/admin/users', {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || `erreur ${r.status}`)
  return d
}

/** Cases des ateliers, avec « Tous » et « Aucun ». */
function AtelierChecks({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const set = new Set(value)
  const toggle = (p: string) => onChange(ATELIER_PATHS.filter((q) => (q === p ? !set.has(q) : set.has(q))))
  return (
    <div>
      <div className="user-ateliers">
        {ATELIER_PATHS.map((p) => (
          <label key={p} className={`user-atelier ${set.has(p) ? 'on' : ''}`} style={{ '--c': colorOf(p) } as React.CSSProperties}>
            <input type="checkbox" checked={set.has(p)} disabled={disabled} onChange={() => toggle(p)} /> {nameOf(p)}
          </label>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <button type="button" className="ghost small" disabled={disabled} onClick={() => onChange([...ATELIER_PATHS])}>Tous</button>
        <button type="button" className="ghost small" disabled={disabled} onClick={() => onChange([])}>Aucun</button>
      </div>
    </div>
  )
}

/** Section « Comptes utilisateurs » de l'administration : créer un compte, choisir ses ateliers et l'accès à l'IA. */
export function AdminUsers({ toast }: { toast: (msg: string, err?: boolean) => void }) {
  const [users, setUsers] = useState<User[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [form, setForm] = useState({ email: '', name: '', password: newPassword(), ateliers: [] as string[], ai: false })
  const [given, setGiven] = useState<{ email: string; password: string } | null>(null)

  const load = () => call('GET').then((d) => setUsers(d.users)).catch((e) => { setUsers([]); toast(e.message, true) })
  useEffect(() => { load() }, [])

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key)
    try { await fn(); toast(ok); await load() } catch (e: any) { toast(e.message, true) } finally { setBusy(null) }
  }
  const update = (u: User, patch: Partial<User> & { password?: string }, ok: string) => run(u.id, () => call('PUT', { id: u.id, ...patch }), ok)

  const create = (e: React.FormEvent) => {
    e.preventDefault()
    const sent = { ...form }
    run('new', async () => {
      await call('POST', sent)
      setGiven({ email: sent.email.trim().toLowerCase(), password: sent.password })
      setForm({ email: '', name: '', password: newPassword(), ateliers: [], ai: false })
    }, `Compte ${sent.email} créé`)
  }

  const resetPassword = (u: User) => {
    const pw = prompt(`Nouveau mot de passe pour ${u.email} (8 caractères min.)`, newPassword())
    if (!pw) return
    run(u.id, async () => { await call('PUT', { id: u.id, password: pw }); setGiven({ email: u.email, password: pw }) }, 'Mot de passe changé')
  }

  return (
    <div className="admin-card admin-wide">
      <div className="admin-title"><Users size={18} style={{ color: 'var(--accent)' }} /> Comptes utilisateurs</div>
      <p style={{ color: 'var(--text-dim)', marginBottom: 16, fontSize: 13 }}>
        Chaque compte se connecte avec son email et son mot de passe, et ne voit que les ateliers cochés. Les services d'IA (payants, sur tes clés)
        ne lui sont ouverts que si tu le permets. Il ne voit jamais l'administration ni les clés.
      </p>

      <form className="key-card" onSubmit={create} style={{ marginBottom: 16 }}>
        <div className="key-label" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}><UserPlus size={15} /> Nouveau compte</div>
        <div className="user-form-grid">
          <div className="form-row"><label htmlFor="nu-email">Email</label><input id="nu-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" /></div>
          <div className="form-row"><label htmlFor="nu-name">Nom (facultatif)</label><input id="nu-name" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="off" /></div>
          <div className="form-row">
            <label htmlFor="nu-pw">Mot de passe</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input id="nu-pw" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" style={{ fontFamily: 'var(--mono)' }} />
              <button type="button" className="ghost icon" title="Générer un autre mot de passe" onClick={() => setForm({ ...form, password: newPassword() })}><Dices size={14} /></button>
            </div>
          </div>
        </div>
        <label className="form-row" style={{ display: 'block', fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>Ateliers ouverts</label>
        <AtelierChecks value={form.ateliers} onChange={(ateliers) => setForm({ ...form, ateliers })} />
        <label className="user-ai"><input type="checkbox" checked={form.ai} onChange={(e) => setForm({ ...form, ai: e.target.checked })} /> <Sparkles size={13} /> Accès aux services d'IA (assistants, génération : payants à chaque appel)</label>
        <button className="primary" type="submit" disabled={busy === 'new'} style={{ marginTop: 10 }}><UserPlus size={14} /> {busy === 'new' ? 'Création…' : 'Créer le compte'}</button>
      </form>

      {given && (
        <div className="user-given">
          À transmettre : <code>{given.email}</code> · mot de passe <code>{given.password}</code>
          <span style={{ color: 'var(--text-mute)' }}> (il ne sera plus affiché)</span>
          <button className="ghost small" onClick={() => setGiven(null)}>J'ai noté</button>
        </div>
      )}

      {users === null ? <p style={{ color: 'var(--text-dim)' }}>Chargement…</p>
        : users.length === 0 ? <p style={{ color: 'var(--text-dim)', fontSize: 13 }}>Aucun compte pour l'instant.</p>
        : <div className="keys-grid">
          {users.map((u) => (
            <div key={u.id} className="key-card" style={{ opacity: u.disabled ? 0.6 : 1 }}>
              <div className="key-head">
                <div>
                  <div className="key-label">{u.name || u.email}</div>
                  <div className="key-name">{u.name ? `${u.email} · ` : ''}créé le {date(u.created_at)} · dernière connexion : {date(u.last_login_at)}</div>
                </div>
                <div className={`key-status ${u.disabled ? 'ko' : 'ok'}`}>{u.disabled ? <><Ban size={12} /> Suspendu</> : <><CircleCheck size={12} /> Actif</>}</div>
              </div>
              <AtelierChecks value={u.ateliers} disabled={busy === u.id} onChange={(ateliers) => update(u, { ateliers }, 'Ateliers enregistrés')} />
              <label className="user-ai"><input type="checkbox" checked={u.ai} disabled={busy === u.id} onChange={(e) => update(u, { ai: e.target.checked }, e.target.checked ? 'IA ouverte' : 'IA fermée')} /> <Sparkles size={13} /> Accès aux services d'IA</label>
              <div className="key-input-row" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
                <button className="ghost" disabled={busy === u.id} onClick={() => resetPassword(u)}><KeyRound size={14} /> Mot de passe</button>
                <button className="ghost" disabled={busy === u.id} onClick={() => update(u, { disabled: !u.disabled }, u.disabled ? 'Compte réactivé' : 'Compte suspendu (sessions fermées)')}>
                  {u.disabled ? <><CircleCheck size={14} /> Réactiver</> : <><Ban size={14} /> Suspendre</>}
                </button>
                <button className="danger" disabled={busy === u.id} onClick={() => { if (confirm(`Supprimer le compte ${u.email} ? Il ne pourra plus se connecter.`)) run(u.id, () => call('DELETE', { id: u.id }), 'Compte supprimé') }}><Trash2 size={14} /> Supprimer</button>
              </div>
            </div>
          ))}
        </div>}
    </div>
  )
}

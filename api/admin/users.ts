/**
 * Comptes utilisateurs, gérés par l'administrateur seul.
 *   GET                                                     → { users, ateliers }
 *   POST   { email, name?, password, ateliers?, ai? }       → { user }
 *   PUT    { id, name?, password?, ateliers?, ai?, disabled? } → { user }
 *   DELETE { id }                                           → { ok }
 */
import { requireAdmin, hashPassword, jsonResponse } from '../_lib/auth'
import { readJsonCapped } from '../_lib/guard'
import { kv, kvConfigured, K } from '../_lib/kv'
import { listUsers, getUser, userByEmail, saveUser, deleteUser, publicUser, cleanUserFields, type UserRecord } from '../_lib/users'
import { ATELIER_PATHS } from '../../src/lib/access'

export const config = { runtime: 'edge' }

const MIN_PASSWORD = 8

export default async function handler(req: Request): Promise<Response> {
  const admin = await requireAdmin(req)
  if (admin instanceof Response) return admin
  if (!kvConfigured()) return jsonResponse({ error: 'Vercel KV non configurée.' }, { status: 500 })

  if (req.method === 'GET') {
    return jsonResponse({ users: (await listUsers()).map(publicUser), ateliers: ATELIER_PATHS })
  }
  // Corps JSON exigé : une page d'un autre site ne peut pas l'envoyer sans autorisation préalable du navigateur.
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return jsonResponse({ error: 'json attendu' }, { status: 415 })
  const body = await readJsonCapped<Record<string, unknown>>(req, 8_000)
  if (body instanceof Response) return body
  const f = cleanUserFields(body)
  if (f.password !== undefined && f.password.length < MIN_PASSWORD) return jsonResponse({ error: `Mot de passe trop court (${MIN_PASSWORD} caractères min).` }, { status: 400 })

  if (req.method === 'POST') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return jsonResponse({ error: 'Email invalide.' }, { status: 400 })
    if (!f.password) return jsonResponse({ error: 'Mot de passe requis.' }, { status: 400 })
    const adminRec = await kv().get<{ email: string }>(K.admin)
    if (adminRec?.email === email || await userByEmail(email)) return jsonResponse({ error: 'Un compte existe déjà avec cet email.' }, { status: 409 })
    const u: UserRecord = {
      id: crypto.randomUUID(),
      email,
      name: f.name ?? '',
      password_hash: await hashPassword(f.password),
      ateliers: f.ateliers ?? [],
      ai: f.ai ?? false,
      disabled: false,
      created_at: new Date().toISOString(),
      last_login_at: null,
    }
    await saveUser(u)
    return jsonResponse({ user: publicUser(u) }, { status: 201 })
  }

  const id = typeof body.id === 'string' ? body.id : ''
  const u = id ? await getUser(id) : null
  if (!u) return jsonResponse({ error: 'Compte introuvable.' }, { status: 404 })

  if (req.method === 'PUT') {
    if (f.name !== undefined) u.name = f.name
    if (f.ateliers !== undefined) u.ateliers = f.ateliers
    if (f.ai !== undefined) u.ai = f.ai
    if (f.disabled !== undefined) u.disabled = f.disabled
    if (f.password !== undefined) u.password_hash = await hashPassword(f.password)
    await saveUser(u)
    return jsonResponse({ user: publicUser(u) })
  }

  if (req.method === 'DELETE') {
    await deleteUser(u)
    return jsonResponse({ ok: true })
  }

  return jsonResponse({ error: 'method' }, { status: 405 })
}

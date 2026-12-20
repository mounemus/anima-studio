import { kv, kvConfigured, K } from '../_lib/kv'
import { comparePassword, signSession, cookieHeader, jsonResponse } from '../_lib/auth'
import { userByEmail, saveUser } from '../_lib/users'

export const config = { runtime: 'edge' }

interface AdminRecord {
  id: string
  email: string
  password_hash: string
  created_at: string
  last_login_at: string | null
}

const MAX_ATTEMPTS = 5
const LOCKOUT_WINDOW_SEC = 15 * 60   // 15 minutes

function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  )
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse({ error: 'method' }, { status: 405 })
  if (!kvConfigured()) return jsonResponse({ error: 'Vercel KV non configurée.' }, { status: 500 })

  let body: { email?: string; password?: string }
  try { body = await req.json() } catch { return jsonResponse({ error: 'bad json' }, { status: 400 }) }
  const email = body.email?.toString().trim().toLowerCase()
  const password = body.password?.toString() ?? ''
  if (!email || !password) return jsonResponse({ error: 'Champs manquants.' }, { status: 400 })

  // 5 essais ratés par compte et par adresse IP, puis 15 minutes d'attente. Compté par compte : les erreurs faites
  // sur un compte (l'administrateur qui se trompe) ne bloquent pas un autre compte essayé depuis le même poste.
  const failKey = `anima:login:fail:${clientIp(req)}:${email}`
  const fails = Number(await kv().get(failKey) ?? 0)
  if (fails >= MAX_ATTEMPTS) {
    return jsonResponse(
      { error: `Trop de tentatives pour ce compte. Réessaie dans ${LOCKOUT_WINDOW_SEC / 60} minutes.` },
      { status: 429, headers: { 'retry-after': String(LOCKOUT_WINDOW_SEC) } },
    )
  }

  const admin = await kv().get<AdminRecord>(K.admin)
  // Même message pour « compte inconnu », « mauvais mot de passe » et « compte suspendu » : on ne dit pas qui existe.
  const deny = async () => { await registerFail(failKey); return jsonResponse({ error: 'Identifiants incorrects.' }, { status: 401 }) }
  const success = async () => { try { await kv().del(failKey) } catch { /* ignore */ } }

  if (admin && admin.email === email) {
    if (!(await comparePassword(password, admin.password_hash))) return deny()
    await success()
    admin.last_login_at = new Date().toISOString()
    await kv().set(K.admin, admin)
    const tok = await signSession({ sub: admin.id, email: admin.email, role: 'admin' })
    return jsonResponse({ ok: true, email: admin.email, role: 'admin' }, { status: 200, headers: { 'set-cookie': cookieHeader(tok) } })
  }

  const user = await userByEmail(email)
  if (!user || user.disabled || !(await comparePassword(password, user.password_hash))) return deny()
  await success()
  user.last_login_at = new Date().toISOString()
  await saveUser(user)
  const tok = await signSession({ sub: user.id, email: user.email, role: 'user' })
  return jsonResponse({ ok: true, email: user.email, role: 'user' }, { status: 200, headers: { 'set-cookie': cookieHeader(tok) } })
}

async function registerFail(key: string) {
  try {
    const n = await kv().incr(key)
    if (n === 1) await kv().expire(key, LOCKOUT_WINDOW_SEC)
  } catch { /* KV glitch — fail open, don't lock user out */ }
}

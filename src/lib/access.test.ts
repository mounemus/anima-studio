// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ATELIER_PATHS, canOpen, cleanAteliers, ADMIN_ACCESS } from './access'
import { ATELIERS } from '../ui/ateliers'

describe('droits des comptes', () => {
  it('la liste des ateliers à donner suit celle de l’accueil', () => {
    expect([...ATELIER_PATHS].sort()).toEqual(ATELIERS.map((a) => a.path).filter((p) => p !== '/admin').sort())
  })
  it('cleanAteliers garde les chemins connus, sans doublon ni intrus', () => {
    expect(cleanAteliers(['/sculpt', '/admin', '/sculpt', 3, '/mapping', '__proto__'])).toEqual(['/mapping', '/sculpt'])
    expect(cleanAteliers('nimporte')).toEqual([])
  })
  it('canOpen', () => {
    const u = { role: 'user' as const, ateliers: ['/sculpt', '/kinect'], ai: false }
    expect(canOpen('/sculpt', u)).toBe(true)
    expect(canOpen('/mapping', u)).toBe(false)
    expect(canOpen('/admin', u)).toBe(false)
    expect(canOpen('/', u)).toBe(true)
    expect(canOpen('/capture', u)).toBe(true)          // dépend de l'Acquisition 3D
    expect(canOpen('/capture', { ...u, ateliers: [] })).toBe(false)
    expect(canOpen('/admin', ADMIN_ACCESS)).toBe(true)
    expect(canOpen('/mapping', null)).toBe(true)       // pas de serveur d'authentification : tout ouvert
  })
})

// --- Parcours serveur, stockage en mémoire ---
const store = new Map<string, unknown>(), sets = new Map<string, Set<string>>()
vi.mock('../../api/_lib/kv', () => ({
  kvConfigured: () => true,
  K: { admin: 'anima:admin' },
  kv: () => ({
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)) },
    del: async (k: string) => { store.delete(k) },
    exists: async (k: string) => (store.has(k) ? 1 : 0),
    incr: async (k: string) => { const n = Number(store.get(k) ?? 0) + 1; store.set(k, n); return n },
    expire: async () => 1,
    sadd: async (k: string, v: string) => { (sets.get(k) ?? sets.set(k, new Set()).get(k)!).add(v) },
    srem: async (k: string, v: string) => { sets.get(k)?.delete(v) },
    smembers: async (k: string) => [...(sets.get(k) ?? [])],
  }),
}))

const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0]
const req = (url: string, method = 'GET', body?: object, cookie = '') => new Request(`https://x.test${url}`, {
  method,
  headers: { 'content-type': 'application/json', origin: 'https://x.test', host: 'x.test', ...(cookie ? { cookie } : {}) },
  body: body ? JSON.stringify(body) : undefined,
})

describe('comptes utilisateurs (serveur)', () => {
  beforeEach(() => { store.clear(); sets.clear(); (globalThis as any).process.env.JWT_SECRET = 'x'.repeat(40) })

  it('création, connexion, droits relus, IA, suspension, suppression', { timeout: 30_000 }, async () => {
    const setup = (await import('../../api/admin/setup')).default
    const login = (await import('../../api/admin/login')).default
    const me = (await import('../../api/admin/me')).default
    const users = (await import('../../api/admin/users')).default
    const settings = (await import('../../api/admin/settings')).default
    const { guard } = await import('../../api/_lib/guard')

    const admin = cookieOf(await setup(req('/api/admin/setup', 'POST', { email: 'admin@x.test', password: 'motdepasse-admin' })))
    expect((await (await me(req('/api/admin/me', 'GET', undefined, admin))).json()).role).toBe('admin')

    // Création : mauvais email, mot de passe court, doublon de l'administrateur
    expect((await users(req('/api/admin/users', 'POST', { email: 'pas-un-email', password: '12345678' }, admin))).status).toBe(400)
    expect((await users(req('/api/admin/users', 'POST', { email: 'e@x.test', password: 'court' }, admin))).status).toBe(400)
    expect((await users(req('/api/admin/users', 'POST', { email: 'ADMIN@x.test', password: '12345678' }, admin))).status).toBe(409)
    const made = await users(req('/api/admin/users', 'POST', { email: 'Eleve@X.test', name: 'Élève', password: 'eleve-1234', ateliers: ['/sculpt', '/admin'], ai: false }, admin))
    expect(made.status).toBe(201)
    const { user } = await made.json()
    expect(user).toMatchObject({ email: 'eleve@x.test', ateliers: ['/sculpt'], ai: false, disabled: false })
    expect(user.password_hash).toBeUndefined()

    // Cinq erreurs sur le compte administrateur ne bloquent pas un autre compte depuis le même poste
    for (let i = 0; i < 5; i++) await login(req('/api/admin/login', 'POST', { email: 'admin@x.test', password: 'erreur-' + i }))
    expect((await login(req('/api/admin/login', 'POST', { email: 'admin@x.test', password: 'motdepasse-admin' }))).status).toBe(429)

    // Connexion de l'utilisateur
    expect((await login(req('/api/admin/login', 'POST', { email: 'eleve@x.test', password: 'faux-faux' }))).status).toBe(401)
    const u = cookieOf(await login(req('/api/admin/login', 'POST', { email: 'eleve@x.test', password: 'eleve-1234' })))
    expect(await (await me(req('/api/admin/me', 'GET', undefined, u))).json()).toMatchObject({ role: 'user', ateliers: ['/sculpt'], ai: false })

    // Ni les clés ni les comptes
    expect((await settings(req('/api/admin/settings', 'GET', undefined, u))).status).toBe(403)
    expect((await users(req('/api/admin/users', 'GET', undefined, u))).status).toBe(403)

    // IA fermée, appairage ouvert ; puis l'administrateur ouvre l'IA : effet immédiat, sans reconnexion
    await expect(guard(req('/api/claude', 'POST', {}, u), { bucket: 't', perMin: 99 }).then((r) => r instanceof Response && r.status)).resolves.toBe(403)
    expect(await guard(req('/api/pair', 'POST', {}, u), { bucket: 'p', perMin: 99, paid: false })).not.toBeInstanceOf(Response)
    await users(req('/api/admin/users', 'PUT', { id: user.id, ai: true, ateliers: ['/mapping', '/sculpt'] }, admin))
    expect(await guard(req('/api/claude', 'POST', {}, u), { bucket: 't2', perMin: 99 })).not.toBeInstanceOf(Response)
    expect((await (await me(req('/api/admin/me', 'GET', undefined, u))).json()).ateliers).toEqual(['/mapping', '/sculpt'])

    // Suspension : la session tombe et la connexion est refusée
    await users(req('/api/admin/users', 'PUT', { id: user.id, disabled: true }, admin))
    expect((await (await me(req('/api/admin/me', 'GET', undefined, u))).json()).authenticated).toBe(false)
    expect((await login(req('/api/admin/login', 'POST', { email: 'eleve@x.test', password: 'eleve-1234' }))).status).toBe(401)

    // Nouveau mot de passe, réactivation, suppression
    await users(req('/api/admin/users', 'PUT', { id: user.id, disabled: false, password: 'nouveau-5678' }, admin))
    expect((await login(req('/api/admin/login', 'POST', { email: 'eleve@x.test', password: 'nouveau-5678' }))).status).toBe(200)
    expect((await users(req('/api/admin/users', 'DELETE', { id: user.id }, admin))).status).toBe(200)
    expect((await (await me(req('/api/admin/me', 'GET', undefined, u))).json()).authenticated).toBe(false)
    expect((await (await users(req('/api/admin/users', 'GET', undefined, admin))).json()).users).toEqual([])
  })
})

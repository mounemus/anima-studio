/**
 * Comptes utilisateurs créés par l'administrateur, dans le stockage KV.
 *   anima:user:<id>            → UserRecord
 *   anima:user:email:<email>   → id
 *   anima:users                → ensemble des id
 * L'administrateur reste à part (`anima:admin`) : un utilisateur ne voit jamais les clés ni les comptes.
 */
import { kv } from './kv'
import { cleanAteliers } from '../../src/lib/access'

export interface UserRecord {
  id: string
  email: string
  name: string
  password_hash: string
  ateliers: string[]
  ai: boolean
  disabled: boolean
  created_at: string
  last_login_at: string | null
}

/** Ce qui part vers la page d'administration : tout sauf le mot de passe. */
export type PublicUser = Omit<UserRecord, 'password_hash'>

const KEY = (id: string) => `anima:user:${id}`
const EMAIL = (email: string) => `anima:user:email:${email}`
const INDEX = 'anima:users'

export const publicUser = ({ password_hash: _, ...u }: UserRecord): PublicUser => u

export async function getUser(id: string): Promise<UserRecord | null> {
  return (await kv().get<UserRecord>(KEY(id))) ?? null
}

export async function userByEmail(email: string): Promise<UserRecord | null> {
  const id = await kv().get<string>(EMAIL(email))
  return id ? getUser(id) : null
}

export async function listUsers(): Promise<UserRecord[]> {
  const ids = await kv().smembers(INDEX)
  const all = await Promise.all(ids.map((id) => getUser(String(id))))
  return all.filter((u): u is UserRecord => !!u).sort((a, b) => a.email.localeCompare(b.email))
}

export async function saveUser(u: UserRecord): Promise<void> {
  await kv().set(KEY(u.id), u)
  await kv().set(EMAIL(u.email), u.id)
  await kv().sadd(INDEX, u.id)
}

export async function deleteUser(u: UserRecord): Promise<void> {
  await kv().del(KEY(u.id))
  await kv().del(EMAIL(u.email))
  await kv().srem(INDEX, u.id)
}

/** Champs modifiables, bornés. `undefined` = non fourni. */
export function cleanUserFields(b: Record<string, unknown>) {
  return {
    name: typeof b.name === 'string' ? b.name.trim().slice(0, 80) : undefined,
    ateliers: b.ateliers === undefined ? undefined : cleanAteliers(b.ateliers),
    ai: typeof b.ai === 'boolean' ? b.ai : undefined,
    disabled: typeof b.disabled === 'boolean' ? b.disabled : undefined,
    password: typeof b.password === 'string' && b.password !== '' ? b.password : undefined,
  }
}

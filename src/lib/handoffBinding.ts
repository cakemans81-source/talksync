const MAX_AGE_MS = 90_000;
const STORAGE_KEY = 'talksync.desktop-launch.v2';

export const validProof = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function randomProof(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function challengeFor(verifier: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

// Browser intent is shared only with another tab of the same origin and profile.
export function rememberBrowserLaunch(storage: Storage, owner: string): string {
  const id = randomProof();
  storage.setItem(STORAGE_KEY, JSON.stringify({ id, owner, expires: Date.now() + MAX_AGE_MS }));
  return id;
}

export function takeBrowserLaunch(storage: Storage, id: string, owner: string): boolean {
  if (!validProof(id)) return false;
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return false;
  const launch = JSON.parse(raw);
  if (launch.id !== id || launch.owner !== owner || !(launch.expires > Date.now())) return false;
  storage.removeItem(STORAGE_KEY);
  return true;
}

let pending: { id: string; verifier: string; expires: number } | null = null;

export async function beginDeviceLaunch(id: string): Promise<string | null> {
  if (!validProof(id)) return null;
  if (pending?.id === id && pending.expires > Date.now()) return null;
  const verifier = randomProof();
  pending = { id, verifier, expires: Date.now() + MAX_AGE_MS };
  return challengeFor(verifier);
}

export function takeDeviceVerifier(id: string): string | null {
  if (!pending || pending.id !== id || pending.expires <= Date.now()) return null;
  const verifier = pending.verifier;
  pending = null;
  return verifier;
}

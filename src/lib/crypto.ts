'use client';

type StoredKey = { owner: string; wrappingKey: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
type SessionKey = { owner: string; value: string };
let sessionKey: SessionKey | null = null;

export function discardLegacyKeyCopies(): void {
  try {
    localStorage.removeItem('ts_gemini_enc');
    localStorage.removeItem('ts_gemini_uid');
  } catch { /* Persistent storage may be disabled. */ }
  try {
    sessionStorage.removeItem('ts_gemini_key');
  } catch { /* Session storage may be disabled independently. */ }
}

export function cacheApiKeyInSession(owner: string, value: string): void {
  sessionKey = { owner, value };
}

export function getCachedApiKey(owner: string): string | null {
  return sessionKey && sessionKey.owner === owner ? sessionKey.value : null;
}

export function clearCachedApiKey(): void {
  sessionKey = null;
}

async function deviceKeyStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('talksync-device-keys', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('accounts', { keyPath: 'owner' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function sealDeviceKey(owner: string, value: string): Promise<StoredKey> {
  const wrappingKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner) }, wrappingKey, new TextEncoder().encode(value)
  );
  return { owner, wrappingKey, iv, ciphertext };
}

export async function openDeviceKey(owner: string, record: StoredKey): Promise<string | null> {
  if (record.owner !== owner || record.wrappingKey.extractable) return null;
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: record.iv, additionalData: new TextEncoder().encode(owner) }, record.wrappingKey, record.ciphertext
  );
  return new TextDecoder().decode(bytes);
}

export async function saveDeviceKey(owner: string, value: string): Promise<void> {
  const record = await sealDeviceKey(owner, value);
  const db = await deviceKeyStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('accounts', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('accounts').put(record);
    });
  } finally {
    db.close();
  }
}

export async function loadDeviceKey(owner: string): Promise<string | null> {
  const db = await deviceKeyStore();
  try {
    const record = await new Promise<StoredKey | undefined>((resolve, reject) => {
      const request = db.transaction('accounts').objectStore('accounts').get(owner);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return record ? await openDeviceKey(owner, record) : null;
  } finally {
    db.close();
  }
}

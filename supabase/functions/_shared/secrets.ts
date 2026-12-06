import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export type ServerSecretKeyName = 'GEMINI_API_KEY' | 'TOSS_SECRET_KEY';

export type SecretStatusInfo = {
  configured: boolean;
  source: 'vault' | 'env' | 'none';
  maskedHint: string;
  updatedAt: string | null;
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function maskSecretValue(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 2)}••••`;
  if (s.length <= 14) return `${s.slice(0, 4)}••••${s.slice(-2)}`;
  return `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

async function deriveVaultAesKey(
  serviceRoleKey: string,
  keyName: ServerSecretKeyName
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(serviceRoleKey),
    'HKDF',
    false,
    ['deriveKey']
  );

  return await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode('talksync-admin-vault-v1'),
      info: enc.encode(keyName),
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecret(
  serviceRoleKey: string,
  keyName: ServerSecretKeyName,
  plainText: string
): Promise<{ ciphertextB64: string; ivB64: string; maskedHint: string }> {
  const aesKey = await deriveVaultAesKey(serviceRoleKey, keyName);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainText.trim());
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    encoded
  );

  return {
    ciphertextB64: bytesToBase64(new Uint8Array(encrypted)),
    ivB64: bytesToBase64(iv),
    maskedHint: maskSecretValue(plainText),
  };
}

export async function decryptSecret(
  serviceRoleKey: string,
  keyName: ServerSecretKeyName,
  ciphertextB64: string,
  ivB64: string
): Promise<string> {
  const aesKey = await deriveVaultAesKey(serviceRoleKey, keyName);
  const iv = base64ToBytes(ivB64);
  const ciphertext = base64ToBytes(ciphertextB64);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    aesKey,
    ciphertext as BufferSource
  );
  return new TextDecoder().decode(decrypted).trim();
}

export async function resolveServerSecret(
  supabaseAdmin: SupabaseClient,
  serviceRoleKey: string,
  keyName: ServerSecretKeyName
): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from('admin_secrets')
      .select('ciphertext_b64, iv_b64')
      .eq('key_name', keyName)
      .maybeSingle();

    if (!error && data?.ciphertext_b64 && data?.iv_b64) {
      const decrypted = await decryptSecret(
        serviceRoleKey,
        keyName,
        String(data.ciphertext_b64),
        String(data.iv_b64)
      );
      if (decrypted) return decrypted;
    }
  } catch (err) {
    console.warn(`[secrets] vault read fallback for ${keyName}:`, err);
  }

  const envVal = Deno.env.get(keyName)?.trim();
  return envVal || null;
}

export async function getSecretStatus(
  supabaseAdmin: SupabaseClient,
  keyName: ServerSecretKeyName
): Promise<SecretStatusInfo> {
  try {
    const { data, error } = await supabaseAdmin
      .from('admin_secrets')
      .select('masked_hint, updated_at')
      .eq('key_name', keyName)
      .maybeSingle();

    if (!error && data?.masked_hint) {
      return {
        configured: true,
        source: 'vault',
        maskedHint: String(data.masked_hint),
        updatedAt: data.updated_at ? String(data.updated_at) : null,
      };
    }
  } catch {
    // fallback to env check
  }

  const envVal = Deno.env.get(keyName)?.trim();
  if (envVal) {
    return {
      configured: true,
      source: 'env',
      maskedHint: maskSecretValue(envVal),
      updatedAt: null,
    };
  }

  return {
    configured: false,
    source: 'none',
    maskedHint: '',
    updatedAt: null,
  };
}

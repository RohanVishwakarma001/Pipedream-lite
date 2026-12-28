import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface KeyRing {
  /** ID of the key used for new ciphertexts. Older keys stay only to decrypt. */
  current: string;
  keys: ReadonlyMap<string, Buffer>;
}

/** Parses "k1:<base64>,k2:<base64>". Throws on anything malformed so the app refuses to start. */
export function parseKeyRing(keysSpec: string, current: string): KeyRing {
  const keys = new Map<string, Buffer>();
  for (const entry of keysSpec.split(',')) {
    const [, id, encoded] = /^\s*([A-Za-z0-9_-]+):([A-Za-z0-9+/]+={0,2})\s*$/.exec(entry) ?? [];
    if (!id || !encoded) throw new Error('Malformed encryption key entry');
    if (keys.has(id)) throw new Error(`Duplicate encryption key id "${id}"`);
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== KEY_BYTES) throw new Error(`Encryption key "${id}" must be ${KEY_BYTES} bytes`);
    keys.set(id, key);
  }
  if (!keys.has(current)) throw new Error(`Current encryption key "${current}" is not in the key ring`);
  return { current, keys };
}

export interface SecretBox {
  /** `aad` ties the ciphertext to its row; the same value is required to decrypt. */
  encrypt(plaintext: string, aad: string): string;
  decrypt(token: string, aad: string): string;
  /** True when a token was written with an older key and should be re-encrypted. */
  needsRotation(token: string): boolean;
}

/** Token format: "<keyId>.<iv>.<tag>.<ciphertext>", with binary parts in base64url. */
export function createSecretBox(ring: KeyRing): SecretBox {
  const keyFor = (id: string): Buffer => {
    const key = ring.keys.get(id);
    if (!key) throw new Error('Unknown encryption key');
    return key;
  };

  return {
    encrypt(plaintext, aad) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, keyFor(ring.current), iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(aad, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return [ring.current, ...[iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString('base64url'))].join('.');
    },

    decrypt(token, aad) {
      const parts = token.split('.');
      if (parts.length !== 4) throw new Error('Malformed ciphertext');
      const [keyId, iv, tag, ciphertext] = parts as [string, string, string, string];
      const decipher = createDecipheriv(ALGORITHM, keyFor(keyId), Buffer.from(iv, 'base64url'), {
        authTagLength: TAG_BYTES, // rejects truncated tags
      });
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
    },

    needsRotation: (token) => token.split('.', 1)[0] !== ring.current,
  };
}

/** The row a credential belongs to. Copying it to another tenant's row makes it undecryptable. */
export const connectionAad = (workspaceId: string, connectionId: string) => `${workspaceId}:${connectionId}`;
export const endpointAad = (endpointId: string) => `endpoint:${endpointId}`;

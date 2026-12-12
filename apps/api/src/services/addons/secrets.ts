/**
 * Encryption for add-on credentials at rest (AES-256-GCM).
 *
 * Key: PROVIDER_SECRET_KEY (any string; stretched with scrypt). When it is unset, a key is derived
 * from JWT_ACCESS_SECRET so development works out of the box — production deployments should set a
 * dedicated key (rotating JWT secrets would otherwise make stored credentials unreadable).
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { config } from '../../lib/config.js';

const VERSION = 'v1';
let key: Buffer | null = null;

function getKey(): Buffer {
  if (!key) {
    const material = config.PROVIDER_SECRET_KEY ?? `jsw-provider-credentials:${config.JWT_ACCESS_SECRET}`;
    key = scryptSync(material, 'just-side-watching/addon-credentials', 32);
  }
  return key;
}

export interface AddonCredentials {
  pathConfig?: string;
  headers?: Record<string, string>;
}

export function encryptCredentials(value: AddonCredentials): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getKey(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

export function decryptCredentials(blob: string | null | undefined): AddonCredentials | null {
  if (!blob) return null;
  const [version, iv, tag, body] = blob.split('.');
  if (version !== VERSION || !iv || !tag || !body) throw new Error('Unrecognized credential format');
  const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const text = Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  return JSON.parse(text) as AddonCredentials;
}

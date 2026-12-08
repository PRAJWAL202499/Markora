import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const format = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/;
const dummyHash = `scrypt-v1:${'0'.repeat(32)}:${'0'.repeat(64)}`;

export const validPasswordInput = (password) => typeof password === 'string'
  && password.length > 0 && password.length <= 256 && [...password].length <= 128;

export const validNewPassword = (password, minimum = 15) =>
  validPasswordInput(password) && [...password].length >= minimum;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, params);
  return `scrypt-v1:${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function generateTemporaryPassword() {
  const temporaryPassword = randomBytes(18).toString('base64url');
  return { temporaryPassword, passwordHash: await hashPassword(temporaryPassword) };
}

export async function matchesPassword(password, storedHash) {
  const match = format.exec(storedHash ?? '');
  const [, saltHex, digestHex] = match ?? format.exec(dummyHash);
  const key = await derive(password, Buffer.from(saltHex, 'hex'), 32, params);
  return timingSafeEqual(key, Buffer.from(digestHex, 'hex')) && Boolean(match);
}

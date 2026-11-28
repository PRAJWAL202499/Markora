import 'express-serve-static-core';
import type { Principal } from '../modules/auth/identity.js';

declare module 'express-serve-static-core' {
  interface Request { rawBody?: Buffer; principal?: Principal; }
}

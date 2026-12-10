import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { AppError } from '../lib/errors.js';

export interface GoogleIdentity {
  sub: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
}

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** Verifies Google ID tokens (from Google Sign-In on Android/iOS) against Google's public keys. */
export class GoogleVerifier {
  private readonly clientIds: string[];
  private readonly keys: JWTVerifyGetKey;

  constructor(clientIds: string[], keys?: JWTVerifyGetKey) {
    this.clientIds = clientIds;
    this.keys = keys ?? createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  }

  get enabled(): boolean {
    return this.clientIds.length > 0;
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    if (!this.enabled) throw new AppError(400, 'google_auth_disabled', 'Google sign-in is not configured on this server');
    try {
      const { payload } = await jwtVerify(idToken, this.keys, {
        issuer: GOOGLE_ISSUERS,
        audience: this.clientIds,
        algorithms: ['RS256'],
        clockTolerance: 30,
      });
      if (typeof payload.sub !== 'string' || payload.sub === '') throw new Error('missing sub');
      return {
        sub: payload.sub,
        email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : undefined,
        emailVerified: payload.email_verified === true || payload.email_verified === 'true',
        name: typeof payload.name === 'string' ? payload.name.slice(0, 50) : undefined,
      };
    } catch {
      throw new AppError(401, 'invalid_google_token', 'Google sign-in failed. Please try again.');
    }
  }
}

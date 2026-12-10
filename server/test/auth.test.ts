import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, createTestApp, createVerifiedUser, PASSWORD, uniqueEmail, type TestApp } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});

afterAll(async () => {
  await t?.close();
});

describe('email + password', () => {
  it('requires email verification before groups can be used', async () => {
    const email = uniqueEmail();
    const signUp = await t
      .api()
      .post('/v1/auth/email/sign-up')
      .send({ email: `  ${email.toUpperCase()} `, password: PASSWORD, displayName: 'Asha' })
      .expect(201);
    expect(signUp.body.user).toMatchObject({ email, emailVerified: false, verified: false, hasPassword: true });
    const auth = bearer(signUp.body.tokens.accessToken);

    const blocked = await t.api().get('/v1/groups').set(auth).expect(403);
    expect(blocked.body.error.code).toBe('verification_required');

    const wrong = await t.api().post('/v1/auth/email/verify').set(auth).send({ code: '000000' }).expect(400);
    expect(wrong.body.error).toMatchObject({ code: 'invalid_code', details: { remainingAttempts: 4 } });

    const code = t.ctx.outbox.lastCodeFor(email);
    const verified = await t.api().post('/v1/auth/email/verify').set(auth).send({ code }).expect(200);
    expect(verified.body.user).toMatchObject({ emailVerified: true, verified: true });
    await t.api().get('/v1/groups').set(auth).expect(200);
  });

  it('rejects duplicate emails, weak passwords and invalid input', async () => {
    const user = await createVerifiedUser(t);
    const dup = await t
      .api()
      .post('/v1/auth/email/sign-up')
      .send({ email: user.email.toUpperCase(), password: PASSWORD, displayName: 'Dup' })
      .expect(409);
    expect(dup.body.error.code).toBe('email_taken');

    const short = await t.api().post('/v1/auth/email/sign-up').send({ email: uniqueEmail(), password: 'short', displayName: 'X' }).expect(400);
    expect(short.body.error.code).toBe('validation_error');
    const common = await t.api().post('/v1/auth/email/sign-up').send({ email: uniqueEmail(), password: 'Password123', displayName: 'X' }).expect(400);
    expect(common.body.error.message).toMatch(/too common/);
    await t.api().post('/v1/auth/email/sign-up').send({ email: 'not-an-email', password: PASSWORD, displayName: 'X' }).expect(400);
    await t.api().post('/v1/auth/email/sign-up').set('Content-Type', 'application/json').send('{bad json').expect(400);
  });

  it('signs in with the same error for unknown emails and wrong passwords', async () => {
    const user = await createVerifiedUser(t);
    const wrong = await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: 'wrong password' }).expect(401);
    const unknown = await t.api().post('/v1/auth/email/sign-in').send({ email: uniqueEmail(), password: PASSWORD }).expect(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');
    expect(unknown.body.error).toEqual(wrong.body.error);

    const ok = await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: PASSWORD }).expect(200);
    expect(ok.body.user.id).toBe(user.id);
  });

  it('resets the password with an emailed code and signs out every other session', async () => {
    const user = await createVerifiedUser(t);
    const before = t.ctx.outbox.messages.length;
    await t.api().post('/v1/auth/password/forgot').send({ email: uniqueEmail() }).expect(202);
    expect(t.ctx.outbox.messages.length).toBe(before); // nothing sent, but same response

    await t.api().post('/v1/auth/password/forgot').send({ email: user.email }).expect(202);
    const code = t.ctx.outbox.lastCodeFor(user.email);
    const reset = await t
      .api()
      .post('/v1/auth/password/reset')
      .send({ email: user.email, code, newPassword: 'a brand new passphrase' })
      .expect(200);

    const old = await t.api().get('/v1/me').set(user.auth).expect(401);
    expect(old.body.error.code).toBe('session_revoked');
    await t.api().post('/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(401);
    await t.api().get('/v1/me').set(bearer(reset.body.tokens.accessToken)).expect(200);
    await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: PASSWORD }).expect(401);
    await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: 'a brand new passphrase' }).expect(200);

    // Codes are single-use.
    await t.api().post('/v1/auth/password/reset').send({ email: user.email, code, newPassword: 'another passphrase' }).expect(400);
  });
});

describe('sessions and refresh tokens', () => {
  it('rotates refresh tokens and answers a quick replay of the previous one idempotently', async () => {
    const user = await createVerifiedUser(t);
    const first = await t.api().post('/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(200);
    expect(first.body.tokens.refreshToken).not.toBe(user.refreshToken);

    // Lost response / second app process: replaying the previous token returns the SAME replacement,
    // so whichever copy gets stored last keeps working.
    const retry = await t.api().post('/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(200);
    expect(retry.body.tokens.refreshToken).toBe(first.body.tokens.refreshToken);
    await t.api().get('/v1/me').set(bearer(retry.body.tokens.accessToken)).expect(200);
    await t.api().post('/v1/auth/refresh').send({ refreshToken: first.body.tokens.refreshToken }).expect(200);
  });

  it('revokes the whole session when an old refresh token is replayed later', async () => {
    const user = await createVerifiedUser(t);
    const rotated = await t.api().post('/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(200);
    const sessionId = user.refreshToken.split('.')[0];
    await t.ctx.db.query(`UPDATE sessions SET rotated_at = now() - interval '5 minutes' WHERE id = $1`, [sessionId]);

    const replay = await t.api().post('/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(401);
    expect(replay.body.error.code).toBe('invalid_refresh_token');
    // The legitimate (newer) token is now dead too, as is the access token.
    await t.api().post('/v1/auth/refresh').send({ refreshToken: rotated.body.tokens.refreshToken }).expect(401);
    await t.api().get('/v1/me').set(bearer(rotated.body.tokens.accessToken)).expect(401);
  });

  it('rejects malformed, tampered and expired tokens', async () => {
    const user = await createVerifiedUser(t);
    await t.api().get('/v1/me').expect(401);
    const tampered = await t.api().get('/v1/me').set(bearer(`${user.accessToken}x`)).expect(401);
    expect(tampered.body.error.code).toBe('invalid_token');
    await t.api().post('/v1/auth/refresh').send({ refreshToken: 'not-a-real-token-at-all' }).expect(401);

    const now = Math.floor(Date.now() / 1000);
    const expired = await new SignJWT({ sid: user.refreshToken.split('.')[0] })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer(t.ctx.config.JWT_ISSUER)
      .setAudience('weroute-api')
      .setIssuedAt(now - 1000)
      .setExpirationTime(now - 100)
      .sign(new TextEncoder().encode(t.ctx.config.JWT_SECRET));
    const res = await t.api().get('/v1/me').set(bearer(expired)).expect(401);
    expect(res.body.error.code).toBe('token_expired');
  });

  it('signs out one device with its refresh token, or every device at once', async () => {
    const user = await createVerifiedUser(t);
    const second = await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: PASSWORD, device: { name: 'Pixel', platform: 'android' } }).expect(200);

    const sessions = await t.api().get('/v1/me/sessions').set(user.auth).expect(200);
    expect(sessions.body.sessions).toHaveLength(2);
    expect(sessions.body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    await t.api().post('/v1/auth/sign-out').send({ refreshToken: second.body.tokens.refreshToken }).expect(204);
    await t.api().get('/v1/me').set(bearer(second.body.tokens.accessToken)).expect(401);
    await t.api().get('/v1/me').set(user.auth).expect(200);

    await t.api().post('/v1/auth/sign-out-all').set(user.auth).expect(204);
    await t.api().get('/v1/me').set(user.auth).expect(401);
  });
});

describe('phone OTP', () => {
  it('creates an account on first sign-in and reuses it afterwards', async () => {
    const start = await t.api().post('/v1/auth/phone/start').send({ phone: '(415) 555-2671', country: 'US' }).expect(202);
    expect(start.body.phone).toBe('+14155552671');
    const code = t.ctx.outbox.lastCodeFor('+14155552671');
    const first = await t.api().post('/v1/auth/phone/verify').send({ phone: '+1 415 555 2671', code }).expect(200);
    expect(first.body.isNewUser).toBe(true);
    expect(first.body.user).toMatchObject({ phone: '+14155552671', phoneVerified: true, verified: true, displayName: null });

    await t.ctx.db.query(`UPDATE verification_codes SET created_at = now() - interval '2 minutes'`);
    await t.api().post('/v1/auth/phone/start').send({ phone: '+14155552671' }).expect(202);
    const again = await t
      .api()
      .post('/v1/auth/phone/verify')
      .send({ phone: '+14155552671', code: t.ctx.outbox.lastCodeFor('+14155552671') })
      .expect(200);
    expect(again.body).toMatchObject({ isNewUser: false, user: { id: first.body.user.id } });
  });

  it('enforces resend cooldown, attempt limits and number validation', async () => {
    const phone = '+442071838750';
    await t.api().post('/v1/auth/phone/start').send({ phone }).expect(202);
    const cooldown = await t.api().post('/v1/auth/phone/start').send({ phone }).expect(429);
    expect(cooldown.body.error.code).toBe('code_cooldown');

    for (let i = 0; i < 4; i++) await t.api().post('/v1/auth/phone/verify').send({ phone, code: '999999' }).expect(400);
    const locked = await t.api().post('/v1/auth/phone/verify').send({ phone, code: '999999' }).expect(429);
    expect(locked.body.error.code).toBe('too_many_attempts');
    // Even the right code no longer works once the attempts are used up.
    await t.api().post('/v1/auth/phone/verify').send({ phone, code: t.ctx.outbox.lastCodeFor(phone) }).expect(429);

    const invalid = await t.api().post('/v1/auth/phone/start').send({ phone: '12345' }).expect(400);
    expect(invalid.body.error.code).toBe('invalid_phone');
  });
});

describe('Google sign-in', () => {
  it('creates a user, then links by verified email on later sign-ins', async () => {
    const email = uniqueEmail('g');
    const token = await t.signGoogleToken({ sub: 'google-1', email, name: 'Gita' });
    const first = await t.api().post('/v1/auth/google').send({ idToken: token }).expect(200);
    expect(first.body).toMatchObject({ isNewUser: true, user: { email, emailVerified: true, googleLinked: true, displayName: 'Gita' } });

    const again = await t.api().post('/v1/auth/google').send({ idToken: await t.signGoogleToken({ sub: 'google-1', email }) }).expect(200);
    expect(again.body.user.id).toBe(first.body.user.id);

    const existing = await createVerifiedUser(t, 'Existing');
    const linked = await t
      .api()
      .post('/v1/auth/google')
      .send({ idToken: await t.signGoogleToken({ sub: 'google-2', email: existing.email }) })
      .expect(200);
    expect(linked.body).toMatchObject({ isNewUser: false, user: { id: existing.id, hasPassword: true, googleLinked: true } });
  });

  it('protects against account pre-hijacking via an unverified email registration', async () => {
    const victimEmail = uniqueEmail('victim');
    const attacker = await t
      .api()
      .post('/v1/auth/email/sign-up')
      .send({ email: victimEmail, password: 'attacker password!', displayName: 'Attacker' })
      .expect(201);

    const victim = await t
      .api()
      .post('/v1/auth/google')
      .send({ idToken: await t.signGoogleToken({ sub: 'google-victim', email: victimEmail }) })
      .expect(200);
    expect(victim.body.user).toMatchObject({ id: attacker.body.user.id, hasPassword: false, emailVerified: true });

    await t.api().get('/v1/me').set(bearer(attacker.body.tokens.accessToken)).expect(401);
    await t.api().post('/v1/auth/email/sign-in').send({ email: victimEmail, password: 'attacker password!' }).expect(401);
  });

  it('rejects tokens for another app', async () => {
    const res = await t
      .api()
      .post('/v1/auth/google')
      .send({ idToken: await t.signGoogleToken({ sub: 'x', email: uniqueEmail() }, { audience: 'someone-else' }) })
      .expect(401);
    expect(res.body.error.code).toBe('invalid_google_token');
  });

  it('reports enabled providers in the public config', async () => {
    const res = await t.api().get('/v1/config').expect(200);
    expect(res.body.auth).toEqual({ email: true, phone: true, google: true });
  });
});

describe('account', () => {
  it('updates the profile and changes the password (signing out other devices)', async () => {
    const user = await createVerifiedUser(t);
    const other = await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: PASSWORD }).expect(200);

    const renamed = await t.api().patch('/v1/me').set(user.auth).send({ displayName: '  Ravi  ' }).expect(200);
    expect(renamed.body.user.displayName).toBe('Ravi');

    const wrong = await t.api().post('/v1/me/password').set(user.auth).send({ currentPassword: 'nope', newPassword: 'new secret phrase' }).expect(400);
    expect(wrong.body.error.code).toBe('invalid_password');
    await t.api().post('/v1/me/password').set(user.auth).send({ currentPassword: PASSWORD, newPassword: 'new secret phrase' }).expect(204);
    await t.api().get('/v1/me').set(user.auth).expect(200);
    await t.api().get('/v1/me').set(bearer(other.body.tokens.accessToken)).expect(401);
  });

  it('requires explicit confirmation to delete the account', async () => {
    const user = await createVerifiedUser(t);
    await t.api().delete('/v1/me').set(user.auth).send({}).expect(400);
    await t.api().delete('/v1/me').set(user.auth).send({ confirm: 'DELETE' }).expect(204);
    await t.api().get('/v1/me').set(user.auth).expect(401);
    await t.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: PASSWORD }).expect(401);
  });
});

describe('rate limiting', () => {
  it('locks out repeated failed sign-ins for an email', async () => {
    const limited = await createTestApp({ RATE_LIMIT_ENABLED: 'true' });
    try {
      const user = await createVerifiedUser(limited);
      for (let i = 0; i < 10; i++) {
        await limited.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: 'wrong password' }).expect(401);
      }
      const res = await limited.api().post('/v1/auth/email/sign-in').send({ email: user.email, password: PASSWORD }).expect(429);
      expect(res.headers['retry-after']).toBeDefined();
    } finally {
      await limited.close();
    }
  });
});

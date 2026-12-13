import { randomUUID } from 'node:crypto';
import { hashPassword, opaqueToken, tokenHash } from './crypto.mjs';

export function emailActionOrigin(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Self-service email requires an HTTPS app origin or a loopback trial origin');
  }
  return url.origin;
}

export function mountEmailActions(app, pool, options) {
  const { admin, allowed, fail, normalizeEmail, takeRateLimit, transaction, send, userById } = options;
  const origin = emailActionOrigin(options.origin);
  const readPurpose = value => {
    if (value !== 'signup' && value !== 'recovery') fail(422, 'Invalid account action');
    if (value === 'signup' && options.allowSignup === false) fail(403, 'Accounts are invitation only', 'signup_disabled');
    return value;
  };
  const invalidLink = () => fail(400, 'This link is invalid or has expired', 'email_action_expired');

  async function eligible(db, user, purpose) {
    if (!user) return purpose === 'signup';
    const provider = user.raw_app_meta_data?.provider;
    if (provider && provider !== 'email') return false;
    if (Boolean(user.email_confirmed_at) !== (purpose === 'recovery')) return false;
    try {
      await allowed(db, user);
      return true;
    } catch (error) {
      if (error.status === 401 || error.status === 403) return false;
      throw error;
    }
  }

  async function queueLink(email, user, purpose) {
    const token = opaqueToken();
    const hash = tokenHash(token);
    const minutes = purpose === 'signup' ? 60 : 15;
    await pool.query(`INSERT INTO hub_identity.email_actions
      (email,purpose,token_hash,user_id,password_fingerprint,expires_at)
      VALUES ($1,$2,$3,$4,$5,now()+($6::int * interval '1 minute'))
      ON CONFLICT (email,purpose) DO UPDATE SET token_hash=excluded.token_hash,
      user_id=excluded.user_id,password_fingerprint=excluded.password_fingerprint,expires_at=excluded.expires_at`,
    [email, purpose, hash, user?.id ?? null, user ? tokenHash(user.encrypted_password || '') : null, minutes]);
    const link = new URL(purpose === 'recovery' ? '/reset-password' : '/', origin);
    link.hash = new URLSearchParams({ account_action: purpose, token }).toString();
    const delivery = {
      to: email,
      subject: purpose === 'signup' ? 'Finish setting up your account' : 'Reset your password',
      text: `Open this one-time link within ${minutes} minutes:\n\n${link.href}\n\nIf you did not request this, you can ignore this email.`,
    };
    // Keep delivery results out of the public response to avoid disclosing
    // which email addresses belong to accounts. A fresh request can retry.
    void Promise.resolve().then(() => send(delivery)).catch(async () => {
      console.error('Identity email delivery failed');
      await pool.query('DELETE FROM hub_identity.email_actions WHERE token_hash=$1', [hash])
        .catch(() => console.error('Identity email cleanup failed'));
    });
  }

  app.post('/email/request', async (req, res) => {
    const purpose = readPurpose(req.body?.purpose);
    const email = normalizeEmail(req.body?.email);
    await takeRateLimit(req.ip || 'unknown', 'email-request', 12);
    await takeRateLimit(`email:${email}`, 'email-request', 3);
    const { rows: [user] } = await pool.query(
      'SELECT * FROM auth.users WHERE lower(email)=$1 AND deleted_at IS NULL', [email],
    );
    if (await eligible(pool, user, purpose)) await queueLink(email, user, purpose);
    res.status(202).json({ accepted: true });
  });

  app.post('/admin/users/:id/recovery', admin, async (req, res) => {
    const user = await userById(pool, req.params.id);
    if (!await eligible(pool, user, 'recovery')) fail(422, 'This account cannot use email recovery');
    const email = normalizeEmail(user.email);
    await takeRateLimit(`email:${email}`, 'email-request', 3);
    await queueLink(email, user, 'recovery');
    res.status(202).json({ accepted: true });
  });

  app.post('/email/complete', async (req, res) => {
    const purpose = readPurpose(req.body?.purpose);
    const token = req.body?.token;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) invalidLink();
    await takeRateLimit(req.ip || 'unknown', 'email-complete', 20);
    const hash = tokenHash(token);
    const { rows: [action] } = await pool.query(`SELECT email,user_id,password_fingerprint
      FROM hub_identity.email_actions WHERE token_hash=$1 AND purpose=$2 AND expires_at>now()`, [hash,purpose]);
    if (!action) invalidLink();
    if (typeof req.body.password !== 'string' || req.body.password.length < 12) {
      fail(422, 'Password must be at least 12 characters');
    }
    const password = await hashPassword(req.body.password);

    await transaction(async db => {
      if (action.user_id) {
        const { rows: [user] } = await db.query(`SELECT * FROM auth.users
          WHERE id=$1 AND lower(email)=$2 AND deleted_at IS NULL FOR UPDATE`, [action.user_id,action.email]);
        if (!user || tokenHash(user.encrypted_password || '') !== action.password_fingerprint ||
            !await eligible(db, user, purpose)) invalidLink();
      }

      const { rowCount } = await db.query(`DELETE FROM hub_identity.email_actions
        WHERE token_hash=$1 AND purpose=$2 AND expires_at>now()`, [hash,purpose]);
      if (!rowCount) invalidLink();

      if (!action.user_id) {
        const { rowCount: created } = await db.query(`INSERT INTO auth.users
          (id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,
           raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
          VALUES ($1,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',$2,$3,
           now(),$4,'{}',now(),now(),'','','','') ON CONFLICT DO NOTHING`,
        [randomUUID(),action.email,password,{provider:'email',providers:['email']}]);
        if (!created) invalidLink();
        return;
      }

      await db.query(`UPDATE auth.users SET encrypted_password=$2,
        email_confirmed_at=coalesce(email_confirmed_at,now()),updated_at=now() WHERE id=$1`, [action.user_id,password]);
      await db.query('UPDATE hub_identity.sessions SET revoked_at=now() WHERE user_id=$1', [action.user_id]);
      await db.query('DELETE FROM hub_identity.login_tickets WHERE user_id=$1', [action.user_id]);
      await db.query('DELETE FROM hub_identity.email_actions WHERE user_id=$1', [action.user_id]);
    });
    res.status(204).end();
  });
}

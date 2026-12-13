import pg from 'pg';
import { createApp } from './service.mjs';
import { emailActionOrigin } from './email-actions.mjs';
const pool=new pg.Pool({connectionString:process.env.IDENTITY_DATABASE_URL,max:5,connectionTimeoutMillis:5000,
  idleTimeoutMillis:30000,statement_timeout:10000});

const selfServiceOrigin=process.env.IDENTITY_SELF_SERVICE_ORIGIN;
let emailActions;
if (selfServiceOrigin) {
  const origin=emailActionOrigin(selfServiceOrigin);
  const from=process.env.IDENTITY_EMAIL_FROM, apiKey=process.env.IDENTITY_RESEND_API_KEY;
  if (!from || !apiKey) throw new Error('Self-service identity requires a sender and mail API key');
  await pool.query('SELECT token_hash FROM hub_identity.email_actions LIMIT 0');
  emailActions={origin,allowSignup:process.env.IDENTITY_EMAIL_SIGNUP!=='false',send:async message=>{
    const result=await fetch('https://api.resend.com/emails',{
      method:'POST',
      headers:{authorization:`Bearer ${apiKey}`,'content-type':'application/json'},
      body:JSON.stringify({...message,from,to:[message.to]}),
      signal:AbortSignal.timeout(8000),
    });
    await result.body?.cancel();
    if(!result.ok)throw new Error('Mail provider rejected delivery');
  }};
}

const app=createApp(pool,{jwtSecret:process.env.LOCAL_JWT_SECRET,anonKey:process.env.LOCAL_ANON_KEY,
  serviceKey:process.env.LOCAL_SERVICE_ROLE_KEY,issuer:process.env.LOCAL_AUTH_ISSUER,
  publicUrl:process.env.LOCAL_AUTH_PUBLIC_URL,redirectUrls:(process.env.LOCAL_AUTH_REDIRECT_URLS || '').split(',').filter(Boolean),
  rateLimitSecret:process.env.IDENTITY_RATE_LIMIT_SECRET,accessSeconds:900,refreshSeconds:30*86400,emailActions});
const server=app.listen(4101,'0.0.0.0',()=>console.log('Local identity listening on 4101'));
const cleanup=setInterval(()=>pool.query(`DELETE FROM hub_identity.rate_limits WHERE reset_at<now();
  DELETE FROM hub_identity.login_tickets WHERE expires_at<now();
  DELETE FROM hub_identity.sessions WHERE expires_at<now() OR revoked_at<now()-interval '7 days';
  ${emailActions?'DELETE FROM hub_identity.email_actions WHERE expires_at<now();':''}`)
  .catch(()=>console.error('Identity retention failed')),3600000).unref();
for(const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>{
  clearInterval(cleanup); server.close(()=>pool.end().then(()=>process.exit(0)));
});

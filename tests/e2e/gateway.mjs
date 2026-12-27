// Simulador local do Supabase para os testes: autenticação mínima + repasse para um PostgREST real com o banco e a RLS reais.
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import pg from 'pg';

const DB = 'lt_control_e2e', SECRET = 'segredo-local-de-teste-com-32-caracteres!', PORT = 54321;
execSync('bash supabase/tests/run.sh', { env: { ...process.env, TEST_DB: DB, ONLY_SCHEMA: '1' }, stdio: 'inherit' });
const db = new pg.Pool(process.env.TEST_DATABASE_URL ? { connectionString: process.env.TEST_DATABASE_URL } : { host: '/var/run/postgresql', database: DB, user: process.env.PGUSER ?? userInfo().username });
const bin = process.env.POSTGREST_BIN ?? 'postgrest';
const rest = spawn(bin, [], { stdio: 'inherit', env: { ...process.env, PGRST_DB_URI: process.env.TEST_DATABASE_URL ?? `postgres:///${DB}?host=/var/run/postgresql`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: '54322' } });
process.on('exit', () => rest.kill()); process.on('SIGTERM', () => process.exit()); process.on('SIGINT', () => process.exit());

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (u) => { const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, role: 'authenticated', email: u.email, exp: Math.floor(Date.now() / 1000) + 3600 })}`; return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`; };
const refresh = new Map();
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const json = (res, code, body) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const user = (u) => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks), url = new URL(req.url, 'http://x');
  if (url.pathname === '/pronto') return json(res, 200, {});
  if (url.pathname === '/sql') { try { return json(res, 200, (await db.query(raw.toString())).rows ?? []); } catch (e) { return json(res, 500, { erro: e.message }); } }
  if (url.pathname.startsWith('/auth/v1')) {
    const path = url.pathname.slice(8), body = raw.length ? JSON.parse(raw) : {};
    const session = (u) => { const r = randomUUID(); refresh.set(r, u); return { access_token: jwt(u), token_type: 'bearer', expires_in: 3600, refresh_token: r, user: user(u) }; };
    if (path === '/signup') {
      try { const { rows: [u] } = await db.query('insert into auth.users(email,password,raw_user_meta_data) values ($1,$2,$3) returning *', [body.email, body.password, body.data ?? {}]); return json(res, 200, user(u)); }
      catch (e) { if (e.code !== '23505') { console.error(e); return json(res, 500, { msg: e.message }); } return json(res, 422, { error_code: 'user_already_exists', msg: 'User already registered' }); }
    }
    if (path === '/token') {
      const u = url.searchParams.get('grant_type') === 'refresh_token' ? refresh.get(body.refresh_token) : (await db.query('select * from auth.users where email=$1 and password=$2', [body.email, body.password])).rows[0];
      return u ? json(res, 200, session(u)) : json(res, 400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    return json(res, 200, {});
  }
  if (url.pathname.startsWith('/storage/v1/object')) {
    // Depósito simulado: guarda só o nome do arquivo, passando pelas políticas reais do banco.
    const path = decodeURIComponent(url.pathname.slice(18)).replace(/^\/(sign\/)?/, '').replace('project-files/', '');
    const claims = JSON.parse(Buffer.from((req.headers.authorization ?? '').split('.')[1] ?? 'e30', 'base64url'));
    const c = await db.connect();
    try {
      await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      if (url.pathname.includes('/sign/')) { const { rows } = await c.query('select 1 from storage.objects where name = $1', [path]); return json(res, rows.length ? 200 : 404, { signedURL: '/arquivo' }); }
      await c.query("insert into storage.objects(bucket_id,name) values ('project-files',$1)", [path]); await c.query('commit');
      return json(res, 200, { Key: path, Id: randomUUID(), path });
    } catch (e) { return json(res, 403, { statusCode: '403', error: 'Unauthorized', message: e.message }); } finally { await c.query('rollback'); c.release(); }
  }
  const headers = { ...req.headers }; delete headers.host; if (!headers.authorization?.includes('.')) delete headers.authorization;
  const p = http.request({ port: 54322, method: req.method, path: req.url.replace('/rest/v1', ''), headers }, (r) => { res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res); });
  p.on('error', () => json(res, 502, { message: 'rest indisponível' })); p.end(raw);
}).listen(PORT);

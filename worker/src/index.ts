import { verifyMatchRecordIntegrity } from '../../src/match/scoring';
import { MatchRecord } from '../../src/match/types';
import { D1Database, WorkerEnv } from './d1Types';

const PBKDF2_ITERATIONS = 100_000;
const MIN_PASSWORD_LEN = 4;
const MAX_PASSWORD_LEN = 128;
const MIN_USERNAME_LEN = 2;
const MAX_USERNAME_LEN = 18;
const MAX_SYNC_UPLOAD_BATCH = 500;
const SYNC_CURSOR_OVERLAP_MS = 2_000;
const SESSION_TTL_SECONDS = 90 * 24 * 60 * 60;
const SESSION_REFRESH_WINDOW_SECONDS = 30 * 24 * 60 * 60;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Secret',
};

interface UserRow {
  readonly username_key: string;
  readonly display_name: string;
  readonly player_id: string;
  readonly password_salt: string;
  readonly password_hash: string;
  readonly password_version: number;
  readonly created_at: string;
}

interface MatchRow {
  readonly match_id: string;
  readonly payload_json: string;
}

export interface PublicCloudUser {
  readonly playerId: string;
  readonly username: string;
  readonly displayName: string;
  readonly createdAt: string;
}

interface SessionTokenPayload {
  readonly sub: string;
  readonly usr: string;
  readonly pv: number;
  readonly iat: number;
  readonly exp?: number;
}

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length < MIN_USERNAME_LEN || trimmed.length > MAX_USERNAME_LEN) {
    return null;
  }
  return trimmed;
}

export function normalizeUsernameKey(displayName: string): string {
  return displayName.trim().toLocaleLowerCase('tr-TR');
}

function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length < MIN_PASSWORD_LEN || raw.length > MAX_PASSWORD_LEN) {
    return null;
  }
  return raw;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((input.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function constantTimeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i]! ^ bb[i]!;
  }
  return diff === 0;
}

async function derivePasswordHash(
  password: string,
  saltHex: string,
): Promise<string> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const saltBytes = hexToBytes(saltHex);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
    },
    baseKey,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

function generateSaltHex(): string {
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function signHmac(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function createSessionToken(
  user: UserRow,
  authSecret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const payload: SessionTokenPayload = {
    sub: user.player_id,
    usr: user.username_key,
    pv: user.password_version,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const enc = new TextEncoder();
  const payloadB64 = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const sigB64 = await signHmac(payloadB64, authSecret);
  return `${payloadB64}.${sigB64}`;
}

interface AuthenticatedSession {
  readonly user: UserRow;
  readonly shouldRefresh: boolean;
}

async function authenticateRequest(
  request: Request,
  db: D1Database,
  authSecret: string,
): Promise<AuthenticatedSession | null> {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const expectedSig = await signHmac(payloadB64, authSecret);
  if (!constantTimeEqualStrings(sigB64, expectedSig)) return null;

  let payload: SessionTokenPayload;
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(payloadB64));
    payload = JSON.parse(json) as SessionTokenPayload;
  } catch {
    return null;
  }

  if (
    typeof payload.usr !== 'string' ||
    typeof payload.sub !== 'string' ||
    typeof payload.pv !== 'number'
  ) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp !== undefined) {
    if (
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= nowSec
    ) {
      return null;
    }
  }

  const user = await db
    .prepare(
      'SELECT username_key, display_name, player_id, password_salt, password_hash, password_version, created_at FROM users WHERE username_key = ?',
    )
    .bind(payload.usr)
    .first<UserRow>();

  if (!user) return null;
  if (user.player_id !== payload.sub) return null;
  if (user.password_version !== payload.pv) return null;

  const shouldRefresh =
    payload.exp === undefined ||
    payload.exp - nowSec < SESSION_REFRESH_WINDOW_SECONDS;

  return { user, shouldRefresh };
}

function toPublicUser(row: UserRow): PublicCloudUser {
  return {
    playerId: row.player_id,
    username: row.username_key,
    displayName: row.display_name,
    createdAt: row.created_at,
  };
}

async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await request.json();
    if (typeof data !== 'object' || data === null) return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function insertVerifiedMatch(
  db: D1Database,
  raw: unknown,
  uploadedBy: string,
): Promise<'inserted' | 'duplicate' | 'invalid'> {
  const check = verifyMatchRecordIntegrity(raw, {
    requireHands: true,
    requireHash: true,
  });
  if (!check.ok) return 'invalid';
  const rec = check.record;
  if (typeof rec.recordHash !== 'string' || rec.recordHash.length !== 64) {
    return 'invalid';
  }

  const res = await db
    .prepare(
      'INSERT OR IGNORE INTO matches (match_id, played_at, record_hash, payload_json, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(
      rec.matchId,
      rec.playedAt,
      rec.recordHash,
      JSON.stringify(rec),
      uploadedBy,
      new Date().toISOString(),
    )
    .run();

  const changes = res.meta?.changes ?? 1;
  return changes > 0 ? 'inserted' : 'duplicate';
}

export async function handleWorkerRequest(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const authSecret = env.AUTH_SECRET?.trim() ?? '';

  // 1) Sunucu bilgisi
  if (request.method === 'GET' && path === '/api/info') {
    return jsonResponse({
      ok: true,
      requiresRegisterSecret: Boolean(env.REGISTER_SECRET?.trim()),
    });
  }

  if (!authSecret) {
    return jsonResponse(
      { ok: false, error: 'Sunucu AUTH_SECRET yapılandırılmamış.' },
      500,
    );
  }

  // 2) Kayıt Ol
  if (request.method === 'POST' && path === '/api/auth/register') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Geçersiz istek.' }, 400);
    }

    const displayName = normalizeDisplayName(body.username);
    if (!displayName) {
      return jsonResponse(
        {
          ok: false,
          error: `Kullanıcı adı ${MIN_USERNAME_LEN}–${MAX_USERNAME_LEN} karakter olmalıdır.`,
        },
        400,
      );
    }

    const password = validatePassword(body.password);
    if (!password) {
      return jsonResponse(
        {
          ok: false,
          error: `Şifre en az ${MIN_PASSWORD_LEN} karakter olmalıdır.`,
        },
        400,
      );
    }

    const requiredRegSecret = env.REGISTER_SECRET?.trim() ?? '';
    if (requiredRegSecret.length > 0) {
      const provided =
        typeof body.registerSecret === 'string'
          ? body.registerSecret.trim()
          : '';
      if (!constantTimeEqualStrings(provided, requiredRegSecret)) {
        return jsonResponse(
          { ok: false, error: 'Kayıt parolası hatalı.' },
          403,
        );
      }
    }

    const usernameKey = normalizeUsernameKey(displayName);
    const existing = await env.DB.prepare(
      'SELECT username_key FROM users WHERE username_key = ?',
    )
      .bind(usernameKey)
      .first<{ username_key: string }>();

    if (existing) {
      return jsonResponse(
        { ok: false, error: 'Bu kullanıcı adı zaten alınmış.' },
        409,
      );
    }

    const salt = generateSaltHex();
    const hash = await derivePasswordHash(password, salt);
    const playerId = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    try {
      await env.DB.prepare(
        'INSERT INTO users (username_key, display_name, player_id, password_salt, password_hash, password_version, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
      )
        .bind(usernameKey, displayName, playerId, salt, hash, createdAt)
        .run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/unique/i.test(msg)) {
        return jsonResponse(
          { ok: false, error: 'Bu kullanıcı adı zaten alınmış.' },
          409,
        );
      }
      throw err;
    }

    const createdUser: UserRow = {
      username_key: usernameKey,
      display_name: displayName,
      player_id: playerId,
      password_salt: salt,
      password_hash: hash,
      password_version: 1,
      created_at: createdAt,
    };

    const token = await createSessionToken(createdUser, authSecret);
    return jsonResponse(
      { ok: true, token, user: toPublicUser(createdUser) },
      201,
    );
  }

  // 3) Giriş Yap
  if (request.method === 'POST' && path === '/api/auth/login') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Geçersiz istek.' }, 400);
    }

    const displayName = normalizeDisplayName(body.username);
    const password = validatePassword(body.password);
    if (!displayName || !password) {
      return jsonResponse(
        { ok: false, error: 'Kullanıcı adı ve şifre girin.' },
        400,
      );
    }

    const usernameKey = normalizeUsernameKey(displayName);
    const user = await env.DB.prepare(
      'SELECT username_key, display_name, player_id, password_salt, password_hash, password_version, created_at FROM users WHERE username_key = ?',
    )
      .bind(usernameKey)
      .first<UserRow>();

    if (!user) {
      return jsonResponse(
        { ok: false, error: 'Kullanıcı bulunamadı.' },
        401,
      );
    }

    const computed = await derivePasswordHash(password, user.password_salt);
    if (!constantTimeEqualStrings(computed, user.password_hash)) {
      return jsonResponse({ ok: false, error: 'Şifre yanlış.' }, 401);
    }

    const token = await createSessionToken(user, authSecret);
    return jsonResponse({ ok: true, token, user: toPublicUser(user) }, 200);
  }

  // 4) Yönetici Şifre Sıfırlama (ADMIN_SECRET ile)
  if (request.method === 'POST' && path === '/api/admin/reset-password') {
    const adminSecret = env.ADMIN_SECRET?.trim() ?? '';
    if (!adminSecret) {
      return jsonResponse(
        { ok: false, error: 'Yönetici sıfırlama kapalı.' },
        403,
      );
    }

    const body = await readJsonBody(request);
    const providedSecret =
      request.headers.get('X-Admin-Secret')?.trim() ||
      (typeof body?.adminSecret === 'string' ? body.adminSecret.trim() : '');

    if (!constantTimeEqualStrings(providedSecret, adminSecret)) {
      return jsonResponse(
        { ok: false, error: 'Yönetici anahtarı geçersiz.' },
        403,
      );
    }

    const displayName = normalizeDisplayName(body?.username);
    const newPassword = validatePassword(body?.newPassword);
    if (!displayName || !newPassword) {
      return jsonResponse(
        {
          ok: false,
          error: `Geçerli kullanıcı adı ve en az ${MIN_PASSWORD_LEN} karakterlik yeni şifre girin.`,
        },
        400,
      );
    }

    const usernameKey = normalizeUsernameKey(displayName);
    const user = await env.DB.prepare(
      'SELECT username_key, display_name, password_version FROM users WHERE username_key = ?',
    )
      .bind(usernameKey)
      .first<{
        username_key: string;
        display_name: string;
        password_version: number;
      }>();

    if (!user) {
      return jsonResponse(
        { ok: false, error: 'Kullanıcı bulunamadı.' },
        404,
      );
    }

    const newSalt = generateSaltHex();
    const newHash = await derivePasswordHash(newPassword, newSalt);
    await env.DB.prepare(
      'UPDATE users SET password_salt = ?, password_hash = ?, password_version = password_version + 1 WHERE username_key = ?',
    )
      .bind(newSalt, newHash, usernameKey)
      .run();

    return jsonResponse({
      ok: true,
      username: user.username_key,
      displayName: user.display_name,
    });
  }

  // --- OTURUM GEREKTİREN UÇ NOKTALAR ---
  const auth = await authenticateRequest(request, env.DB, authSecret);
  if (!auth) {
    return jsonResponse(
      { ok: false, error: 'Oturum geçersiz veya süresi dolmuş.' },
      401,
    );
  }
  const { user, shouldRefresh } = auth;

  // 5) Mevcut oturum kontrolü (süresi yaklaşan/eski token'ı sessizce yeniler)
  if (request.method === 'GET' && path === '/api/auth/me') {
    const refreshedToken = shouldRefresh
      ? await createSessionToken(user, authSecret)
      : undefined;
    return jsonResponse({
      ok: true,
      user: toPublicUser(user),
      ...(refreshedToken ? { refreshedToken } : {}),
    });
  }

  // 6) Şifre Değiştir
  if (request.method === 'POST' && path === '/api/auth/change-password') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Geçersiz istek.' }, 400);
    }

    const currentPassword = validatePassword(body.currentPassword);
    const newPassword = validatePassword(body.newPassword);
    if (!currentPassword || !newPassword) {
      return jsonResponse(
        {
          ok: false,
          error: `Mevcut şifre ve en az ${MIN_PASSWORD_LEN} karakterlik yeni şifre girin.`,
        },
        400,
      );
    }

    const currentComputed = await derivePasswordHash(
      currentPassword,
      user.password_salt,
    );
    if (!constantTimeEqualStrings(currentComputed, user.password_hash)) {
      return jsonResponse(
        { ok: false, error: 'Mevcut şifre yanlış.' },
        401,
      );
    }

    const newSalt = generateSaltHex();
    const newHash = await derivePasswordHash(newPassword, newSalt);
    const nextVersion = user.password_version + 1;

    await env.DB.prepare(
      'UPDATE users SET password_salt = ?, password_hash = ?, password_version = ? WHERE username_key = ?',
    )
      .bind(newSalt, newHash, nextVersion, user.username_key)
      .run();

    const updatedUser: UserRow = {
      ...user,
      password_salt: newSalt,
      password_hash: newHash,
      password_version: nextVersion,
    };
    const nextToken = await createSessionToken(updatedUser, authSecret);
    return jsonResponse({
      ok: true,
      token: nextToken,
      user: toPublicUser(updatedUser),
    });
  }

  // 7) Maç Listesi
  if (request.method === 'GET' && path === '/api/matches') {
    const { results } = await env.DB.prepare(
      'SELECT match_id, payload_json FROM matches ORDER BY played_at ASC',
    ).all<MatchRow>();

    const matches: MatchRecord[] = [];
    for (const row of results) {
      try {
        matches.push(JSON.parse(row.payload_json) as MatchRecord);
      } catch {
        // Bozuk JSON satırı atlanır
      }
    }
    return jsonResponse({ ok: true, matches });
  }

  // 8) Tekil Maç Yükleme
  if (request.method === 'POST' && path === '/api/matches') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Geçersiz istek.' }, 400);
    }
    const rawRecord = body.record ?? body;
    const outcome = await insertVerifiedMatch(
      env.DB,
      rawRecord,
      user.player_id,
    );
    if (outcome === 'invalid') {
      return jsonResponse(
        { ok: false, error: 'Maç kaydı doğrulamadan geçemedi.' },
        400,
      );
    }
    return jsonResponse({ ok: true, status: outcome });
  }

  // 9) Tek İsteklik Çift Yönlü Eşitleme (eksik yerel kayıtları yükle + eksik bulut kayıtlarını indir)
  if (request.method === 'POST' && path === '/api/matches/sync') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ ok: false, error: 'Geçersiz istek.' }, 400);
    }

    const knownSet = new Set<string>();
    if (Array.isArray(body.knownIds)) {
      for (const id of body.knownIds) {
        if (typeof id === 'string' && id.length > 0) knownSet.add(id);
      }
    }

    let uploaded = 0;
    let rejected = 0;
    const rejectedIds: string[] = [];
    if (Array.isArray(body.records)) {
      if (body.records.length > MAX_SYNC_UPLOAD_BATCH) {
        return jsonResponse(
          {
            ok: false,
            error: `Tek seferde en fazla ${MAX_SYNC_UPLOAD_BATCH} maç eşitlenebilir.`,
          },
          400,
        );
      }
      for (const rec of body.records) {
        const recId =
          typeof rec === 'object' &&
          rec !== null &&
          typeof (rec as { matchId?: unknown }).matchId === 'string'
            ? (rec as { matchId: string }).matchId
            : null;
        const outcome = await insertVerifiedMatch(env.DB, rec, user.player_id);
        if (outcome === 'inserted') {
          uploaded++;
          if (recId) knownSet.add(recId);
        } else if (outcome === 'duplicate') {
          if (recId) knownSet.add(recId);
        } else {
          rejected++;
          if (recId) rejectedIds.push(recId);
        }
      }
    }

    const since =
      typeof body.since === 'string' && body.since.trim().length > 0
        ? body.since.trim()
        : null;

    // İmleç sorgudan ÖNCE (kısa güvenlik örtüşmesiyle) alınır; eşzamanlı yüklenen maçlar kaçırılmaz
    const syncCursor = new Date(
      Date.now() - SYNC_CURSOR_OVERLAP_MS,
    ).toISOString();

    const { results } = since
      ? await env.DB.prepare(
          'SELECT match_id, payload_json FROM matches WHERE created_at >= ? ORDER BY played_at ASC',
        )
          .bind(since)
          .all<MatchRow>()
      : await env.DB.prepare(
          'SELECT match_id, payload_json FROM matches ORDER BY played_at ASC',
        ).all<MatchRow>();

    const missingRecords: MatchRecord[] = [];
    for (const row of results) {
      if (knownSet.has(row.match_id)) continue;
      try {
        missingRecords.push(JSON.parse(row.payload_json) as MatchRecord);
      } catch {
        // Bozuk satır atlanır
      }
    }

    const refreshedToken = shouldRefresh
      ? await createSessionToken(user, authSecret)
      : undefined;

    return jsonResponse({
      ok: true,
      uploaded,
      rejected,
      rejectedIds,
      missingRecords,
      serverNow: syncCursor,
      ...(refreshedToken ? { refreshedToken } : {}),
    });
  }

  // 10) Opsiyonel Cloudflare Calls TURN ICE Sunucuları (VPN / CGNAT / katı ağlar için)
  if (request.method === 'GET' && path === '/api/turn') {
    const tokenId = env.CF_TURN_TOKEN_ID?.trim() ?? '';
    const apiToken = env.CF_TURN_API_TOKEN?.trim() ?? '';
    if (!tokenId || !apiToken) {
      return jsonResponse({ ok: true, iceServers: [] });
    }
    try {
      const cfRes = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(tokenId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: 86400 }),
        },
      );
      if (!cfRes.ok) {
        return jsonResponse({ ok: true, iceServers: [] });
      }
      const cfData = (await cfRes.json()) as {
        iceServers?: unknown;
      };
      const raw = cfData.iceServers;
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      return jsonResponse({ ok: true, iceServers: list });
    } catch {
      return jsonResponse({ ok: true, iceServers: [] });
    }
  }

  return jsonResponse({ ok: false, error: 'Uç nokta bulunamadı.' }, 404);
}

export default {
  fetch: handleWorkerRequest,
};

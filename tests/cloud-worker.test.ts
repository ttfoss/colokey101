import { describe, expect, it } from 'vitest';
import { BOT_CHARACTERS, createStandardRuleConfig } from '../src/config';
import { sha256Hex } from '../src/core/hash';
import { buildMatchRecord } from '../src/match/scoring';
import { MatchParticipantInput, MatchRecord } from '../src/match/types';
import {
  RoomState,
  SeatSlotState,
  formatRoomSeatDisplayName,
  getRoomUniformCloudProvider,
} from '../src/net';
import {
  CloudSyncClient,
  MemoryMatchStore,
  fetchCloudTurnIceServers,
  formatProviderShortLabel,
  probeProvider,
  resolveProviderCandidateUrl,
} from '../src/storage';
import {
  D1Database,
  D1PreparedStatement,
  D1Result,
  WorkerEnv,
} from '../worker/src/d1Types';
import { handleWorkerRequest } from '../worker/src/index';

interface StoredUser {
  username_key: string;
  display_name: string;
  player_id: string;
  password_salt: string;
  password_hash: string;
  password_version: number;
  created_at: string;
}

interface StoredMatch {
  match_id: string;
  played_at: string;
  record_hash: string;
  payload_json: string;
  uploaded_by: string;
  created_at: string;
}

class MockD1Database implements D1Database {
  readonly users = new Map<string, StoredUser>();
  readonly matches = new Map<string, StoredMatch>();

  prepare(query: string): D1PreparedStatement {
    const q = query.replace(/\s+/g, ' ').trim();
    const db = this;
    let bound: unknown[] = [];

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        bound = values;
        return stmt;
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        if (q.startsWith('SELECT') && q.includes('FROM users WHERE username_key = ?')) {
          const key = String(bound[0]);
          const row = db.users.get(key);
          return row ? ({ ...row } as unknown as T) : null;
        }
        throw new Error(`Desteklenmeyen first sorgusu: ${q}`);
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        if (q.startsWith('SELECT match_id, payload_json FROM matches')) {
          const since = q.includes('WHERE created_at >= ?')
            ? String(bound[0])
            : null;
          const rows = [...db.matches.values()]
            .filter((r) => (since ? r.created_at >= since : true))
            .sort((a, b) => a.played_at.localeCompare(b.played_at));
          return {
            success: true,
            results: rows.map((r) => ({
              match_id: r.match_id,
              payload_json: r.payload_json,
            })) as unknown as T[],
          };
        }
        throw new Error(`Desteklenmeyen all sorgusu: ${q}`);
      },
      async run(): Promise<D1Result> {
        if (q.startsWith('INSERT INTO users')) {
          const [
            username_key,
            display_name,
            player_id,
            password_salt,
            password_hash,
            created_at,
          ] = bound;
          const key = String(username_key);
          if (db.users.has(key)) {
            throw new Error('UNIQUE constraint failed: users.username_key');
          }
          db.users.set(key, {
            username_key: key,
            display_name: String(display_name),
            player_id: String(player_id),
            password_salt: String(password_salt),
            password_hash: String(password_hash),
            password_version: 1,
            created_at: String(created_at),
          });
          return { success: true, results: [], meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE users SET password_salt = ?, password_hash = ?, password_version = password_version + 1 WHERE username_key = ?')) {
          const [salt, hash, key] = bound;
          const row = db.users.get(String(key));
          if (!row) return { success: true, results: [], meta: { changes: 0 } };
          row.password_salt = String(salt);
          row.password_hash = String(hash);
          row.password_version += 1;
          return { success: true, results: [], meta: { changes: 1 } };
        }
        if (q.startsWith('UPDATE users SET password_salt = ?, password_hash = ?, password_version = ? WHERE username_key = ?')) {
          const [salt, hash, pv, key] = bound;
          const row = db.users.get(String(key));
          if (!row) return { success: true, results: [], meta: { changes: 0 } };
          row.password_salt = String(salt);
          row.password_hash = String(hash);
          row.password_version = Number(pv);
          return { success: true, results: [], meta: { changes: 1 } };
        }
        if (q.startsWith('INSERT OR IGNORE INTO matches')) {
          const [
            match_id,
            played_at,
            record_hash,
            payload_json,
            uploaded_by,
            created_at,
          ] = bound;
          const id = String(match_id);
          if (db.matches.has(id)) {
            return { success: true, results: [], meta: { changes: 0 } };
          }
          db.matches.set(id, {
            match_id: id,
            played_at: String(played_at),
            record_hash: String(record_hash),
            payload_json: String(payload_json),
            uploaded_by: String(uploaded_by),
            created_at: String(created_at),
          });
          return { success: true, results: [], meta: { changes: 1 } };
        }
        throw new Error(`Desteklenmeyen run sorgusu: ${q}`);
      },
    };
    return stmt;
  }
}

function makeMemoryKv() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function createSampleMatch(
  matchId: string,
  playerId: string,
  displayName: string,
  playedAt: string,
): MatchRecord {
  const config = createStandardRuleConfig({ ranked: true });
  const participants: [
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
  ] = [
    {
      seat: 0,
      creditedPlayerId: playerId,
      creditedDisplayName: displayName,
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 1,
      creditedPlayerId: BOT_CHARACTERS[0].playerId,
      creditedDisplayName: BOT_CHARACTERS[0].displayName,
      isBot: true,
      startedAsBot: true,
      excludeFromStats: false,
    },
    {
      seat: 2,
      creditedPlayerId: BOT_CHARACTERS[1].playerId,
      creditedDisplayName: BOT_CHARACTERS[1].displayName,
      isBot: true,
      startedAsBot: true,
      excludeFromStats: false,
    },
    {
      seat: 3,
      creditedPlayerId: BOT_CHARACTERS[2].playerId,
      creditedDisplayName: BOT_CHARACTERS[2].displayName,
      isBot: true,
      startedAsBot: true,
      excludeFromStats: false,
    },
  ];

  return buildMatchRecord({
    matchId,
    playedAt,
    config,
    participants,
    totalScores: [-101, 45, 202, 88],
    hands: [
      {
        handNumber: 1,
        winnerSeat: 0,
        finishKind: 'normal',
        scoresBySeat: [-101, 45, 202, 88],
        penalties: [],
      },
    ],
  });
}

function createTestHarness() {
  const db = new MockD1Database();
  const env: WorkerEnv = {
    DB: db,
    REGISTER_SECRET: 'bizim-grup-2026',
    AUTH_SECRET: 'test-auth-signing-secret-xyz',
    ADMIN_SECRET: 'super-admin-secret-999',
  };

  const fetchFn = (input: string, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    return handleWorkerRequest(req, env);
  };

  return { db, env, fetchFn };
}

describe('Cloudflare Worker + D1 — Hesap, Kayıt Parolası, Şifre Yönetimi ve Maç Eşitleme', () => {
  it('kayıt parolası kontrolü, benzersiz kullanıcı adı ve yanlış şifre reddini eksiksiz uygular', async () => {
    const { fetchFn } = createTestHarness();
    const client = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });

    const info = await client.getInfo();
    expect(info).toEqual({ ok: true, requiresRegisterSecret: true });

    // 1) Yanlış kayıt parolasıyla kayıt reddedilir
    const badSecret = await client.register({
      username: 'Veli',
      password: '1234',
      registerSecret: 'yanlis-parola',
    });
    expect(badSecret.ok).toBe(false);
    if (!badSecret.ok) {
      expect(badSecret.error).toContain('Kayıt parolası hatalı');
    }

    // 2) Doğru kayıt parolasıyla kayıt başarılı olur
    const regOk = await client.register({
      username: 'Veli',
      password: '1234',
      registerSecret: 'bizim-grup-2026',
    });
    expect(regOk.ok).toBe(true);
    if (!regOk.ok) return;
    expect(regOk.session.displayName).toBe('Veli');
    expect(regOk.session.playerId.length).toBeGreaterThan(8);

    // 3) Aynı kullanıcı adı (büyük/küçük harf farkıyla) ikinci kez alınamaz
    const dup = await client.register({
      username: 'veli',
      password: '2341',
      registerSecret: 'bizim-grup-2026',
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.error).toContain('zaten alınmış');
    }

    // 4) Yanlış şifreyle giriş reddedilir
    const wrongPw = await client.login({
      username: 'Veli',
      password: '2341',
    });
    expect(wrongPw.ok).toBe(false);
    if (!wrongPw.ok) {
      expect(wrongPw.error).toContain('Şifre yanlış');
    }

    // 5) Doğru şifreyle başka cihazdan giriş aynı playerId'yi döndürür
    const loginOk = await client.login({
      username: 'VELİ',
      password: '1234',
    });
    expect(loginOk.ok).toBe(true);
    if (loginOk.ok) {
      expect(loginOk.session.playerId).toBe(regOk.session.playerId);
    }
  });

  it('şifre değiştirme ve yönetici şifre sıfırlama eski oturumu geçersiz kılar', async () => {
    const { fetchFn } = createTestHarness();
    const client = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });

    const reg = await client.register({
      username: 'Ali',
      password: 'eski123',
      registerSecret: 'bizim-grup-2026',
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const oldToken = reg.session.token;

    // Yanlış mevcut şifreyle değişim reddedilir
    const badChange = await client.changePassword(oldToken, {
      currentPassword: 'yanlis',
      newPassword: 'yeni456',
    });
    expect(badChange.ok).toBe(false);

    // Doğru mevcut şifreyle değişim -> yeni token döner, eski token artık 401 alır
    const goodChange = await client.changePassword(oldToken, {
      currentPassword: 'eski123',
      newPassword: 'yeni456',
    });
    expect(goodChange.ok).toBe(true);
    if (!goodChange.ok) return;

    const oldTokenCheck = await fetchFn('https://api.example.test/api/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${oldToken}` },
    });
    expect(oldTokenCheck.status).toBe(401);

    const newTokenCheck = await fetchFn('https://api.example.test/api/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${goodChange.session.token}` },
    });
    expect(newTokenCheck.status).toBe(200);

    // Yönetici sıfırlama: yanlış ADMIN_SECRET reddedilir
    const badAdmin = await fetchFn(
      'https://api.example.test/api/admin/reset-password',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Secret': 'yanlis-admin',
        },
        body: JSON.stringify({ username: 'Ali', newPassword: 'gecici789' }),
      },
    );
    expect(badAdmin.status).toBe(403);

    // Yönetici sıfırlama: doğru ADMIN_SECRET şifreyi sıfırlar ve önceki token'ı düşürür
    const okAdmin = await fetchFn(
      'https://api.example.test/api/admin/reset-password',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Secret': 'super-admin-secret-999',
        },
        body: JSON.stringify({ username: 'Ali', newPassword: 'gecici789' }),
      },
    );
    expect(okAdmin.status).toBe(200);

    const revokedAfterReset = await fetchFn(
      'https://api.example.test/api/auth/me',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${goodChange.session.token}` },
      },
    );
    expect(revokedAfterReset.status).toBe(401);

    const loginTemp = await client.login({
      username: 'Ali',
      password: 'gecici789',
    });
    expect(loginTemp.ok).toBe(true);
  });

  it('telefon ve PC arası çift yönlü otomatik maç eşitleme yapar ve bozuk recordHash kayıtları reddeder', async () => {
    const { db, fetchFn } = createTestHarness();

    const phoneClient = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });
    const pcClient = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });

    const phoneStore = new MemoryMatchStore();
    const pcStore = new MemoryMatchStore();

    // 1) Telefonda kayıt olup 1v3 bot maçı oynar
    const reg = await phoneClient.register({
      username: 'Veli',
      password: '1234',
      registerSecret: 'bizim-grup-2026',
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const match1 = createSampleMatch(
      'match-phone-1',
      reg.session.playerId,
      reg.session.displayName,
      '2026-12-28T10:00:00.000Z',
    );
    await phoneStore.saveMatchRecord(match1);

    // Aynı maç birden fazla kez yüklense bile tek kayıt olarak saklanır (idempotent)
    const up1 = await phoneClient.uploadMatch(reg.session.token, match1);
    const up2 = await phoneClient.uploadMatch(reg.session.token, match1);
    expect(up1.ok).toBe(true);
    expect(up2.ok).toBe(true);
    expect(db.matches.size).toBe(1);

    // Sahte / içeriği değiştirilmiş recordHash'li maç sunucuda reddedilir
    const tampered: MatchRecord = {
      ...match1,
      matchId: 'match-tampered',
      players: [
        { ...match1.players[0], totalScore: -9999 },
        match1.players[1],
        match1.players[2],
        match1.players[3],
      ],
    };
    const badUpload = await phoneClient.uploadMatch(reg.session.token, tampered);
    expect(badUpload.ok).toBe(false);
    expect(db.matches.size).toBe(1);

    // 2) PC'den aynı hesapla giriş yapılır -> telefondaki maç otomatik indirilir
    const pcLogin = await pcClient.login({
      username: 'Veli',
      password: '1234',
    });
    expect(pcLogin.ok).toBe(true);
    if (!pcLogin.ok) return;

    const pcSync1 = await pcClient.syncMatches(pcLogin.session.token, pcStore);
    expect(pcSync1).toMatchObject({ ok: true, downloaded: 1, uploaded: 0 });
    expect((await pcStore.getAllMatchRecords()).map((r) => r.matchId)).toEqual([
      'match-phone-1',
    ]);

    // 3) PC çevrimdışı 2. maçı oynar, sonra tekrar eşitler -> telefon da 2. maçı otomatik alır
    const match2 = createSampleMatch(
      'match-pc-2',
      pcLogin.session.playerId,
      pcLogin.session.displayName,
      '2026-12-28T11:00:00.000Z',
    );
    await pcStore.saveMatchRecord(match2);

    const pcSync2 = await pcClient.syncMatches(pcLogin.session.token, pcStore);
    expect(pcSync2).toMatchObject({ ok: true, uploaded: 1, downloaded: 0 });
    expect(db.matches.size).toBe(2);

    const phoneSync = await phoneClient.syncMatches(
      reg.session.token,
      phoneStore,
    );
    expect(phoneSync).toMatchObject({ ok: true, uploaded: 0, downloaded: 1 });
    expect(
      (await phoneStore.getAllMatchRecords()).map((r) => r.matchId).sort(),
    ).toEqual(['match-pc-2', 'match-phone-1']);
  });

  it('kısa sağlayıcı adını (velitegin) otomatik Cloudflare URL olarak çözümler, P2P çakışan adları ve karışık odaları doğru ayırır', async () => {
    expect(resolveProviderCandidateUrl('velitegin')).toBe(
      'https://colokey101-api.velitegin.workers.dev',
    );
    expect(resolveProviderCandidateUrl('colokey101-api.alivelideli.workers.dev')).toBe(
      'https://colokey101-api.alivelideli.workers.dev',
    );
    expect(
      formatProviderShortLabel('https://colokey101-api.velitegin.workers.dev'),
    ).toBe('velitegin');

    const { fetchFn } = createTestHarness();
    const okProbe = await probeProvider('velitegin', async (url, init) => {
      if (url === 'https://colokey101-api.velitegin.workers.dev/api/info') {
        return fetchFn(url, init);
      }
      throw new Error('Not found');
    });
    expect(okProbe).toEqual({
      ok: true,
      serverUrl: 'https://colokey101-api.velitegin.workers.dev',
      label: 'velitegin',
      requiresRegisterSecret: true,
    });

    const missingProbe = await probeProvider('olmayan-saglayici', async () => {
      throw new Error('NXDOMAIN');
    });
    expect(missingProbe.ok).toBe(false);
    if (!missingProbe.ok) {
      expect(missingProbe.error).toContain('tam adresini girin');
    }

    // P2P çakışan kullanıcı adı -> Veli-3b2x ve Veli-9a4f
    const seat0: SeatSlotState = {
      seat: 0,
      controller: 'human',
      activePlayerId: '3b2x-aaaa-1111',
      activeDisplayName: 'Veli',
      startedAsBot: false,
      originalPlayerId: '3b2x-aaaa-1111',
      originalDisplayName: 'Veli',
      creditedPlayerId: '3b2x-aaaa-1111',
      creditedDisplayName: 'Veli',
      excludeFromStats: false,
      connected: true,
      disconnectedAtMs: null,
      ready: true,
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
    };
    const seat1: SeatSlotState = {
      ...seat0,
      seat: 1,
      activePlayerId: '9a4f-bbbb-2222',
      originalPlayerId: '9a4f-bbbb-2222',
      creditedPlayerId: '9a4f-bbbb-2222',
      providerUrl: null,
    };
    const seat2: SeatSlotState = {
      ...seat0,
      seat: 2,
      activePlayerId: '7c8d-cccc-3333',
      activeDisplayName: 'Sema',
      originalPlayerId: '7c8d-cccc-3333',
      originalDisplayName: 'Sema',
      creditedPlayerId: '7c8d-cccc-3333',
      creditedDisplayName: 'Sema',
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
    };
    const seat3: SeatSlotState = {
      seat: 3,
      controller: 'bot',
      activePlayerId: null,
      activeDisplayName: 'Polat Perimdar',
      startedAsBot: true,
      originalPlayerId: null,
      originalDisplayName: null,
      creditedPlayerId: 'bot-polat-perimdar',
      creditedDisplayName: 'Polat Perimdar',
      excludeFromStats: false,
      connected: true,
      disconnectedAtMs: null,
      ready: true,
    };

    const seats = [seat0, seat1, seat2, seat3] as const;
    expect(formatRoomSeatDisplayName(seat0, seats)).toBe(
      `Veli-${sha256Hex('3b2x-aaaa-1111').slice(0, 4)}`,
    );
    expect(formatRoomSeatDisplayName(seat1, seats)).toBe(
      `Veli-${sha256Hex('9a4f-bbbb-2222').slice(0, 4)}`,
    );
    expect(formatRoomSeatDisplayName(seat2, seats)).toBe('Sema');

    const baseRoom: RoomState = {
      roomCode: 'TEST12',
      creatorPlayerId: seat0.activePlayerId!,
      executorPlayerId: seat0.activePlayerId!,
      config: createStandardRuleConfig({ ranked: true }),
      phase: 'lobby',
      seats: [seat0, seat1, seat2, seat3],
      playerJoinOrder: {},
      nextJoinSeq: 1,
      match: null,
      finalMatchRecord: null,
      nextHandReadyPlayerIds: [],
      botContinueVotes: {},
      takeoverRequests: [],
      mola: {
        requestPlayerIds: [],
        active: false,
        endsAtMs: null,
        readyPlayerIds: [],
      },
      lastNotice: null,
    };

    // seat1 P2P (null) olduğu için karışık oda -> null döner
    expect(getRoomUniformCloudProvider(baseRoom)).toBeNull();

    // Tüm insanlar aynı sağlayıcıdaysa -> o sağlayıcı URL'si döner
    const sameProviderRoom: RoomState = {
      ...baseRoom,
      seats: [
        seat0,
        { ...seat1, providerUrl: 'https://colokey101-api.velitegin.workers.dev' },
        seat2,
        seat3,
      ],
    };
    expect(getRoomUniformCloudProvider(sameProviderRoom)).toBe(
      'https://colokey101-api.velitegin.workers.dev',
    );
  });

  it('Worker /api/turn ucu kimlik doğrulaması ister ve TURN sırrı yoksa boş liste döner', async () => {
    const { fetchFn } = createTestHarness();
    const unauth = await fetchFn('https://api.example.test/api/turn', {
      method: 'GET',
    });
    expect(unauth.status).toBe(401);

    const client = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });
    const reg = await client.register({
      username: 'TurnTester',
      password: '1234',
      registerSecret: 'bizim-grup-2026',
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const servers = await fetchCloudTurnIceServers(
      'https://api.example.test',
      reg.session.token,
      fetchFn as unknown as typeof fetch,
    );
    expect(servers).toEqual([]);
  });

  it('Worker boş el listeli (hands: []) sahte kayıtları reddeder ve sync imleci sorgu öncesi güvenlik örtüşmesiyle kaçırmaz', async () => {
    const { db, fetchFn } = createTestHarness();
    const client = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });
    const reg = await client.register({
      username: 'SecTester',
      password: '1234',
      registerSecret: 'bizim-grup-2026',
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const validMatch = createSampleMatch(
      'm-real-1',
      reg.session.playerId,
      reg.session.displayName,
      '2026-12-28T10:00:00.000Z',
    );
    // Geçerli SHA-256'ya sahip ama hands: [] olan sahte maç kaydı
    const fakeEmptyHands = buildMatchRecord({
      matchId: 'm-fake-empty',
      playedAt: '2026-12-28T10:05:00.000Z',
      config: validMatch.config,
      participants: validMatch.players.map((p) => ({
        seat: p.seat,
        creditedPlayerId: p.playerId,
        creditedDisplayName: p.displayName,
        isBot: p.isBot,
        startedAsBot: p.startedAsBot,
        excludeFromStats: p.excludeFromStats,
      })) as [
        MatchParticipantInput,
        MatchParticipantInput,
        MatchParticipantInput,
        MatchParticipantInput,
      ],
      totalScores: [-9999, 200, 200, 200],
      hands: [],
    });

    const singleUpload = await client.uploadMatch(
      reg.session.token,
      fakeEmptyHands,
    );
    expect(singleUpload.ok).toBe(false);
    expect(db.matches.size).toBe(0);

    // Sync üzerinden gönderildiğinde de rejectedIds döner ve geçerli kayıt kabul edilir
    const syncRes = await fetchFn('https://api.example.test/api/matches/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg.session.token}`,
      },
      body: JSON.stringify({
        knownIds: [],
        records: [fakeEmptyHands, validMatch],
      }),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = (await syncRes.json()) as {
      ok: boolean;
      uploaded: number;
      rejected: number;
      rejectedIds: string[];
      serverNow: string;
    };
    expect(syncJson.ok).toBe(true);
    expect(syncJson.uploaded).toBe(1);
    expect(syncJson.rejected).toBe(1);
    expect(syncJson.rejectedIds).toEqual(['m-fake-empty']);
    expect(db.matches.has('m-real-1')).toBe(true);
    expect(db.matches.has('m-fake-empty')).toBe(false);
  });

  it('Worker oturum token süre sonu (exp) kontrolü, otomatik yenileme (refreshedToken) ve sync batch sınırını uygular', async () => {
    const { env, fetchFn } = createTestHarness();
    const client = new CloudSyncClient({
      baseUrl: 'https://api.example.test',
      fetchFn,
      storage: makeMemoryKv(),
    });
    const reg = await client.register({
      username: 'TokenTester',
      password: '1234',
      registerSecret: 'bizim-grup-2026',
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    // 1) Yeni token içinde exp (90 gün) bulunur
    const [payloadB64] = reg.session.token.split('.');
    const decoded = JSON.parse(
      atob(payloadB64!.replace(/-/g, '+').replace(/_/g, '/')),
    ) as { iat: number; exp?: number; sub: string; usr: string; pv: number };
    expect(typeof decoded.exp).toBe('number');
    expect(decoded.exp! - decoded.iat).toBe(90 * 24 * 60 * 60);

    // Helper: HMAC-SHA256 ile test token'ı üret
    const signPayload = async (payload: Record<string, unknown>) => {
      const enc = new TextEncoder();
      const b64 = btoa(JSON.stringify(payload))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(env.AUTH_SECRET!),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const sig = new Uint8Array(
        await crypto.subtle.sign('HMAC', key, enc.encode(b64)),
      );
      let bin = '';
      for (const byte of sig) bin += String.fromCharCode(byte);
      const sigB64 = btoa(bin)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      return `${b64}.${sigB64}`;
    };

    const nowSec = Math.floor(Date.now() / 1000);

    // 2) Süresi dolmuş token 401 ile reddedilir
    const expiredToken = await signPayload({
      sub: decoded.sub,
      usr: decoded.usr,
      pv: decoded.pv,
      iat: nowSec - 100_000,
      exp: nowSec - 10,
    });
    const expiredRes = await fetchFn('https://api.example.test/api/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    expect(expiredRes.status).toBe(401);

    // 3) Yenileme penceresindeki (<30 gün kalan) token sync yanıtında refreshedToken alır
    const nearExpiryToken = await signPayload({
      sub: decoded.sub,
      usr: decoded.usr,
      pv: decoded.pv,
      iat: nowSec - 80 * 86400,
      exp: nowSec + 5 * 86400,
    });
    const syncStore = new MemoryMatchStore();
    const syncRes = await client.syncMatches(nearExpiryToken, syncStore);
    expect(syncRes.ok).toBe(true);
    expect(typeof syncRes.refreshedToken).toBe('string');
    expect(syncRes.refreshedToken).not.toBe(nearExpiryToken);

    // 4) Eski (exp'siz) token geriye dönük çalışır ve /api/auth/me'de yenilenir
    const legacyToken = await signPayload({
      sub: decoded.sub,
      usr: decoded.usr,
      pv: decoded.pv,
      iat: nowSec - 1000,
    });
    const legacyRes = await fetchFn('https://api.example.test/api/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${legacyToken}` },
    });
    expect(legacyRes.status).toBe(200);
    const legacyJson = (await legacyRes.json()) as {
      ok: boolean;
      refreshedToken?: string;
    };
    expect(legacyJson.ok).toBe(true);
    expect(typeof legacyJson.refreshedToken).toBe('string');

    // 5) 500'den fazla kayıtla sync isteği 400 döner
    const oversizedRes = await fetchFn(
      'https://api.example.test/api/matches/sync',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${reg.session.token}`,
        },
        body: JSON.stringify({
          knownIds: [],
          records: new Array(501).fill(null),
        }),
      },
    );
    expect(oversizedRes.status).toBe(400);
  });
});

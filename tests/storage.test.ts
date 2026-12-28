import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createStandardRuleConfig } from '../src/config/ruleConfig';
import { buildMatchRecord } from '../src/match/scoring';
import { MatchParticipantInput, MatchRecord } from '../src/match/types';
import { InMemoryMeshHub, MatchArchiveSyncController } from '../src/net';
import {
  IndexedDbMatchStore,
  KeyValueStorageLike,
  MemoryMatchStore,
  ensurePlayerProfile,
  exportFullBackupJson,
  parseFullBackupJson,
  parsePlayerProfileJson,
  serializePlayerProfile,
  updatePlayerDisplayName,
} from '../src/storage';

function makeKvStorage(): KeyValueStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function makeSampleMatch(matchId: string, playedAt: string): MatchRecord {
  const config = createStandardRuleConfig();
  const participants: [
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
  ] = [
    {
      seat: 0,
      creditedPlayerId: 'p1',
      creditedDisplayName: 'Ali',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 1,
      creditedPlayerId: 'p2',
      creditedDisplayName: 'Ayşe',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 2,
      creditedPlayerId: 'p3',
      creditedDisplayName: 'Can',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 3,
      creditedPlayerId: 'p4',
      creditedDisplayName: 'Ece',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
  ];

  return buildMatchRecord({
    matchId,
    playedAt,
    config,
    participants,
    totalScores: [-101, 50, 80, 120],
    hands: [
      {
        handNumber: 1,
        finishKind: 'normal',
        winnerSeat: 0,
        scoresBySeat: [-101, 50, 80, 120],
        penalties: [],
      },
    ],
  });
}

describe('Madde 32: Profil, IndexedDB Maç Kaydı, JSON Yedek ve P2P Senkronizasyon', () => {
  it('kalıcı playerId üretir, adı günceller ve profili JSON olarak dışa/içe aktarır', () => {
    const kv = makeKvStorage();
    const p1 = ensurePlayerProfile({ defaultName: 'Sen' }, kv);
    expect(p1.playerId.length).toBeGreaterThanOrEqual(8);
    expect(p1.nameChosen).toBe(false);

    const p2 = updatePlayerDisplayName('Mehmet', kv);
    expect(p2.playerId).toBe(p1.playerId);
    expect(p2.displayName).toBe('Mehmet');
    expect(p2.nameChosen).toBe(true);

    const json = serializePlayerProfile(p2);
    const imported = parsePlayerProfileJson(json);
    expect(imported.playerId).toBe(p1.playerId);
    expect(imported.displayName).toBe('Mehmet');
    expect(imported.nameChosen).toBe(true);

    expect(() => parsePlayerProfileJson('{bozuk')).toThrow();
    expect(() =>
      parsePlayerProfileJson(JSON.stringify({ schema: 'wrong', playerId: 'x', displayName: 'y' })),
    ).toThrow();
  });

  it('IndexedDbMatchStore kayıtları matchId bazında çiftsiz saklar ve tam JSON yedekleme/yükleme yapar', async () => {
    const idb = new IDBFactory();
    const store = new IndexedDbMatchStore({
      dbName: 'test_okey_101_db',
      idbFactory: idb,
    });

    const m1 = makeSampleMatch('match-001', '2026-12-26T20:00:00.000Z');
    const m2 = makeSampleMatch('match-002', '2026-12-26T21:00:00.000Z');

    expect(await store.saveMatchRecord(m1)).toBe(true);
    // Aynı matchId tekrar kaydedilince çift oluşmaz
    expect(await store.saveMatchRecord(m1)).toBe(false);
    expect(await store.saveMatchRecord(m2)).toBe(true);

    expect(await store.countMatches()).toBe(2);
    const all = await store.getAllMatchRecords();
    expect(all.map((r) => r.matchId)).toEqual(['match-002', 'match-001']);
    expect(all[0]!.mode).toBe('101');

    // Tam JSON yedek dışa aktar ve yeni temiz IndexedDB'ye yükle
    const kv = makeKvStorage();
    const prof = updatePlayerDisplayName('Zeynep', kv);
    const backupJson = exportFullBackupJson(prof, all);
    const parsed = parseFullBackupJson(backupJson);
    expect(parsed.profile?.playerId).toBe(prof.playerId);
    expect(parsed.matches).toHaveLength(2);

    const store2 = new IndexedDbMatchStore({
      dbName: 'test_okey_101_db_restore',
      idbFactory: new IDBFactory(),
    });
    const merge1 = await store2.mergeMatchRecords(parsed.matches);
    expect(merge1).toEqual({ added: 2, repaired: 0, skipped: 0 });
    const merge2 = await store2.mergeMatchRecords(parsed.matches);
    expect(merge2).toEqual({ added: 0, repaired: 0, skipped: 2 });
    expect(await store2.countMatches()).toBe(2);
  });

  it('3 eş bağlandığında çakışan ve ayrık maç kayıtlarını çift oluşmadan P2P birleştirir', async () => {
    const hub = new InMemoryMeshHub();
    const tA = hub.createTransport('SYNC01', 0);
    const tB = hub.createTransport('SYNC01', 1);
    const tC = hub.createTransport('SYNC01', 2);

    const storeA = new MemoryMatchStore();
    const storeB = new MemoryMatchStore();
    const storeC = new MemoryMatchStore();

    const m1 = makeSampleMatch('m-1', '2026-12-26T18:00:00.000Z');
    const m2 = makeSampleMatch('m-2', '2026-12-26T19:00:00.000Z');
    const m3 = makeSampleMatch('m-3', '2026-12-26T20:00:00.000Z');
    const m4 = makeSampleMatch('m-4', '2026-12-26T21:00:00.000Z');

    await storeA.saveMatchRecord(m1);
    await storeA.saveMatchRecord(m2);
    await storeB.saveMatchRecord(m2);
    await storeB.saveMatchRecord(m3);
    await storeC.saveMatchRecord(m4);

    const syncA = new MatchArchiveSyncController({
      matchStore: storeA,
      send: (id, msg) => tA.send(id, msg),
    });
    const syncB = new MatchArchiveSyncController({
      matchStore: storeB,
      send: (id, msg) => tB.send(id, msg),
    });
    const syncC = new MatchArchiveSyncController({
      matchStore: storeC,
      send: (id, msg) => tC.send(id, msg),
    });

    tA.onPeerConnected((id) => void syncA.onPeerConnected(id));
    tB.onPeerConnected((id) => void syncB.onPeerConnected(id));
    tC.onPeerConnected((id) => void syncC.onPeerConnected(id));
    tA.onMessage((id, msg) => void syncA.handleMessage(id, msg));
    tB.onMessage((id, msg) => void syncB.handleMessage(id, msg));
    tC.onMessage((id, msg) => void syncC.handleMessage(id, msg));

    await tA.connect();
    await tB.connect();
    await tC.connect();

    // Mikro-görev zincirinin tamamlanmasını bekle
    await new Promise((r) => setTimeout(r, 20));

    expect((await storeA.getAllMatchIds()).sort()).toEqual(['m-1', 'm-2', 'm-3', 'm-4']);
    expect((await storeB.getAllMatchIds()).sort()).toEqual(['m-1', 'm-2', 'm-3', 'm-4']);
    expect((await storeC.getAllMatchIds()).sort()).toEqual(['m-1', 'm-2', 'm-3', 'm-4']);
  });

  it('P2P senkronizasyon bozuk yerel kaydı sağlam kopyayla otomatik onarır (self-heal) ve sağlam kaydı asla ezmez', async () => {
    const hub = new InMemoryMeshHub();
    const tGood = hub.createTransport('HEAL01', 0);
    const tCorrupt = hub.createTransport('HEAL01', 1);

    const storeGood = new MemoryMatchStore();
    const storeCorrupt = new MemoryMatchStore();

    const validMatch = makeSampleMatch('m-heal', '2026-12-28T02:00:00.000Z');
    await storeGood.saveMatchRecord(validMatch);

    // İkinci cihazdaki aynı matchId'li kaydın içeriği bozulmuş (hash tutmuyor)
    storeCorrupt._injectRawForTest('m-heal', {
      ...validMatch,
      recordHash: '0'.repeat(64),
    });

    // Bozuk kayıt okunurken yok sayılır
    expect(await storeCorrupt.getMatchRecord('m-heal')).toBeNull();

    const syncGood = new MatchArchiveSyncController({
      matchStore: storeGood,
      send: (id, msg) => tGood.send(id, msg),
    });
    const syncCorrupt = new MatchArchiveSyncController({
      matchStore: storeCorrupt,
      send: (id, msg) => tCorrupt.send(id, msg),
    });

    tGood.onPeerConnected((id) => void syncGood.onPeerConnected(id));
    tCorrupt.onPeerConnected((id) => void syncCorrupt.onPeerConnected(id));
    tGood.onMessage((id, msg) => void syncGood.handleMessage(id, msg));
    tCorrupt.onMessage((id, msg) => void syncCorrupt.handleMessage(id, msg));

    await tGood.connect();
    await tCorrupt.connect();
    await new Promise((r) => setTimeout(r, 25));

    // Bozuk cihaz sağlam eşten kaydı çekip kendini onarmış olmalı
    const repaired = await storeCorrupt.getMatchRecord('m-heal');
    expect(repaired?.matchId).toBe('m-heal');
    expect(repaired?.recordHash).toBe(validMatch.recordHash);
    expect(await storeGood.countMatches()).toBe(1);
    expect(await storeCorrupt.countMatches()).toBe(1);
  });
});

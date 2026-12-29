import { describe, expect, it } from 'vitest';
import {
  FakeJokerTile,
  NumberTile,
  OkeySpec,
  Tile,
  TileColor,
  TileNumber,
} from '../src/core/types';
import { WindowLike, installBackGuard } from '../src/ui/backGuard';
import { escapeHtml } from '../src/ui/html';
import {
  RACK_COLS,
  createEmptyRackSlots,
  extractRackBlocks,
  groupTilesBySelectionOrder,
  scanRackMeldsInOrder,
  scanRackPairsInOrder,
} from '../src/ui/rackLogic';
import {
  DEFAULT_STUN_ICE_SERVERS,
  InMemoryMeshHub,
  MAX_DIRECT_JSON_BYTES,
  NetMessage,
  RoomNode,
  WireChunkReassembler,
  computeEffectiveMediaPosition,
  encodeWireFrames,
  extractUnavailablePeerId,
  isWireChunkFrame,
  validateRoomSnapshotIntegrity,
} from '../src/net';
import { createStandardRuleConfig } from '../src/config/ruleConfig';
import {
  MemoryMatchStore,
  MemoryRoomSnapshotStore,
  PlayerProfile,
} from '../src/storage';
import { computeAutoFitTileSize } from '../src/ui/tableLayout';
import {
  computeYouTubeVirtualFrameLayout,
  formatYouTubeQualityLabel,
  parseYouTubeEmbedUrl,
} from '../src/ui/youtubePopup';

let nextTestTileId = 5000;
function nt(color: TileColor, number: TileNumber, copy: 0 | 1 = 0): NumberTile {
  return { id: nextTestTileId++, kind: 'number', color, number, copy };
}
function fj(copy: 0 | 1 = 0): FakeJokerTile {
  return { id: nextTestTileId++, kind: 'fake_joker', copy };
}

// Gösterge: Mavi 6 -> Okey: Mavi 7
const OKEY_SPEC: OkeySpec = { color: 'blue', number: 7 };

function makeRackMap(tiles: readonly Tile[]): Map<number, Tile> {
  const map = new Map<number, Tile>();
  for (const t of tiles) map.set(t.id, t);
  return map;
}

describe('Istaka "Diz" Mantığı ve Blok Çıkarma', () => {
  it('seçilen taşları tam seçilen sırayla yan yana tek blok yapar ve diğer blokları bölmeden kaydırır', () => {
    const slots = createEmptyRackSlots();
    // Satır 0: [1, 2, 3] boş [10, 11, 12, 13] boş [20, 21, 22] boş [30, 31] -> toplam 12 taş
    // Kullanıcı 22, 31, 1 sırasıyla dokunup Diz'e basıyor:
    const row0 = [1, 2, 3, null, 10, 11, 12, 13, null, 20, 21, 22, null, 30, 31];
    row0.forEach((v, i) => {
      slots[i] = v;
    });

    const next = groupTilesBySelectionOrder(slots, [22, 31, 1]);
    const blocks = extractRackBlocks(next);

    // Yeni blok tam [22, 31, 1] sırasıyla kesintisiz bulunmalı
    expect(
      blocks.some((b) => JSON.stringify(b.tileIds) === JSON.stringify([22, 31, 1])),
    ).toBe(true);

    // Diğer mevcut bloklar ([2, 3], [10, 11, 12, 13], [20, 21]) bölünmeden korunmalı
    const allBlockArrays = blocks.map((b) => b.tileIds);
    expect(allBlockArrays).toContainEqual([10, 11, 12, 13]);
    expect(allBlockArrays).toContainEqual([2, 3]);
    expect(allBlockArrays).toContainEqual([20, 21]);

    // Toplam taş sayısı birebir aynı (12 taş, kayıp/çift yok)
    const placed = next.filter((id): id is number => id !== null).sort((a, b) => a - b);
    expect(placed).toEqual([1, 2, 3, 10, 11, 12, 13, 20, 21, 22, 30, 31]);
  });

  it('boş yer varken Diz diğer hiçbir taşın konumunu değiştirmez', () => {
    const slots = createEmptyRackSlots();
    // Üst satırda dokunulmayan bloklar: [100,101] (0..1) ve [102,103] (6..7)
    // Seçilecek 3 taş farklı yerlerde: 201 (col 3), 202 (satır 1 col 2), 203 (satır 1 col 9)
    // Alt satırda dokunulmayan blok: [300,301,302] (satır 1 col 4..6)
    slots[0] = 100;
    slots[1] = 101;
    slots[3] = 201;
    slots[6] = 102;
    slots[7] = 103;
    slots[RACK_COLS + 2] = 202;
    slots[RACK_COLS + 4] = 300;
    slots[RACK_COLS + 5] = 301;
    slots[RACK_COLS + 6] = 302;
    slots[RACK_COLS + 9] = 203;

    const next = groupTilesBySelectionOrder(slots, [201, 202, 203]);

    // Dokunulmayan TÜM taşlar tam eski yuvalarında kalmalı!
    expect(next[0]).toBe(100);
    expect(next[1]).toBe(101);
    expect(next[6]).toBe(102);
    expect(next[7]).toBe(103);
    expect(next[RACK_COLS + 4]).toBe(300);
    expect(next[RACK_COLS + 5]).toBe(301);
    expect(next[RACK_COLS + 6]).toBe(302);

    // Yeni blok tam [201, 202, 203] sırasıyla yan yana durmalı
    const blocks = extractRackBlocks(next);
    expect(blocks.some((b) => JSON.stringify(b.tileIds) === '[201,202,203]')).toBe(
      true,
    );
  });

  it('üst satır sonu ile alt satır başını bitişik blok saymaz', () => {
    const slots = createEmptyRackSlots();
    slots[RACK_COLS - 2] = 5;
    slots[RACK_COLS - 1] = 6;
    slots[RACK_COLS] = 7;
    slots[RACK_COLS + 1] = 8;

    const blocks = extractRackBlocks(slots);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.tileIds).toEqual([5, 6]);
    expect(blocks[1]!.tileIds).toEqual([7, 8]);
  });
});

describe('Otomatik Per Boyutlandırma (48px -> 32px)', () => {
  it('az per varken 48px kullanır, alan doldukça 32px sınırına kadar küçültür', () => {
    const small = computeAutoFitTileSize({
      innerWidth: 728,
      innerHeight: 162,
      groupSizes: [3, 4],
    });
    expect(small.tileWidth).toBe(48);

    const crowded = computeAutoFitTileSize({
      innerWidth: 276,
      innerHeight: 252,
      groupSizes: [4, 4, 4, 4, 4, 4],
    });
    expect(crowded.tileWidth).toBeGreaterThanOrEqual(32);
    expect(crowded.tileWidth).toBeLessThan(48);
  });
});

describe('History API Geri Tuşu Koruması', () => {
  it('art arda geri basıldığında katmanları sırayla kapatır, boşta iken hiçbir şey yapmaz ve oda linkini bozmaz', () => {
    const roomUrl = '/okey/?room=ABC123#masa';
    const stack: { state: unknown; url: string }[] = [
      { state: null, url: roomUrl },
    ];
    let index = 0;
    const listeners = new Map<string, Set<EventListener>>();

    const mockWin: WindowLike = {
      location: {
        pathname: '/okey/',
        search: '?room=ABC123',
        hash: '#masa',
      },
      history: {
        get state() {
          return stack[index]?.state ?? null;
        },
        replaceState(data, _unused, url) {
          stack[index] = { state: data, url: String(url ?? roomUrl) };
        },
        pushState(data, _unused, url) {
          stack.splice(index + 1);
          stack.push({ state: data, url: String(url ?? roomUrl) });
          index = stack.length - 1;
        },
      },
      addEventListener(type, listener) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener as EventListener);
      },
      removeEventListener(type, listener) {
        listeners.get(type)?.delete(listener as EventListener);
      },
    };

    const simulateBackPress = () => {
      if (index > 0) index--;
      const set = listeners.get('popstate');
      if (set) {
        for (const fn of set) fn(new Event('popstate'));
      }
    };

    const openOverlays = ['meld-panel', 'menu', 'confirm-exit'];
    const closedOrder: string[] = [];

    const guard = installBackGuard({
      win: mockWin,
      shouldWarnOnUnload: () => true,
      onBack: () => {
        const top = openOverlays.pop();
        if (top) {
          closedOrder.push(top);
          return true;
        }
        return false;
      },
    });

    // Art arda 7 kez geri tuşuna bas (3 açık katman + 4 boşta basış)
    for (let i = 0; i < 7; i++) {
      simulateBackPress();
    }

    expect(closedOrder).toEqual(['confirm-exit', 'menu', 'meld-panel']);
    expect(openOverlays).toEqual([]);
    // Oda linki asla bozulmadı ve koruma kaydı aktif kaldı
    expect(guard.getCurrentUrl()).toBe(roomUrl);
    expect(stack[index]!.url).toBe(roomUrl);
    expect(index).toBeGreaterThan(0);

    guard.destroy();
  });
});

describe('Istaka Soldan Sağa Per ve Çift Tarama ("Aç" Algılama)', () => {
  it('boşluksuz iki peri yan yana doğru ayırır ve taş sırasını bozmaz', () => {
    const t = [
      nt('black', 1),
      nt('black', 2),
      nt('black', 3),
      nt('red', 9),
      nt('blue', 9),
      nt('yellow', 9),
    ];
    const slots = createEmptyRackSlots();
    t.forEach((tile, i) => {
      slots[i] = tile.id;
    });

    const melds = scanRackMeldsInOrder(slots, makeRackMap(t), OKEY_SPEC, false);
    expect(melds).toHaveLength(2);
    expect(melds[0]!.tileIds).toEqual([t[0]!.id, t[1]!.id, t[2]!.id]);
    expect(melds[0]!.points).toBe(6);
    expect(melds[1]!.tileIds).toEqual([t[3]!.id, t[4]!.id, t[5]!.id]);
    expect(melds[1]!.points).toBe(27);
  });

  it('bitişik fazlalık taşı atlar ve yanındaki geçerli peri korur; boş yuva peri böler ve üst/alt sıra bağlanmaz', () => {
    const extra1 = nt('yellow', 13);
    const run = [nt('red', 5), nt('red', 6), nt('red', 7)];
    const extra2 = nt('black', 2);
    // Üst sıra sonunda 2 taş + alt sıra başında 1 taş -> bağlanmamalı
    const splitA = nt('black', 10);
    const splitB = nt('black', 11);
    const splitC = nt('black', 12);

    const all = [extra1, ...run, extra2, splitA, splitB, splitC];
    const slots = createEmptyRackSlots();
    slots[0] = extra1.id;
    slots[1] = run[0]!.id;
    slots[2] = run[1]!.id;
    slots[3] = run[2]!.id;
    slots[4] = extra2.id;
    // Satır sonu/başı sınırı
    slots[RACK_COLS - 2] = splitA.id;
    slots[RACK_COLS - 1] = splitB.id;
    slots[RACK_COLS] = splitC.id;

    const melds = scanRackMeldsInOrder(slots, makeRackMap(all), OKEY_SPEC, false);
    expect(melds).toHaveLength(1);
    expect(melds[0]!.tileIds).toEqual(run.map((x) => x.id));
    expect(melds[0]!.points).toBe(18);

    // Boş yuva peri böler
    const gapped = createEmptyRackSlots();
    gapped[0] = run[0]!.id;
    gapped[1] = run[1]!.id;
    gapped[2] = null;
    gapped[3] = run[2]!.id;
    expect(scanRackMeldsInOrder(gapped, makeRackMap(all), OKEY_SPEC, false)).toHaveLength(0);
  });

  it('okeyli perde okeyin konumuna göre değer belirler (5-6-Okey=18, Okey-5-6=15) ve sahte okeyi doğru okur', () => {
    const r5 = nt('red', 5);
    const r6 = nt('red', 6);
    const okey1 = nt('blue', 7, 0);
    const fake = fj(0); // Mavi 7 yerine geçer
    const b8 = nt('blue', 8);
    const b9 = nt('blue', 9);

    const all = [r5, r6, okey1, fake, b8, b9];

    // 5-6-Okey (18) ve boşluksuz Sahte(7)-8-9 (24)
    const slotsRight = createEmptyRackSlots();
    [r5, r6, okey1, fake, b8, b9].forEach((t, i) => {
      slotsRight[i] = t.id;
    });
    const meldsRight = scanRackMeldsInOrder(
      slotsRight,
      makeRackMap(all),
      OKEY_SPEC,
      false,
    );
    expect(meldsRight).toHaveLength(2);
    expect(meldsRight[0]!.points).toBe(18);
    expect(meldsRight[1]!.points).toBe(24);

    // Okey-5-6 (4+5+6 = 15)
    const slotsLeft = createEmptyRackSlots();
    [okey1, r5, r6].forEach((t, i) => {
      slotsLeft[i] = t.id;
    });
    const meldsLeft = scanRackMeldsInOrder(
      slotsLeft,
      makeRackMap(all),
      OKEY_SPEC,
      false,
    );
    expect(meldsLeft).toHaveLength(1);
    expect(meldsLeft[0]!.points).toBe(15);
  });

  it('boşluksuz 11 çifti (üstte 7, altta 4) eksiksiz algılar', () => {
    const specs: readonly [TileColor, TileNumber][] = [
      ['black', 1],
      ['black', 2],
      ['black', 3],
      ['blue', 1],
      ['blue', 2],
      ['blue', 3],
      ['red', 1],
      ['red', 2],
      ['red', 3],
      ['yellow', 1],
      ['yellow', 2],
    ];
    const all: Tile[] = [];
    const slots = createEmptyRackSlots();

    // İlk 7 çift = 14 taş üst sırada boşluksuz (col 0..13)
    for (let i = 0; i < 7; i++) {
      const [c, n] = specs[i]!;
      const a = nt(c, n, 0);
      const b = nt(c, n, 1);
      all.push(a, b);
      slots[i * 2] = a.id;
      slots[i * 2 + 1] = b.id;
    }
    // Sonraki 4 çift = 8 taş alt sırada boşluksuz (col 0..7)
    for (let i = 0; i < 4; i++) {
      const [c, n] = specs[7 + i]!;
      const a = nt(c, n, 0);
      const b = nt(c, n, 1);
      all.push(a, b);
      slots[RACK_COLS + i * 2] = a.id;
      slots[RACK_COLS + i * 2 + 1] = b.id;
    }

    const pairs = scanRackPairsInOrder(slots, makeRackMap(all), OKEY_SPEC);
    expect(pairs).toHaveLength(11);
  });

  it('birden fazla ayırma ihtimalinde önce en çok taşı kullananı, eşitlikte en yüksek puanlıyı seçer', () => {
    // 1) En çok taş: [1A, 2A, 3A, 3B, 3C, 3D] -> [1A,2A,3A] + [3B,3C,3D] (6 taş) vs [3A,3B,3C,3D] (4 taş)
    const caseCount = [
      nt('black', 1),
      nt('black', 2),
      nt('black', 3),
      nt('blue', 3),
      nt('red', 3),
      nt('yellow', 3),
    ];
    const slotsCount = createEmptyRackSlots();
    caseCount.forEach((t, i) => {
      slotsCount[i] = t.id;
    });
    const meldsCount = scanRackMeldsInOrder(
      slotsCount,
      makeRackMap(caseCount),
      OKEY_SPEC,
      false,
    );
    expect(meldsCount).toHaveLength(2);
    expect(meldsCount.reduce((s, m) => s + m.tileIds.length, 0)).toBe(6);

    // 2) Eşit taş sayısı (3 taş): [5A, 6A, 7A, 7C, 7D] -> [5A,6A,7A]=18 vs [7A,7C,7D]=21 => 21 kazanır!
    const casePoints = [
      nt('black', 5),
      nt('black', 6),
      nt('black', 7),
      nt('red', 7),
      nt('yellow', 7),
    ];
    const slotsPoints = createEmptyRackSlots();
    casePoints.forEach((t, i) => {
      slotsPoints[i] = t.id;
    });
    const meldsPoints = scanRackMeldsInOrder(
      slotsPoints,
      makeRackMap(casePoints),
      OKEY_SPEC,
      false,
    );
    expect(meldsPoints).toHaveLength(1);
    expect(meldsPoints[0]!.tileIds).toEqual([
      casePoints[2]!.id,
      casePoints[3]!.id,
      casePoints[4]!.id,
    ]);
    expect(meldsPoints[0]!.points).toBe(21);
  });
});

describe('YouTube Gömülü Oynatıcı URL Çözümleme ve Canlı Senkron', () => {
  it('watch, youtu.be, shorts, music ve 11 karakterlik video ID biçimlerini tanır, geçersizleri reddeder', () => {
    expect(
      parseYouTubeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    ).toEqual({
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0',
      label: 'dQw4w9WgXcQ',
      videoId: 'dQw4w9WgXcQ',
      listId: null,
    });

    expect(parseYouTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ?t=42')).toEqual({
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0',
      label: 'dQw4w9WgXcQ',
      videoId: 'dQw4w9WgXcQ',
      listId: null,
    });

    expect(
      parseYouTubeEmbedUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345'),
    ).toEqual({
      embedUrl:
        'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&list=PL12345',
      label: 'dQw4w9WgXcQ',
      videoId: 'dQw4w9WgXcQ',
      listId: 'PL12345',
    });

    expect(
      parseYouTubeEmbedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'),
    ).toEqual({
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0',
      label: 'dQw4w9WgXcQ',
      videoId: 'dQw4w9WgXcQ',
      listId: null,
    });

    expect(parseYouTubeEmbedUrl('dQw4w9WgXcQ')).toEqual({
      embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0',
      label: 'dQw4w9WgXcQ',
      videoId: 'dQw4w9WgXcQ',
      listId: null,
    });

    expect(parseYouTubeEmbedUrl('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseYouTubeEmbedUrl('gecersiz')).toBeNull();
  });

  it('PeerJS odasında canlı medya yayını oyun durumunu bozmadan diğer eşlere ve sonradan katılanlara iletilir', async () => {
    expect(
      computeEffectiveMediaPosition(
        {
          hostPlayerId: 'p1',
          hostDisplayName: 'Veli',
          videoId: 'dQw4w9WgXcQ',
          listId: null,
          playbackState: 'playing',
          positionSec: 30,
          updatedAtMs: 10_000,
        },
        15_500,
      ),
    ).toBeCloseTo(35.5, 2);

    expect(
      computeEffectiveMediaPosition(
        {
          hostPlayerId: 'p1',
          hostDisplayName: 'Veli',
          videoId: 'dQw4w9WgXcQ',
          listId: null,
          playbackState: 'paused',
          positionSec: 30,
          updatedAtMs: 10_000,
        },
        25_000,
      ),
    ).toBe(30);

    const hub = new InMemoryMeshHub();
    const p1: PlayerProfile = {
      playerId: 'player-veli',
      displayName: 'Veli',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };
    const p2: PlayerProfile = {
      playerId: 'player-sema',
      displayName: 'Sema',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };

    const node1 = new RoomNode({
      roomCode: 'YT1234',
      profile: p1,
      isCreator: true,
      transport: hub.createTransport('YT1234', 0),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
    });
    await node1.start();

    const stateBefore = JSON.stringify(node1.getState());
    // Veli yayını başlatır (henüz Sema bağlanmadan önce!)
    node1.publishMediaState({
      videoId: 'dQw4w9WgXcQ',
      listId: null,
      playbackState: 'playing',
      positionSec: 42,
      updatedAtMs: 100_000,
    });
    // Oyun durumu kesinlikle değişmemeli
    expect(JSON.stringify(node1.getState())).toBe(stateBefore);

    // Sema odaya sonradan bağlanır -> mevcut aktif yayını otomatik alır!
    const node2 = new RoomNode({
      roomCode: 'YT1234',
      profile: p2,
      isCreator: false,
      transport: hub.createTransport('YT1234', 1),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
    });
    await node2.start();
    await new Promise((r) => setTimeout(r, 30));

    expect(node2.getMediaStates().get('player-veli')).toMatchObject({
      hostPlayerId: 'player-veli',
      hostDisplayName: 'Veli',
      videoId: 'dQw4w9WgXcQ',
      playbackState: 'playing',
      positionSec: 42,
    });

    // Veli duraklatıp sarınca Sema anlık güncellemeyi alır
    node1.publishMediaState({
      videoId: 'dQw4w9WgXcQ',
      listId: null,
      playbackState: 'paused',
      positionSec: 95,
      updatedAtMs: 120_000,
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(node2.getMediaStates().get('player-veli')).toMatchObject({
      playbackState: 'paused',
      positionSec: 95,
    });

    // Veli yayını kapatınca Sema'nın listesinden silinir
    node1.publishMediaState({
      videoId: null,
      listId: null,
      playbackState: 'paused',
      positionSec: 0,
      updatedAtMs: 130_000,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(node2.getMediaStates().has('player-veli')).toBe(false);

    // Yalnızca oynatma listesi (listId) yayını da iletilir
    node1.publishMediaState({
      videoId: null,
      listId: 'PL98765',
      playbackState: 'playing',
      positionSec: 0,
      updatedAtMs: 140_000,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(node2.getMediaStates().get('player-veli')).toMatchObject({
      videoId: null,
      listId: 'PL98765',
    });

    node1.destroy();
    node2.destroy();
  });

  it('PeerJS peer-unavailable hata ayıklama ve çoklu STUN yapılandırması doğru çalışır', () => {
    expect(
      extractUnavailablePeerId('Could not connect to peer okey101v1-99ETSC-s0'),
    ).toBe('okey101v1-99ETSC-s0');
    expect(extractUnavailablePeerId('Network error')).toBeNull();
    expect(extractUnavailablePeerId(undefined)).toBeNull();
    expect(DEFAULT_STUN_ICE_SERVERS.length).toBeGreaterThanOrEqual(4);
  });

  it('PeerJS JSON kanalı 16.300 bayt sınırını aşan gerçek oyun başlangıcı state_proposal mesajını UTF-8 güvenli parçalayıp eksiksiz birleştirir', async () => {
    const hub = new InMemoryMeshHub();
    const p1: PlayerProfile = {
      playerId: '550e8400-e29b-41d4-a716-446655440001',
      displayName: 'velinin tokmakçısı',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };
    const p2: PlayerProfile = {
      playerId: '550e8400-e29b-41d4-a716-446655440002',
      displayName: 'şampiyon_ömer_çığ',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };

    const node1 = new RoomNode({
      roomCode: 'DXEJZ7',
      profile: p1,
      initialConfig: createStandardRuleConfig({ paired: true }),
      isCreator: true,
      transport: hub.createTransport('DXEJZ7', 0),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
    });
    const node2 = new RoomNode({
      roomCode: 'DXEJZ7',
      profile: p2,
      isCreator: false,
      transport: hub.createTransport('DXEJZ7', 1),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
    });

    await node1.start();
    await node2.start();
    await new Promise((r) => setTimeout(r, 20));

    expect((await node2.submitCommand({ type: 'change_seat', targetSeat: 2 })).ok).toBe(true);
    expect((await node1.submitCommand({ type: 'set_ready', ready: true })).ok).toBe(true);
    expect((await node2.submitCommand({ type: 'set_ready', ready: true })).ok).toBe(true);

    const env = node1.getCommittedEnvelope()!;
    expect(env.roomState.phase).toBe('playing');
    const proposalMsg: NetMessage = { type: 'state_proposal', envelope: env };

    const encoder = new TextEncoder();
    const rawSize = encoder.encode(JSON.stringify(proposalMsg)).byteLength;
    expect(rawSize).toBeGreaterThan(MAX_DIRECT_JSON_BYTES);

    let seq = 1;
    const frames = encodeWireFrames(proposalMsg, () => seq++);
    expect(frames.length).toBeGreaterThanOrEqual(2);
    for (const frame of frames) {
      expect(isWireChunkFrame(frame)).toBe(true);
      const frameBytes = encoder.encode(JSON.stringify(frame)).byteLength;
      // PeerJS Json._send() 16.300 bayt sınırının kesinlikle altında olmalı
      expect(frameBytes).toBeLessThan(12_000);
    }

    const reassembler = new WireChunkReassembler();
    let decoded: NetMessage | null = null;
    for (let i = 0; i < frames.length; i++) {
      const res = reassembler.push(frames[i]!);
      if (i < frames.length - 1) {
        expect(res).toBeNull();
      } else {
        decoded = res;
      }
    }

    expect(decoded).not.toBeNull();
    expect(decoded?.type).toBe('state_proposal');
    if (decoded?.type === 'state_proposal') {
      expect(validateRoomSnapshotIntegrity(decoded.envelope).ok).toBe(true);
      expect(decoded.envelope.stateHash).toBe(env.stateHash);
      expect(decoded.envelope.roomState.seats[0].activeDisplayName).toBe('velinin tokmakçısı');
      expect(decoded.envelope.roomState.seats[2].activeDisplayName).toBe('şampiyon_ömer_çığ');
    }

    // Küçük mesajlar parçalanmadan tek çerçevede gider
    const smallMsg: NetMessage = { type: 'ping', sentAtMs: 12345 };
    const smallFrames = encodeWireFrames(smallMsg, () => seq++);
    expect(smallFrames).toHaveLength(1);
    expect(isWireChunkFrame(smallFrames[0])).toBe(false);
    expect(reassembler.push(smallFrames[0]!)).toEqual(smallMsg);

    node1.destroy();
    node2.destroy();
  });

  it('Lobide kısa süreli kopup koltuğu boşalan misafir oyuncu yeniden bağlanınca otomatik tekrar oturur', async () => {
    const hub = new InMemoryMeshHub();
    const p1: PlayerProfile = {
      playerId: 'host-1',
      displayName: 'Host',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };
    const p2: PlayerProfile = {
      playerId: 'guest-2',
      displayName: 'Misafir',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };

    const t1 = hub.createTransport('LOBBY9', 0);
    const t2 = hub.createTransport('LOBBY9', 1);
    const node1 = new RoomNode({
      roomCode: 'LOBBY9',
      profile: p1,
      isCreator: true,
      transport: t1,
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
    });
    const node2 = new RoomNode({
      roomCode: 'LOBBY9',
      profile: p2,
      isCreator: false,
      transport: t2,
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
    });

    await node1.start();
    await node2.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(node2.getMySeat()).toBe(1);

    // Bağlantı geçici kopar -> host lobideki misafir koltuğunu boşaltır
    hub.setPartition([t1.peerId], [t2.peerId]);
    await new Promise((r) => setTimeout(r, 20));
    expect(node1.getState()?.seats[1].controller).toBe('empty');

    // Bağlantı geri gelir -> misafir autoJoinInFlight sıfırlandığı için otomatik tekrar oturur!
    hub.healPartition();
    await new Promise((r) => setTimeout(r, 40));
    expect(node2.getMySeat()).not.toBeNull();
    expect(node1.getState()?.seats.some((s) => s.activePlayerId === 'guest-2')).toBe(true);

    node1.destroy();
    node2.destroy();
  });

  it('Canlı medya senkronu iki cihaz arasında 1 yıl saat farkı olsa bile receivedAtMs ile kaymasız çalışır', async () => {
    const hub = new InMemoryMeshHub();
    const p1: PlayerProfile = {
      playerId: 'host-clock',
      displayName: 'Host',
      createdAt: '2026-12-28T00:00:00.000Z',
      nameChosen: true,
    };
    const p2: PlayerProfile = {
      playerId: 'guest-clock',
      displayName: 'Guest',
      createdAt: '2025-12-28T00:00:00.000Z',
      nameChosen: true,
    };

    // Host cihazı 2026'da, misafir cihazı 2025'te (tam 1 yıl fark!)
    let hostClock = Date.UTC(2026, 11, 28, 23, 0, 0);
    let guestClock = Date.UTC(2025, 11, 28, 23, 0, 0);

    const node1 = new RoomNode({
      roomCode: 'CLK123',
      profile: p1,
      isCreator: true,
      transport: hub.createTransport('CLK123', 0),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
      now: () => hostClock,
    });
    const node2 = new RoomNode({
      roomCode: 'CLK123',
      profile: p2,
      isCreator: false,
      transport: hub.createTransport('CLK123', 1),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
      now: () => guestClock,
    });

    await node1.start();
    node1.publishMediaState({
      videoId: 'dQw4w9WgXcQ',
      listId: null,
      playbackState: 'playing',
      positionSec: 120,
      updatedAtMs: hostClock,
    });

    // 10 saniye sonra misafir bağlanır -> host güncel 130. saniyeyi yollar, misafir kendi receivedAtMs'ini basar
    hostClock += 10_000;
    guestClock += 10_000;
    await node2.start();
    await new Promise((r) => setTimeout(r, 20));

    const synced = node2.getMediaStates().get('host-clock');
    expect(synced).toBeDefined();
    expect(synced?.receivedAtMs).toBe(guestClock);
    // 2.5 sn sonra misafir kendi saatiyle hesapladığında tam 132.5 sn bulur (1 yıl sapmaz!)
    expect(computeEffectiveMediaPosition(synced!, guestClock + 2_500)).toBeCloseTo(
      132.5,
      2,
    );

    node1.destroy();
    node2.destroy();
  });

  it('YouTube sanal çözünürlük ölçekleme ve küçültülmüş 144p modu doğru boyutları hesaplar', () => {
    // 440x242 pencerede 1080p: 1920 sanal genişlik, fitW (~430.22) ölçeğiyle birebir sığar
    const hd1080 = computeYouTubeVirtualFrameLayout({
      bodyW: 440,
      bodyH: 242,
      quality: '1080p',
      isMinimized: false,
      isShorts: false,
    });
    expect(hd1080.width).toBe(1920);
    expect(hd1080.width * hd1080.scale).toBeCloseTo(242 * (16 / 9), 1);

    // 720p: 1280 sanal genişlik
    const hd720 = computeYouTubeVirtualFrameLayout({
      bodyW: 440,
      bodyH: 242,
      quality: '720p',
      isMinimized: false,
      isShorts: false,
    });
    expect(hd720.width).toBe(1280);
    expect(hd720.scale).toBeLessThan(1);

    // Küçültülmüş mod: 256x144 (YouTube ABR düşük bant genişliği / 144p)
    const minLayout = computeYouTubeVirtualFrameLayout({
      bodyW: 440,
      bodyH: 242,
      quality: '1080p',
      isMinimized: true,
      isShorts: false,
    });
    expect(minLayout).toEqual({ width: 256, height: 144, scale: 1 });

    expect(formatYouTubeQualityLabel('hd1080')).toBe('1080p');
    expect(formatYouTubeQualityLabel('hd720')).toBe('720p');
    expect(formatYouTubeQualityLabel('tiny')).toBe('144p');
    expect(formatYouTubeQualityLabel('unknown')).toBeNull();
  });

  it('escapeHtml tüm HTML özel karakterlerini güvenli biçimde kaçışlar (XSS koruması)', () => {
    expect(escapeHtml(`<img src=x onerror="alert('1')">&`)).toBe(
      '&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;',
    );
    expect(escapeHtml('Veli & Sema')).toBe('Veli &amp; Sema');
  });
});

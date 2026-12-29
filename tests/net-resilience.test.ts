import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStandardRuleConfig } from '../src/config/ruleConfig';
import { buildMatchRecord } from '../src/match/scoring';
import { MatchParticipantInput } from '../src/match/types';
import { chooseOkey101BotAction, extractOkey101BotView } from '../src/ai';
import {
  DeviceType,
  InMemoryMeshHub,
  RoomNode,
  createReplicatedEnvelope,
  getRoomUniformCloudProvider,
  validateRoomSnapshotIntegrity,
} from '../src/net';
import {
  IndexedDbMatchStore,
  MatchRecordRepository,
  MemoryMatchStore,
  MemoryRoomSnapshotStore,
  PlayerProfile,
} from '../src/storage';

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeProfile(id: string, name: string): PlayerProfile {
  return {
    playerId: id,
    displayName: name,
    createdAt: '2026-12-26T20:00:00.000Z',
    nameChosen: true,
  };
}

interface TestPeerHandle {
  readonly profile: PlayerProfile;
  readonly deviceType: DeviceType;
  readonly snapshotStore: MemoryRoomSnapshotStore;
  readonly matchStore: MatchRecordRepository;
  node: RoomNode;
}

async function createPeerNode(params: {
  readonly hub: InMemoryMeshHub;
  readonly roomCode: string;
  readonly profile: PlayerProfile;
  readonly deviceType: DeviceType;
  readonly isCreator: boolean;
  readonly config?: ReturnType<typeof createStandardRuleConfig>;
  readonly snapshotStore?: MemoryRoomSnapshotStore;
  readonly matchStore?: MatchRecordRepository;
  readonly rng?: () => number;
  readonly now?: () => number;
}): Promise<TestPeerHandle> {
  const snapshotStore = params.snapshotStore ?? new MemoryRoomSnapshotStore();
  const matchStore = params.matchStore ?? new MemoryMatchStore();
  const transport = params.hub.createTransport(params.roomCode);
  const node = new RoomNode({
    roomCode: params.roomCode,
    profile: params.profile,
    initialConfig: params.config,
    isCreator: params.isCreator,
    deviceType: params.deviceType,
    transport,
    snapshotStore,
    matchStore,
    rng: params.rng ?? createSeededRng(100),
    now: params.now ?? (() => Date.now()),
    botDelayRangeMs: [1000, 1200],
    botVoteDelayMs: 60_000,
    molaDurationMs: 60_000,
    heartbeatIntervalMs: 30_000,
    heartbeatTimeoutMs: 90_000,
    proposalTimeoutMs: 2000,
    electionGraceMs: 50,
  });

  await node.start();
  return {
    profile: params.profile,
    deviceType: params.deviceType,
    snapshotStore,
    matchStore,
    node,
  };
}

async function setup4PlayerRoom(params: {
  readonly roomCode: string;
  readonly paired?: boolean;
  readonly totalHands?: number;
  readonly devices?: readonly [DeviceType, DeviceType, DeviceType, DeviceType];
  readonly useIndexedDb?: boolean;
  readonly now?: () => number;
}) {
  const hub = new InMemoryMeshHub();
  const baseCfg = createStandardRuleConfig({ paired: params.paired ?? false });
  const config = {
    ...baseCfg,
    okey101: {
      ...baseCfg.okey101,
      totalHands: params.totalHands ?? 1,
    },
  };
  const devices = params.devices ?? ['desktop', 'desktop', 'mobile', 'mobile'];
  const rng = createSeededRng(777);

  const peers: TestPeerHandle[] = [];
  for (let i = 0; i < 4; i++) {
    const matchStore = params.useIndexedDb
      ? new IndexedDbMatchStore({
          dbName: `resilience_${params.roomCode}_p${i}`,
          idbFactory: new IDBFactory(),
        })
      : new MemoryMatchStore();

    const p = await createPeerNode({
      hub,
      roomCode: params.roomCode,
      profile: makeProfile(`player-${i}`, `Oyuncu ${i}`),
      deviceType: devices[i]!,
      isCreator: i === 0,
      config,
      matchStore,
      rng,
      now: params.now,
    });
    peers.push(p);
  }

  for (const p of peers) {
    const res = await p.node.submitCommand({ type: 'set_ready', ready: true });
    expect(res.ok).toBe(true);
  }

  return { hub, peers, config };
}

async function playOneHumanTurn(peers: readonly TestPeerHandle[]): Promise<void> {
  const activeNode = peers.find((p) => p.node.getState() !== null)!.node;
  const st = activeNode.getState()!;
  const m = st.match!;
  if (m.hand.phase === 'hand_over' || m.hand.phase === 'match_over') return;

  const seat = m.hand.currentSeat;
  const owner = peers.find((p) => p.node.getMySeat() === seat);
  if (!owner) return;

  const view = extractOkey101BotView(m, seat);
  const action = chooseOkey101BotAction(view);
  const res = await owner.node.submitCommand({ type: 'game_action', action });
  expect(res.ok).toBe(true);
}

describe('Madde 21a: Aşama 4 Zorunlu Dayanıklılık, Yürütücü Devri, Oylama, Mola ve Devralma Testleri', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T22:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('4 insanlı tam maçı oynar, IndexedDB kaydını 4 cihaza yazar ve sonradan bağlanan 5. cihaza çiftsiz senkronize eder', async () => {
    vi.useRealTimers();
    const { hub, peers } = await setup4PlayerRoom({
      roomCode: 'FULL01',
      totalHands: 1,
      useIndexedDb: true,
    });

    try {
      expect(peers[0]!.node.getState()?.phase).toBe('playing');
      expect(
        peers.filter((p) => p.node.isActiveExecutor()),
      ).toHaveLength(1);

      // Maç bitene kadar hamleleri tüm oyuncular üzerinden gerçek ağla oyna
      let guard = 0;
      while (peers[0]!.node.getState()?.phase !== 'finished' && guard++ < 600) {
        await playOneHumanTurn(peers);
      }

      const finalState = peers[0]!.node.getState()!;
      expect(finalState.phase).toBe('finished');
      expect(finalState.finalMatchRecord).not.toBeNull();
      expect(finalState.finalMatchRecord?.mode).toBe('101');
      expect(finalState.finalMatchRecord?.isBotMatch).toBe(false);

      // Tüm 4 eşin aynı sürüme ve hash'e yakınsadığını doğrula
      const h0 = peers[0]!.node.getCommittedEnvelope()!.stateHash;
      for (const p of peers) {
        expect(p.node.getCommittedEnvelope()!.stateHash).toBe(h0);
      }

      // IndexedDB async kayıtları tamamlandıktan sonra 4 cihazda da aynı tekil maç kaydı olmalı
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 40));
      for (const p of peers) {
        expect(await p.matchStore.countMatches()).toBe(1);
        const rec = await p.matchStore.getMatchRecord(
          finalState.finalMatchRecord!.matchId,
        );
        expect(rec?.mode).toBe('101');
      }

      // 5. cihaz sonradan odaya bağlandığında P2P maç kaydı otomatik senkronize edilmeli (çiftsiz)
      const fifthStore = new IndexedDbMatchStore({
        dbName: 'resilience_FULL01_p5',
        idbFactory: new IDBFactory(),
      });
      const fifth = await createPeerNode({
        hub,
        roomCode: 'FULL01',
        profile: makeProfile('player-5', 'Zeynep'),
        deviceType: 'desktop',
        isCreator: false,
        matchStore: fifthStore,
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(await fifthStore.countMatches()).toBe(1);
      fifth.node.destroy();
    } finally {
      for (const p of peers) p.node.destroy();
    }
  });

  it('yürütücü hamle ortasında (1 eşe kopyaladıktan sonra commit öncesi) düşerse sıradaki PC devralır ve V+1 korunur', async () => {
    const { hub, peers } = await setup4PlayerRoom({
      roomCode: 'MIDMV1',
      devices: ['desktop', 'desktop', 'mobile', 'mobile'],
    });

    try {
      const execPeer = peers[0]!;
      expect(execPeer.node.isActiveExecutor()).toBe(true);
      const versionBefore = execPeer.node.getCommittedEnvelope()!.version;

      // Yürütücünün bir sonraki state_proposal'ı yalnızca 1. eşe (peers[1]) ulaştığında
      // state_commit'i kes ve yürütücüyü anında düşür!
      let proposalSentToP1 = false;
      hub.setMessageInterceptor((from, to, msg) => {
        if (from === execPeer.node.peerId && msg.type === 'state_proposal') {
          if (to === peers[1]!.node.peerId) {
            proposalSentToP1 = true;
            return true;
          }
          return false; // Diğer eşler (p2, p3) proposal'ı hiç almadı!
        }
        if (from === execPeer.node.peerId && msg.type === 'state_commit') {
          // Commit yayınlanamadan yürütücü çöker!
          execPeer.node.destroy();
          return false;
        }
        return true;
      });

      const currentSeat = execPeer.node.getState()!.match!.hand.currentSeat;
      const actor = peers.find((p) => p.node.getMySeat() === currentSeat)!;
      const view = extractOkey101BotView(execPeer.node.getState()!.match!, currentSeat);
      const action = chooseOkey101BotAction(view);

      void actor.node.submitCommand({ type: 'game_action', action });
      hub.setMessageInterceptor(null);
      vi.advanceTimersByTime(200);

      expect(proposalSentToP1).toBe(true);

      // Giriş sırasındaki ilk bağlı masaüstü (peers[1]) yeni yürütücü olmalı!
      expect(peers[1]!.node.isActiveExecutor()).toBe(true);
      expect(peers[2]!.node.isActiveExecutor()).toBe(false);
      expect(peers[3]!.node.isActiveExecutor()).toBe(false);

      // Kopyalanan hamle (V+1) kaybolmamış, tüm kalan 3 cihaz sağlam ve aynı sürüme yakınsamış olmalı
      const newVer = peers[1]!.node.getCommittedEnvelope()!.version;
      expect(newVer).toBeGreaterThanOrEqual(versionBefore + 1);
      expect(
        validateRoomSnapshotIntegrity(peers[1]!.node.getCommittedEnvelope()).ok,
      ).toBe(true);
      expect(peers[2]!.node.getCommittedEnvelope()!.stateHash).toBe(
        peers[1]!.node.getCommittedEnvelope()!.stateHash,
      );
      expect(peers[3]!.node.getCommittedEnvelope()!.stateHash).toBe(
        peers[1]!.node.getCommittedEnvelope()!.stateHash,
      );
      // Yürütücü koptuğu için oyun duraklamış olmalı
      expect(peers[1]!.node.getState()!.phase).toBe('paused');
    } finally {
      for (const p of peers) p.node.destroy();
    }
  });

  it('bağlı başka cihaz varken hiç kopya onayı alınamazsa hamle kesinleşmez', async () => {
    const { hub, peers } = await setup4PlayerRoom({ roomCode: 'NOACK1' });

    try {
      const execPeer = peers[0]!;
      const versionBefore = execPeer.node.getCommittedEnvelope()!.version;

      // Tüm state_ack mesajlarını kes
      hub.setMessageInterceptor((_from, _to, msg) => msg.type !== 'state_ack');

      const currentSeat = execPeer.node.getState()!.match!.hand.currentSeat;
      const actor = peers.find((p) => p.node.getMySeat() === currentSeat)!;
      const view = extractOkey101BotView(execPeer.node.getState()!.match!, currentSeat);
      const action = chooseOkey101BotAction(view);

      const promise = actor.node.submitCommand({ type: 'game_action', action });
      vi.advanceTimersByTime(2500);
      const res = await promise;

      expect(res.ok).toBe(false);
      // Yürütücünün kesinleşmiş sürümü artmamış olmalı!
      expect(execPeer.node.getCommittedEnvelope()!.version).toBe(versionBefore);
    } finally {
      hub.setMessageInterceptor(null);
      for (const p of peers) p.node.destroy();
    }
  });

  it('aynı anda iki kişi düşerse oyun durur, 60 sn sonra botla devam oylanır, dönünce koltuklarını geri alırlar ve maç botlu olmaz', async () => {
    const { hub, peers } = await setup4PlayerRoom({
      roomCode: 'DROP2X',
      totalHands: 1,
    });

    try {
      // Oyuncu 2 ve Oyuncu 3 aynı anda düşer
      const p2Seat = peers[2]!.node.getMySeat()!;
      const p3Seat = peers[3]!.node.getMySeat()!;
      peers[2]!.node.destroy();
      peers[3]!.node.destroy();

      expect(peers[0]!.node.getState()!.phase).toBe('paused');

      // 59 sn'de henüz oylama açılmaz; 60 sn'de her iki koltuk için de açılır
      vi.advanceTimersByTime(59_000);
      expect(peers[0]!.node.getState()!.botContinueVotes[p2Seat]).toBeUndefined();

      vi.advanceTimersByTime(2_000);
      expect(peers[0]!.node.getState()!.botContinueVotes[p2Seat]).toBeDefined();
      expect(peers[0]!.node.getState()!.botContinueVotes[p3Seat]).toBeDefined();

      // Kalan 2 insan (p0 ve p1) çoğunlukla (2/2) her iki koltuk için "Botla devam" oylar
      await peers[0]!.node.submitCommand({
        type: 'vote_bot_continue',
        seat: p2Seat,
        vote: 'yes',
      });
      await peers[1]!.node.submitCommand({
        type: 'vote_bot_continue',
        seat: p2Seat,
        vote: 'yes',
      });
      // p3 hâlâ kopuk olduğu için oyun hâlâ paused
      expect(peers[0]!.node.getState()!.seats[p2Seat].controller).toBe('temp_bot');
      expect(peers[0]!.node.getState()!.seats[p2Seat].activeDisplayName).toContain('Bot');
      expect(peers[0]!.node.getState()!.phase).toBe('paused');

      await peers[0]!.node.submitCommand({
        type: 'vote_bot_continue',
        seat: p3Seat,
        vote: 'yes',
      });
      await peers[1]!.node.submitCommand({
        type: 'vote_bot_continue',
        seat: p3Seat,
        vote: 'yes',
      });

      // Artık her iki kopuk koltuk geçici botta; oyun devam eder ve startedAsBot hâlâ false!
      expect(peers[0]!.node.getState()!.phase).toBe('playing');
      expect(peers[0]!.node.getState()!.seats[p2Seat].startedAsBot).toBe(false);
      expect(peers[0]!.node.getState()!.seats[p3Seat].startedAsBot).toBe(false);

      // Asıl oyuncular (p2 ve p3) geri döner ve koltuklarını bottan otomatik geri alır
      const p2Back = await createPeerNode({
        hub,
        roomCode: 'DROP2X',
        profile: peers[2]!.profile,
        deviceType: 'mobile',
        isCreator: false,
      });
      const p3Back = await createPeerNode({
        hub,
        roomCode: 'DROP2X',
        profile: peers[3]!.profile,
        deviceType: 'mobile',
        isCreator: false,
      });

      expect(p2Back.node.getMySeat()).toBe(p2Seat);
      expect(p3Back.node.getMySeat()).toBe(p3Seat);
      expect(peers[0]!.node.getState()!.seats[p2Seat].controller).toBe('human');
      expect(peers[0]!.node.getState()!.seats[p3Seat].controller).toBe('human');

      p2Back.node.destroy();
      p3Back.node.destroy();
    } finally {
      for (const p of peers) p.node.destroy();
    }
  });

  it('3 kişi düşüp döner ve ardından HERKES düşüp yerel kopyası olan biri linke dönünce oyun kaldığı yerden kurulur', async () => {
    const { hub, peers } = await setup4PlayerRoom({
      roomCode: 'REVIVE',
      devices: ['desktop', 'mobile', 'mobile', 'mobile'],
    });

    try {
      // Birkaç hamle oyna
      await playOneHumanTurn(peers);
      await playOneHumanTurn(peers);
      const savedVersion = peers[0]!.node.getCommittedEnvelope()!.version;

      // 3 kişi (p1, p2, p3) düşer
      peers[1]!.node.destroy();
      peers[2]!.node.destroy();
      peers[3]!.node.destroy();
      expect(peers[0]!.node.getState()!.phase).toBe('paused');

      // 3 kişi geri döner -> oyun kaldığı yerden devam eder
      const p1Ret = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[1]!.profile,
        deviceType: 'mobile',
        isCreator: false,
        snapshotStore: peers[1]!.snapshotStore,
      });
      const p2Ret = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[2]!.profile,
        deviceType: 'mobile',
        isCreator: false,
        snapshotStore: peers[2]!.snapshotStore,
      });
      const p3Ret = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[3]!.profile,
        deviceType: 'mobile',
        isCreator: false,
        snapshotStore: peers[3]!.snapshotStore,
      });

      expect(peers[0]!.node.getState()!.phase).toBe('playing');
      expect(peers[0]!.node.getCommittedEnvelope()!.version).toBeGreaterThanOrEqual(
        savedVersion,
      );

      // Şimdi HERKES (4 kişi birden) düşer!
      const p2Snap = peers[2]!.snapshotStore;
      peers[0]!.node.destroy();
      p1Ret.node.destroy();
      p2Ret.node.destroy();
      p3Ret.node.destroy();

      // Yerel kopyası olan p2 (telefon) tek başına oda linkine dönüp odayı kaldığı yerden kurar!
      const p2SoloRevive = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[2]!.profile,
        deviceType: 'mobile',
        isCreator: false,
        snapshotStore: p2Snap,
      });

      expect(p2SoloRevive.node.getState()).not.toBeNull();
      expect(p2SoloRevive.node.getState()!.phase).toBe('paused');
      expect(p2SoloRevive.node.isActiveExecutor()).toBe(true);
      expect(
        validateRoomSnapshotIntegrity(p2SoloRevive.node.getCommittedEnvelope()).ok,
      ).toBe(true);

      // Diğer 3 kişi de dönünce oyun kaldığı yerden kesintisiz devam eder
      const p0Final = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[0]!.profile,
        deviceType: 'desktop',
        isCreator: false,
      });
      const p1Final = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[1]!.profile,
        deviceType: 'mobile',
        isCreator: false,
      });
      const p3Final = await createPeerNode({
        hub,
        roomCode: 'REVIVE',
        profile: peers[3]!.profile,
        deviceType: 'mobile',
        isCreator: false,
      });

      expect(p2SoloRevive.node.getState()!.phase).toBe('playing');
      expect(p0Final.node.getCommittedEnvelope()!.stateHash).toBe(
        p2SoloRevive.node.getCommittedEnvelope()!.stateHash,
      );

      p2SoloRevive.node.destroy();
      p0Final.node.destroy();
      p1Final.node.destroy();
      p3Final.node.destroy();
    } finally {
      for (const p of peers) p.node.destroy();
    }
  });

  it('ağ bölünmesinde iki yürütücü oluşsa bile birleşince kesinlikle tek yürütücü kalır (split-brain koruması)', async () => {
    const { hub, peers } = await setup4PlayerRoom({
      roomCode: 'SPLIT1',
      devices: ['desktop', 'desktop', 'mobile', 'mobile'],
    });

    try {
      // Ağı ikiye böl: {p0} vs {p1, p2, p3}
      hub.setPartition(
        [peers[0]!.node.peerId],
        [peers[1]!.node.peerId, peers[2]!.node.peerId, peers[3]!.node.peerId],
      );
      vi.advanceTimersByTime(200);

      // Bölünme sırasında p0 hâlâ kendini yürütücü sanarken {p1, p2, p3} p1'i epoch+1 ile yürütücü seçti!
      expect(peers[0]!.node.isActiveExecutor()).toBe(true);
      expect(peers[1]!.node.isActiveExecutor()).toBe(true);
      expect(peers[1]!.node.getCurrentEpoch()).toBeGreaterThan(
        peers[0]!.node.getCurrentEpoch(),
      );

      // Ağ bölünmesi iyileşir -> anında tek yürütücüye inilir ve tüm eşler yakınsar!
      hub.healPartition();
      vi.advanceTimersByTime(200);

      const executors = peers.filter((p) => p.node.isActiveExecutor());
      expect(executors).toHaveLength(1);
      // Daha yüksek epoch'lu p1 yetkili kalır, p0 geri çekilir
      expect(executors[0]!.profile.playerId).toBe('player-1');

      const hash = executors[0]!.node.getCommittedEnvelope()!.stateHash;
      for (const p of peers) {
        expect(p.node.getCommittedEnvelope()!.stateHash).toBe(hash);
      }
    } finally {
      for (const p of peers) p.node.destroy();
    }
  });

  it('canlı ağda bozuk kopyayı sağlam eşten yeniler; tüm kopyalar bozuksa el önceki puanlarla yeniden dağıtılır', async () => {
    const { peers } = await setup4PlayerRoom({
      roomCode: 'CORR01',
      totalHands: 2,
    });

    try {
      // 1) Tek bir eşin yerel kopyasını boz ve uzlaştırma tetikle -> sağlam kopyayla yenilenmeli
      const healthyHash = peers[0]!.node.getCommittedEnvelope()!.stateHash;
      const tampered = {
        ...peers[2]!.node.getCommittedEnvelope()!,
        stateHash: 'b'.repeat(64),
      };
      peers[2]!.snapshotStore.save('CORR01', tampered);
      peers[2]!.node.triggerReconciliation();
      expect(peers[2]!.node.getCommittedEnvelope()!.stateHash).toBe(healthyHash);

      // 2) Tüm eşlerin kopyası 106 taş sayımı açısından bozulursa: el yeniden dağıtılır, önceki puanlar korunur
      const origState = peers[0]!.node.getState()!;
      const corruptedAllState = {
        ...origState,
        match: {
          ...origState.match!,
          scores: [-101, 40, 60, 80] as [number, number, number, number],
          completedHands: [
            {
              handNumber: 1,
              finishKind: 'normal' as const,
              winnerSeat: 0 as const,
              scoresBySeat: [-101, 40, 60, 80] as [number, number, number, number],
              penalties: [],
            },
          ],
          hand: {
            ...origState.match!.hand,
            handNumber: 2,
            drawPile: origState.match!.hand.drawPile.slice(2), // 104 taş -> BOZUK!
          },
        },
      };
      const allBrokenEnv = createReplicatedEnvelope({
        roomCode: 'CORR01',
        epoch: 1,
        version: 99,
        executorPlayerId: 'player-0',
        roomState: corruptedAllState,
      });

      for (const p of peers) {
        p.snapshotStore.save('CORR01', allBrokenEnv);
      }
      // Tüm eşler bozuk kopyayı yükleyip uzlaştırınca yürütücü eli yeniden dağıtır
      for (const p of peers) {
        p.node.triggerReconciliation();
      }

      const recovered = peers[0]!.node.getCommittedEnvelope()!;
      expect(validateRoomSnapshotIntegrity(recovered).ok).toBe(true);
      expect(recovered.roomState.match!.scores).toEqual([-101, 40, 60, 80]);
      expect(recovered.roomState.match!.hand.handNumber).toBe(2);
      for (const p of peers) {
        expect(p.node.getCommittedEnvelope()!.stateHash).toBe(recovered.stateHash);
      }
    } finally {
      for (const p of peers) p.node.destroy();
    }
  });

  it('mola kuralları: 4 insanda en az 2 istek gerekir, herkes hazır deyince erken biter, tekrar istenebilir; 1 insanda tek istek yeter', async () => {
    const { peers } = await setup4PlayerRoom({ roomCode: 'MOLA01' });

    try {
      // 1. istek mola başlatmaz
      await peers[0]!.node.submitCommand({ type: 'request_mola' });
      expect(peers[0]!.node.getState()!.mola.active).toBe(false);
      expect(peers[0]!.node.getState()!.phase).toBe('playing');

      // 2. istek 1 dk mola başlatır
      await peers[1]!.node.submitCommand({ type: 'request_mola' });
      expect(peers[0]!.node.getState()!.mola.active).toBe(true);
      expect(peers[0]!.node.getState()!.phase).toBe('paused');

      // Herkes "Hazır" deyince erken biter
      for (const p of peers) {
        await p.node.submitCommand({ type: 'ready_from_mola' });
      }
      expect(peers[0]!.node.getState()!.mola.active).toBe(false);
      expect(peers[0]!.node.getState()!.phase).toBe('playing');

      // Tekrar mola istenebilir ve 60 sn dolunca otomatik biter
      await peers[2]!.node.submitCommand({ type: 'request_mola' });
      await peers[3]!.node.submitCommand({ type: 'request_mola' });
      expect(peers[0]!.node.getState()!.mola.active).toBe(true);

      vi.advanceTimersByTime(61_000);
      expect(peers[0]!.node.getState()!.mola.active).toBe(false);
      expect(peers[0]!.node.getState()!.phase).toBe('playing');
    } finally {
      for (const p of peers) p.node.destroy();
    }

    // Tek insan + 3 bot odasında tek kişinin isteği mola için yeterlidir
    const soloHub = new InMemoryMeshHub();
    const solo = await createPeerNode({
      hub: soloHub,
      roomCode: 'MOLA1P',
      profile: makeProfile('solo-1', 'Tek Kişi'),
      deviceType: 'desktop',
      isCreator: true,
    });
    try {
      await solo.node.submitCommand({ type: 'set_ready', ready: true });
      await solo.node.submitCommand({ type: 'request_mola' });
      expect(solo.node.getState()!.mola.active).toBe(true);
      expect(solo.node.getState()!.phase).toBe('paused');
    } finally {
      solo.node.destroy();
    }
  });

  it('koltuk devralma (Madde 21 & 28): masa dolu, 2. koltuk engeli, (a) puanı devral, (b) devralma, eşli takım ve bot koltuğu istatistik dışı', async () => {
    const { hub, peers } = await setup4PlayerRoom({
      roomCode: 'TAKE01',
      paired: true,
      totalHands: 1,
    });

    try {
      // 1) Tüm 4 koltuk dolu iken yeni gelen "masa dolu" görür
      const newcomer = await createPeerNode({
        hub,
        roomCode: 'TAKE01',
        profile: makeProfile('new-A', 'Yeni Oyuncu A'),
        deviceType: 'desktop',
        isCreator: false,
      });
      expect(newcomer.node.isRoomFull()).toBe(true);

      // 2) Maçta zaten oturan biri ikinci bir koltuk isteyemez
      const p3Seat = peers[3]!.node.getMySeat()!;
      peers[3]!.node.destroy();
      const dupSeatRes = await peers[0]!.node.submitCommand({
        type: 'request_takeover',
        seat: p3Seat,
        displayName: 'Oyuncu 0',
        peerId: peers[0]!.node.peerId,
      });
      expect(dupSeatRes.ok).toBe(false);

      // 3) Yeni Oyuncu A, kopan p3 koltuğunu ister -> çoğunluk (2/3) onaylar -> (a) Puanı devral seçer
      expect(newcomer.node.isRoomFull()).toBe(false);
      await newcomer.node.submitCommand({
        type: 'request_takeover',
        seat: p3Seat,
        displayName: newcomer.profile.displayName,
        peerId: newcomer.node.peerId,
      });
      const reqId = peers[0]!.node.getState()!.takeoverRequests[0]!.requestId;

      await peers[0]!.node.submitCommand({
        type: 'vote_takeover',
        requestId: reqId,
        approve: true,
      });
      // 1/3 henüz çoğunluk değil
      expect(peers[0]!.node.getState()!.takeoverRequests[0]!.status).toBe('voting');

      await peers[1]!.node.submitCommand({
        type: 'vote_takeover',
        requestId: reqId,
        approve: true,
      });
      // 2/3 çoğunluk -> puan seçimi aşamasına geçti
      expect(peers[0]!.node.getState()!.takeoverRequests[0]!.status).toBe(
        'awaiting_credit_choice',
      );

      await newcomer.node.submitCommand({
        type: 'complete_takeover',
        requestId: reqId,
        creditMode: 'take_score',
      });

      const seatAfterA = peers[0]!.node.getState()!.seats[p3Seat];
      expect(seatAfterA.activePlayerId).toBe('new-A');
      expect(seatAfterA.creditedPlayerId).toBe('new-A');
      expect(seatAfterA.startedAsBot).toBe(false);
      expect(peers[0]!.node.getState()!.match!.seatPlayerIds[p3Seat]).toBe('new-A');
      expect(peers[0]!.node.getState()!.phase).toBe('playing');

      // Seçim oturduktan sonra değiştirilemez
      const retryChoice = await newcomer.node.submitCommand({
        type: 'complete_takeover',
        requestId: reqId,
        creditMode: 'keep_original',
      });
      expect(retryChoice.ok).toBe(false);

      // Asıl oyuncu (p3) geri dönse bile artık başkasının oturduğu koltuğu geri alamaz!
      const p3Returned = await createPeerNode({
        hub,
        roomCode: 'TAKE01',
        profile: peers[3]!.profile,
        deviceType: 'mobile',
        isCreator: false,
      });
      expect(p3Returned.node.getMySeat()).toBeNull();
      expect(peers[0]!.node.getState()!.seats[p3Seat].activePlayerId).toBe('new-A');

      // 4) Şimdi p2 kopar ve Yeni Oyuncu B (b) "Devralma (yalnızca oyna)" seçer
      const p2Seat = peers[2]!.node.getMySeat()!;
      peers[2]!.node.destroy();
      const newcomerB = await createPeerNode({
        hub,
        roomCode: 'TAKE01',
        profile: makeProfile('new-B', 'Yeni Oyuncu B'),
        deviceType: 'desktop',
        isCreator: false,
      });
      await newcomerB.node.submitCommand({
        type: 'request_takeover',
        seat: p2Seat,
        displayName: newcomerB.profile.displayName,
        peerId: newcomerB.node.peerId,
      });
      const reqIdB = peers[0]!.node.getState()!.takeoverRequests[0]!.requestId;
      await peers[0]!.node.submitCommand({
        type: 'vote_takeover',
        requestId: reqIdB,
        approve: true,
      });
      await peers[1]!.node.submitCommand({
        type: 'vote_takeover',
        requestId: reqIdB,
        approve: true,
      });
      await newcomerB.node.submitCommand({
        type: 'complete_takeover',
        requestId: reqIdB,
        creditMode: 'keep_original',
      });

      const seatAfterB = peers[0]!.node.getState()!.seats[p2Seat];
      expect(seatAfterB.activePlayerId).toBe('new-B');
      // (b) seçeneğinde sonuç ayrılan oyuncuya (player-2) yazılır!
      expect(seatAfterB.creditedPlayerId).toBe('player-2');
      expect(seatAfterB.startedAsBot).toBe(false);

      // Maçı bitirip eşli takım sonuçlarının (a)'da yeni ikiliye, (b)'de eski ikiliye yazıldığını doğrula
      const livePeers = [peers[0]!, peers[1]!, newcomerB, newcomer];
      let guard = 0;
      while (peers[0]!.node.getState()!.phase !== 'finished' && guard++ < 600) {
        await playOneHumanTurn(livePeers);
      }

      const rec = peers[0]!.node.getState()!.finalMatchRecord!;
      expect(rec.isBotMatch).toBe(false);
      expect(rec.paired).toBe(true);
      const team02 = rec.teams!.find((t) => t.seats[0] === 0 && t.seats[1] === 2)!;
      const team13 = rec.teams!.find((t) => t.seats[0] === 1 && t.seats[1] === 3)!;
      // 0-2 takımı (b) yüzünden eski ikili (player-0 + player-2)
      expect([...team02.playerIds].sort()).toEqual(['player-0', 'player-2']);
      // 1-3 takımı (a) yüzünden yeni ikili (new-A + player-1)
      expect([...team13.playerIds].sort()).toEqual(['new-A', 'player-1']);

      newcomer.node.destroy();
      newcomerB.node.destroy();
      p3Returned.node.destroy();
    } finally {
      for (const p of peers) p.node.destroy();
    }

    // 5) Baştan bot olan koltuğa sonradan oturan oynar ancak istatistiğine yazılmaz (excludeFromStats: true)
    const botHub = new InMemoryMeshHub();
    const host = await createPeerNode({
      hub: botHub,
      roomCode: 'BOTTK1',
      profile: makeProfile('human-host', 'Host'),
      deviceType: 'desktop',
      isCreator: true,
    });
    try {
      await host.node.submitCommand({ type: 'set_ready', ready: true });
      const lateJoiner = await createPeerNode({
        hub: botHub,
        roomCode: 'BOTTK1',
        profile: makeProfile('late-human', 'Sonradan Gelen'),
        deviceType: 'desktop',
        isCreator: false,
      });
      await lateJoiner.node.submitCommand({
        type: 'request_takeover',
        seat: 1,
        displayName: 'Sonradan Gelen',
        peerId: lateJoiner.node.peerId,
      });
      const reqId = host.node.getState()!.takeoverRequests[0]!.requestId;
      await host.node.submitCommand({
        type: 'vote_takeover',
        requestId: reqId,
        approve: true,
      });

      const botSeat = host.node.getState()!.seats[1];
      expect(botSeat.controller).toBe('human');
      expect(botSeat.activePlayerId).toBe('late-human');
      expect(botSeat.startedAsBot).toBe(true);
      expect(botSeat.excludeFromStats).toBe(true);
      lateJoiner.node.destroy();
    } finally {
      host.node.destroy();
    }
  });

  it('Öncelik 1 güvenlik ve dayanıklılık: enableMatchArchiveSync=false izolasyonu, zincirleme yürütücü düşmesi ve eski state_proposal koruması', async () => {
    // 1) enableMatchArchiveSync: false iken karşı eş match_sync mesajı gönderse de depo kirlenmez/sızdırmaz
    const isoHub = new InMemoryMeshHub();
    const cloudStore = new MemoryMatchStore();
    const peerStore = new MemoryMatchStore();
    const cfg = createStandardRuleConfig({ ranked: true });
    const dummyParticipants: [
      MatchParticipantInput,
      MatchParticipantInput,
      MatchParticipantInput,
      MatchParticipantInput,
    ] = [
      { seat: 0, creditedPlayerId: 'a', creditedDisplayName: 'A', isBot: false, startedAsBot: false, excludeFromStats: false },
      { seat: 1, creditedPlayerId: 'b', creditedDisplayName: 'B', isBot: false, startedAsBot: false, excludeFromStats: false },
      { seat: 2, creditedPlayerId: 'c', creditedDisplayName: 'C', isBot: false, startedAsBot: false, excludeFromStats: false },
      { seat: 3, creditedPlayerId: 'd', creditedDisplayName: 'D', isBot: false, startedAsBot: false, excludeFromStats: false },
    ];
    const cloudMatch = buildMatchRecord({
      matchId: 'cloud-only-1',
      playedAt: '2026-12-28T10:00:00.000Z',
      config: cfg,
      participants: dummyParticipants,
      totalScores: [-101, 50, 80, 120],
      hands: [{ handNumber: 1, finishKind: 'normal', winnerSeat: 0, scoresBySeat: [-101, 50, 80, 120], penalties: [] }],
    });
    const peerMatch = buildMatchRecord({
      matchId: 'p2p-foreign-1',
      playedAt: '2026-12-28T11:00:00.000Z',
      config: cfg,
      participants: dummyParticipants,
      totalScores: [-101, 60, 70, 90],
      hands: [{ handNumber: 1, finishKind: 'normal', winnerSeat: 0, scoresBySeat: [-101, 60, 70, 90], penalties: [] }],
    });
    await cloudStore.saveMatchRecord(cloudMatch);
    await peerStore.saveMatchRecord(peerMatch);

    const cloudNode = new RoomNode({
      roomCode: 'ISO001',
      profile: makeProfile('cloud-u', 'Bulut'),
      isCreator: true,
      transport: isoHub.createTransport('ISO001', 0),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: cloudStore,
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
      enableMatchArchiveSync: false,
      electionGraceMs: 50,
    });
    const peerNode = new RoomNode({
      roomCode: 'ISO001',
      profile: makeProfile('p2p-u', 'P2P'),
      isCreator: false,
      transport: isoHub.createTransport('ISO001', 1),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: peerStore,
      providerUrl: null,
      enableMatchArchiveSync: true,
      electionGraceMs: 50,
    });
    try {
      await cloudNode.start();
      await peerNode.start();
      await vi.advanceTimersByTimeAsync(100);
      // Bulut deposuna yabancı P2P maçı girmemeli ve bulut maçı P2P'ye sızmamalı
      expect(await cloudStore.getAllMatchIds()).toEqual(['cloud-only-1']);
      expect(await peerStore.getAllMatchIds()).toEqual(['p2p-foreign-1']);

      // Karışık odada (Bulut + P2P) maç başladığında ranked otomatik false olur
      await cloudNode.submitCommand({ type: 'set_ready', ready: true });
      await peerNode.submitCommand({ type: 'set_ready', ready: true });
      expect(cloudNode.getState()?.match?.config.okey101.ranked).toBe(false);
    } finally {
      cloudNode.destroy();
      peerNode.destroy();
    }

    // 2) Zincirleme yürütücü düşmesi: A (yürütücü) düşer, B seçimi tamamlamadan düşer -> C kilitlenmeden yürütücü olur!
    const chainHub = new InMemoryMeshHub();
    const pA = await createPeerNode({
      hub: chainHub,
      roomCode: 'CHAIN1',
      profile: makeProfile('chain-a', 'A'),
      deviceType: 'desktop',
      isCreator: true,
    });
    const pB = await createPeerNode({
      hub: chainHub,
      roomCode: 'CHAIN1',
      profile: makeProfile('chain-b', 'B'),
      deviceType: 'desktop',
      isCreator: false,
    });
    const pC = await createPeerNode({
      hub: chainHub,
      roomCode: 'CHAIN1',
      profile: makeProfile('chain-c', 'C'),
      deviceType: 'mobile',
      isCreator: false,
    });
    try {
      // B'nin seçim tamamlanmasını geciktirmek için executor_claim sonrası B'yi hemen düşür
      chainHub.setMessageInterceptor((_from, _to, msg) => {
        if (msg.type === 'executor_claim') return false;
        return true;
      });
      pA.node.destroy();
      // B henüz seçim commit edemeden B de düşüyor!
      pB.node.destroy();
      chainHub.setMessageInterceptor(null);
      await vi.advanceTimersByTimeAsync(150);

      expect(pC.node.isActiveExecutor()).toBe(true);
      expect(pC.node.getState()?.executorPlayerId).toBe('chain-c');
    } finally {
      pC.node.destroy();
    }

    // 3) Aynı epoch içinde geciken eski state_proposal yerel snapshotStore'u geriye çekmez
    const staleHub = new InMemoryMeshHub();
    const sHost = await createPeerNode({
      hub: staleHub,
      roomCode: 'STALE1',
      profile: makeProfile('st-host', 'Host'),
      deviceType: 'desktop',
      isCreator: true,
    });
    const sGuestStore = new MemoryRoomSnapshotStore();
    const sGuestTransport = staleHub.createTransport('STALE1', 1);
    const sGuest = new RoomNode({
      roomCode: 'STALE1',
      profile: makeProfile('st-guest', 'Guest'),
      isCreator: false,
      deviceType: 'mobile',
      transport: sGuestTransport,
      snapshotStore: sGuestStore,
      matchStore: new MemoryMatchStore(),
      electionGraceMs: 50,
    });
    try {
      await sGuest.start();
      await vi.advanceTimersByTimeAsync(50);
      const oldEnvelope = structuredClone(sGuest.getCommittedEnvelope()!);
      await sGuest.submitCommand({ type: 'change_seat', targetSeat: 2 });
      const newerVersion = sGuest.getCommittedEnvelope()!.version;
      expect(newerVersion).toBeGreaterThan(oldEnvelope.version);

      // Eski sürüm proposal tekrar gelirse yoksayılmalı
      sGuestTransport._receive(sHost.node.peerId, {
        type: 'state_proposal',
        envelope: oldEnvelope,
      });
      expect(sGuestStore.load('STALE1')?.version).toBe(newerVersion);
    } finally {
      sHost.node.destroy();
      sGuest.destroy();
    }

    // 4) Koltuk devralmada providerUrl doğru aktarılır (P2P devralınca oda artık tek bulut sayılmaz)
    const tkHub = new InMemoryMeshHub();
    const cloudA = new RoomNode({
      roomCode: 'TKPRV1',
      profile: makeProfile('c-a', 'BulutA'),
      isCreator: true,
      deviceType: 'desktop',
      transport: tkHub.createTransport('TKPRV1', 0),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
      enableMatchArchiveSync: false,
      electionGraceMs: 50,
    });
    const cloudB = new RoomNode({
      roomCode: 'TKPRV1',
      profile: makeProfile('c-b', 'BulutB'),
      isCreator: false,
      deviceType: 'desktop',
      transport: tkHub.createTransport('TKPRV1', 1),
      snapshotStore: new MemoryRoomSnapshotStore(),
      matchStore: new MemoryMatchStore(),
      providerUrl: 'https://colokey101-api.velitegin.workers.dev',
      enableMatchArchiveSync: false,
      electionGraceMs: 50,
    });
    try {
      await cloudA.start();
      await cloudB.start();
      await vi.advanceTimersByTimeAsync(30);
      await cloudA.submitCommand({ type: 'set_ready', ready: true });
      await cloudB.submitCommand({ type: 'set_ready', ready: true });
      expect(getRoomUniformCloudProvider(cloudA.getState()!)).toBe(
        'https://colokey101-api.velitegin.workers.dev',
      );

      // cloudB kopar, yerine P2P misafir (providerUrl: null) devralır
      cloudB.destroy();
      await vi.advanceTimersByTimeAsync(50);

      const p2pNew = new RoomNode({
        roomCode: 'TKPRV1',
        profile: makeProfile('p2p-new', 'P2PMisafir'),
        isCreator: false,
        deviceType: 'mobile',
        transport: tkHub.createTransport('TKPRV1', 2),
        snapshotStore: new MemoryRoomSnapshotStore(),
        matchStore: new MemoryMatchStore(),
        providerUrl: null,
        enableMatchArchiveSync: false,
        electionGraceMs: 50,
      });
      await p2pNew.start();
      await vi.advanceTimersByTimeAsync(30);

      await p2pNew.submitCommand({
        type: 'request_takeover',
        seat: 1,
        displayName: 'P2PMisafir',
        peerId: p2pNew.peerId,
        providerUrl: null,
      });
      const reqId = cloudA.getState()!.takeoverRequests[0]!.requestId;
      await cloudA.submitCommand({
        type: 'vote_takeover',
        requestId: reqId,
        approve: true,
      });
      await p2pNew.submitCommand({
        type: 'complete_takeover',
        requestId: reqId,
        creditMode: 'take_score',
      });

      expect(cloudA.getState()!.seats[1].providerUrl).toBeNull();
      expect(getRoomUniformCloudProvider(cloudA.getState()!)).toBeNull();
      p2pNew.destroy();
    } finally {
      cloudA.destroy();
    }
  });
});

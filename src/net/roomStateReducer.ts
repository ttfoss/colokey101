import { BotCharacter, shuffleBotCharacters } from '../config/bots';
import { RuleConfig } from '../config/ruleConfig';
import { sha256Hex } from '../core/hash';
import { Rng } from '../core/types';
import { buildMatchRecord } from '../match/scoring';
import { MatchParticipantInput, MatchRecord, SEATS, SeatIndex } from '../match/types';
import {
  applyOkey101Action,
  createOkey101Match,
  updateOkey101SeatPlayerId,
} from '../modes/okey-101';
import { generateUuid } from '../storage/profileStore';
import {
  MediaBroadcastState,
  RoomCommand,
  RoomState,
  SeatSlotState,
  TakeoverRequest,
} from './types';

export function createEmptySeat(seat: SeatIndex): SeatSlotState {
  return {
    seat,
    controller: 'empty',
    activePlayerId: null,
    activeDisplayName: `Boş Koltuk ${seat + 1}`,
    startedAsBot: false,
    originalPlayerId: null,
    originalDisplayName: null,
    creditedPlayerId: `empty-${seat}`,
    creditedDisplayName: `Boş Koltuk ${seat + 1}`,
    excludeFromStats: true,
    connected: false,
    disconnectedAtMs: null,
    ready: false,
  };
}

export function createHumanSeat(
  seat: SeatIndex,
  playerId: string,
  displayName: string,
  providerUrl?: string | null,
): SeatSlotState {
  return {
    seat,
    controller: 'human',
    activePlayerId: playerId,
    activeDisplayName: displayName,
    startedAsBot: false,
    originalPlayerId: playerId,
    originalDisplayName: displayName,
    creditedPlayerId: playerId,
    creditedDisplayName: displayName,
    excludeFromStats: false,
    connected: true,
    disconnectedAtMs: null,
    ready: false,
    ...(providerUrl !== undefined ? { providerUrl } : {}),
  };
}

/**
 * Odadaki tüm insan koltukları aynı bulut sağlayıcısındaysa o URL'yi döndürür;
 * P2P (hesapsız) veya farklı sağlayıcıdan oyuncu varsa null (karışık/sıralamasız oda) döner.
 */
export function getRoomUniformCloudProvider(state: RoomState): string | null {
  const humanSeats = state.seats.filter(
    (s) => s.controller === 'human' || s.controller === 'temp_bot',
  );
  if (humanSeats.length === 0) return null;
  const firstUrl = humanSeats[0]?.providerUrl?.trim() ?? '';
  if (!firstUrl) return null;
  for (const s of humanSeats) {
    if ((s.providerUrl?.trim() ?? '') !== firstUrl) return null;
  }
  return firstUrl;
}

/**
 * Aynı odada aynı görünen ada sahip P2P oyuncuları varsa `Ad-3b2x` biçiminde ayırt eder.
 */
export function formatRoomSeatDisplayName(
  seat: SeatSlotState,
  allSeats: readonly SeatSlotState[],
): string {
  const baseName = seat.activeDisplayName;
  if (seat.controller !== 'human' || !seat.activePlayerId) return baseName;
  const norm = baseName.trim().toLocaleLowerCase('tr-TR');
  const duplicates = allSeats.filter(
    (s) =>
      s.controller === 'human' &&
      s.activePlayerId !== null &&
      s.activeDisplayName.trim().toLocaleLowerCase('tr-TR') === norm,
  );
  if (duplicates.length <= 1) return baseName;
  const shortHash = sha256Hex(seat.activePlayerId).slice(0, 4);
  return shortHash ? `${baseName}-${shortHash}` : baseName;
}

/**
 * Canlı senkron medya yayınında geçen süreyi hesaba katarak o anki hedef saniyeyi döndürür.
 * Alıcı tarafın `receivedAtMs` yerel zaman damgası varsa onu kullanarak iki cihaz arasındaki
 * sistem saati farklarından tamamen bağımsız çalışır.
 */
export function computeEffectiveMediaPosition(
  state: MediaBroadcastState,
  nowMs: number,
): number {
  if (state.playbackState === 'playing') {
    const refTimeMs =
      typeof state.receivedAtMs === 'number' && Number.isFinite(state.receivedAtMs)
        ? state.receivedAtMs
        : state.updatedAtMs;
    const elapsedSec = Math.max(0, (nowMs - refTimeMs) / 1000);
    return Math.max(0, state.positionSec + elapsedSec);
  }
  return Math.max(0, state.positionSec);
}

export function createBotSeat(seat: SeatIndex, bot: BotCharacter): SeatSlotState {
  return {
    seat,
    controller: 'bot',
    activePlayerId: null,
    activeDisplayName: bot.displayName,
    startedAsBot: true,
    originalPlayerId: null,
    originalDisplayName: null,
    creditedPlayerId: bot.playerId,
    creditedDisplayName: bot.displayName,
    excludeFromStats: false,
    connected: true,
    disconnectedAtMs: null,
    ready: true,
  };
}

export function getConnectedSeatedHumans(state: RoomState): SeatSlotState[] {
  return state.seats.filter(
    (s) => s.controller === 'human' && s.connected && s.activePlayerId !== null,
  );
}

export function getDisconnectedHumanSeats(state: RoomState): SeatSlotState[] {
  return state.seats.filter((s) => s.controller === 'human' && !s.connected);
}

export function hasBlockingPause(state: RoomState): boolean {
  if (state.mola.active) return true;
  if (getDisconnectedHumanSeats(state).length > 0) return true;
  return false;
}

export function majorityReached(votesCount: number, eligibleCount: number): boolean {
  if (eligibleCount <= 0) return false;
  return votesCount > eligibleCount / 2;
}

export function buildCanonicalMatchRecord(
  state: RoomState,
  nowMs: number,
): MatchRecord | null {
  if (!state.match || state.match.status !== 'finished') return null;
  const participants = SEATS.map((seat): MatchParticipantInput => {
    const slot = state.seats[seat];
    return {
      seat,
      creditedPlayerId: slot.creditedPlayerId,
      creditedDisplayName: slot.creditedDisplayName,
      isBot: slot.controller === 'bot',
      startedAsBot: slot.startedAsBot,
      excludeFromStats: slot.excludeFromStats,
    };
  }) as [
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
  ];

  return buildMatchRecord({
    matchId: state.match.matchId,
    playedAt: new Date(nowMs).toISOString(),
    config: state.match.config,
    participants,
    totalScores: state.match.scores,
    hands: state.match.completedHands,
  });
}

export interface RoomCommandContext {
  readonly nowMs: number;
  readonly rng: Rng;
  readonly molaDurationMs: number;
  readonly executorProviderUrl?: string | null;
}

export type RoomCommandReducerResult =
  | { readonly ok: true; readonly nextState: RoomState | null }
  | {
      readonly ok: false;
      readonly error: string;
      readonly reverted?: boolean;
      readonly nextState?: RoomState;
    };

/**
 * Oda komutlarını yan etkisiz (saf) biçimde RoomState üzerine uygular.
 * RoomNode yürütücüsü tarafından çağrılır ve doğrudan birim test edilebilir.
 */
export function applyRoomCommandPure(
  st: RoomState,
  actorPlayerId: string,
  cmd: RoomCommand,
  ctx: RoomCommandContext,
): RoomCommandReducerResult {
  const { nowMs, rng, molaDurationMs, executorProviderUrl } = ctx;

  // Giriş sırası kaydını koru
  const ensureJoinOrder = (
    state: RoomState,
    playerId: string,
  ): RoomState => {
    if (state.playerJoinOrder[playerId] !== undefined) return state;
    return {
      ...state,
      playerJoinOrder: {
        ...state.playerJoinOrder,
        [playerId]: state.nextJoinSeq,
      },
      nextJoinSeq: state.nextJoinSeq + 1,
    };
  };

  switch (cmd.type) {
    case 'join_room': {
      const withOrder = ensureJoinOrder(st, actorPlayerId);
      // Zaten oturuyorsa adını/bağlantısını güncelle
      const existingIdx = withOrder.seats.findIndex(
        (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
      );
      if (existingIdx !== -1) {
        const nextSeats = withOrder.seats.map((s, i) =>
          i === existingIdx
            ? {
                ...s,
                activeDisplayName: cmd.displayName,
                originalDisplayName:
                  s.originalPlayerId === actorPlayerId
                    ? cmd.displayName
                    : s.originalDisplayName,
                creditedDisplayName:
                  s.creditedPlayerId === actorPlayerId
                    ? cmd.displayName
                    : s.creditedDisplayName,
                connected: true,
                disconnectedAtMs: null,
                ...(cmd.providerUrl !== undefined
                  ? { providerUrl: cmd.providerUrl }
                  : {}),
              }
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
        return {
          ok: true,
          nextState: {
            ...withOrder,
            seats: nextSeats,
          },
        };
      }

      if (withOrder.phase !== 'lobby') {
        // Kopmuş/geçici botlu kendi koltuğuna dönüyorsa
        const ownSeat = withOrder.seats.find(
          (s) =>
            s.originalPlayerId === actorPlayerId &&
            ((s.controller === 'human' && !s.connected) ||
              s.controller === 'temp_bot'),
        );
        if (ownSeat) {
          return applyRoomCommandPure(
            withOrder,
            actorPlayerId,
            {
              type: 'presence_back',
              displayName: cmd.displayName,
            },
            ctx,
          );
        }
        return { ok: false, error: 'Oyun devam ediyor; koltuk devralma isteği gönderin.' };
      }

      const emptyIdx = withOrder.seats.findIndex((s) => s.controller === 'empty');
      if (emptyIdx === -1) {
        return { ok: false, error: 'Masa dolu.' };
      }

      const nextSeats = withOrder.seats.map((s, i) =>
        i === emptyIdx
          ? createHumanSeat(
              s.seat,
              actorPlayerId,
              cmd.displayName,
              cmd.providerUrl,
            )
          : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      return {
        ok: true,
        nextState: {
          ...withOrder,
          seats: nextSeats,
        },
      };
    }

    case 'leave_room': {
      const seatIdx = st.seats.findIndex(
        (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
      );
      if (seatIdx === -1) return { ok: true, nextState: null };

      if (st.phase === 'lobby') {
        const nextSeats = st.seats.map((s, i) =>
          i === seatIdx ? createEmptySeat(s.seat) : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
        return { ok: true, nextState: { ...st, seats: nextSeats } };
      }

      if (st.phase === 'playing' || st.phase === 'paused') {
        const seat = st.seats[seatIdx]!;
        const nextSeats = st.seats.map((s, i) =>
          i === seatIdx
            ? { ...s, connected: false, disconnectedAtMs: nowMs }
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
        return {
          ok: true,
          nextState: {
            ...st,
            seats: nextSeats,
            phase: 'paused',
            lastNotice: `${seat.activeDisplayName} masadan ayrıldı; oyun durdu.`,
          },
        };
      }
      return { ok: true, nextState: null };
    }

    case 'change_seat': {
      if (st.phase !== 'lobby') {
        return { ok: false, error: 'Oyun başladıktan sonra koltuk değiştirilemez.' };
      }
      const currentIdx = st.seats.findIndex(
        (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
      );
      if (currentIdx === -1) {
        return { ok: false, error: 'Önce masaya oturmalısınız.' };
      }
      if (st.seats[cmd.targetSeat].controller !== 'empty') {
        return { ok: false, error: 'Hedef koltuk dolu.' };
      }
      const mine = st.seats[currentIdx]!;
      const nextSeats = st.seats.map((s) => {
        if (s.seat === currentIdx) return createEmptySeat(s.seat);
        if (s.seat === cmd.targetSeat) {
          return {
            ...createHumanSeat(
              cmd.targetSeat,
              actorPlayerId,
              mine.activeDisplayName,
              mine.providerUrl,
            ),
            ready: false,
          };
        }
        return s;
      }) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      return { ok: true, nextState: { ...st, seats: nextSeats } };
    }

    case 'update_config': {
      if (st.phase !== 'lobby') {
        return { ok: false, error: 'Oyun başladı; kurallar kilitli.' };
      }
      if (actorPlayerId !== st.creatorPlayerId) {
        return { ok: false, error: 'Kuralları yalnızca odayı kuran değiştirebilir.' };
      }
      // Kurallar değişince tüm oyuncuların hazır durumu sıfırlanır
      const nextSeats = st.seats.map((s) =>
        s.controller === 'human' ? { ...s, ready: false } : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      return {
        ok: true,
        nextState: {
          ...st,
          config: cmd.config,
          seats: nextSeats,
        },
      };
    }

    case 'set_ready': {
      if (st.phase !== 'lobby') {
        return { ok: false, error: 'Oyun zaten başladı.' };
      }
      const idx = st.seats.findIndex(
        (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
      );
      if (idx === -1) {
        return { ok: false, error: 'Koltukta değilsiniz.' };
      }

      const updatedSeats = st.seats.map((s, i) =>
        i === idx ? { ...s, ready: cmd.ready } : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      const seatedHumans = updatedSeats.filter((s) => s.controller === 'human');
      const allReady =
        seatedHumans.length >= 1 && seatedHumans.every((s) => s.ready);

      if (!allReady) {
        return {
          ok: true,
          nextState: {
            ...st,
            seats: updatedSeats,
          },
        };
      }

      // Herkes hazır: boş koltuklara 3 özel bot karakterini rastgele sırayla oturt
      const shuffledBots = shuffleBotCharacters(rng);
      let botCursor = 0;
      const finalSeats = updatedSeats.map((s) =>
        s.controller === 'empty'
          ? createBotSeat(
              s.seat,
              shuffledBots[botCursor++ % shuffledBots.length]!,
            )
          : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      const seatPlayerIds = finalSeats.map(
        (s) => s.creditedPlayerId,
      ) as [string, string, string, string];
      const randomDealer = Math.floor(rng() * 4) as SeatIndex;

      const hasExplicitProviderInfo =
        executorProviderUrl !== undefined ||
        finalSeats.some((s) => s.providerUrl !== undefined);
      const uniformProvider = hasExplicitProviderInfo
        ? getRoomUniformCloudProvider({ ...st, seats: finalSeats })
        : null;
      const effectiveConfig: RuleConfig =
        hasExplicitProviderInfo &&
        uniformProvider === null &&
        st.config.okey101.ranked
          ? {
              ...st.config,
              okey101: { ...st.config.okey101, ranked: false },
            }
          : st.config;

      const match = createOkey101Match({
        matchId: generateUuid(),
        config: effectiveConfig,
        dealerSeat: randomDealer,
        seatPlayerIds,
        rng,
      });

      return {
        ok: true,
        nextState: {
          ...st,
          phase: 'playing',
          seats: finalSeats,
          match,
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
        },
      };
    }

    case 'return_to_lobby': {
      if (st.phase !== 'finished') {
        return { ok: false, error: 'Maç bitmeden lobiye dönülemez.' };
      }
      const nextSeats = st.seats.map((s) => {
        if (s.controller === 'human' && s.activePlayerId && s.connected) {
          return createHumanSeat(
            s.seat,
            s.activePlayerId,
            s.activeDisplayName,
            s.providerUrl,
          );
        }
        return createEmptySeat(s.seat);
      }) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      return {
        ok: true,
        nextState: {
          ...st,
          phase: 'lobby',
          seats: nextSeats,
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
        },
      };
    }

    case 'game_action': {
      if (st.phase !== 'playing' || !st.match) {
        return {
          ok: false,
          error:
            st.phase === 'paused'
              ? 'Oyun şu an duraklatıldı.'
              : 'Aktif maç bulunmuyor.',
        };
      }
      if (cmd.action.type === 'start_next_hand') {
        return { ok: false, error: 'Sonraki el için hazır bildirimi kullanın.' };
      }

      const seatSlot = st.seats[cmd.action.seat];
      if (
        seatSlot.controller !== 'human' ||
        seatSlot.activePlayerId !== actorPlayerId ||
        !seatSlot.connected
      ) {
        return { ok: false, error: 'Bu koltuk adına hamle yapamazsınız.' };
      }

      const actionRes = applyOkey101Action(st.match, cmd.action, rng);
      if (!actionRes.ok) {
        if (actionRes.reverted) {
          return {
            ok: false,
            error: actionRes.error,
            reverted: true,
            nextState: {
              ...st,
              match: actionRes.state,
            },
          };
        }
        return { ok: false, error: actionRes.error };
      }

      let nextState: RoomState = {
        ...st,
        match: actionRes.state,
        lastNotice: null,
      };

      if (actionRes.state.status === 'finished') {
        const record = buildCanonicalMatchRecord(nextState, nowMs);
        nextState = {
          ...nextState,
          phase: 'finished',
          finalMatchRecord: record,
        };
      }

      return { ok: true, nextState };
    }

    case 'ready_next_hand': {
      if (st.phase !== 'playing' || !st.match || st.match.hand.phase !== 'hand_over') {
        return { ok: false, error: 'Şu an yeni el başlatma aşamasında değil.' };
      }
      const mySeat = st.seats.find(
        (s) =>
          s.controller === 'human' &&
          s.activePlayerId === actorPlayerId &&
          s.connected,
      );
      if (!mySeat) {
        return { ok: false, error: 'Koltukta değilsiniz.' };
      }

      const nextReady = Array.from(
        new Set([...st.nextHandReadyPlayerIds, actorPlayerId]),
      );
      const connectedHumans = getConnectedSeatedHumans(st);
      const allReady = connectedHumans.every(
        (s) => s.activePlayerId !== null && nextReady.includes(s.activePlayerId),
      );

      if (!allReady) {
        return {
          ok: true,
          nextState: {
            ...st,
            nextHandReadyPlayerIds: nextReady,
          },
        };
      }

      const nextHandRes = applyOkey101Action(
        st.match,
        { type: 'start_next_hand' },
        rng,
      );
      if (!nextHandRes.ok) {
        return { ok: false, error: nextHandRes.error };
      }

      return {
        ok: true,
        nextState: {
          ...st,
          match: nextHandRes.state,
          nextHandReadyPlayerIds: [],
          lastNotice: null,
        },
      };
    }

    case 'presence_away': {
      if (st.phase !== 'playing' && st.phase !== 'paused') {
        return { ok: true, nextState: null };
      }
      const seat = st.seats.find(
        (s) =>
          s.controller === 'human' &&
          s.activePlayerId === actorPlayerId &&
          s.connected,
      );
      if (!seat) return { ok: true, nextState: null };

      const nextSeats = st.seats.map((s) =>
        s.seat === seat.seat
          ? { ...s, connected: false, disconnectedAtMs: nowMs }
          : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      return {
        ok: true,
        nextState: {
          ...st,
          seats: nextSeats,
          phase: 'paused',
          lastNotice: `${seat.activeDisplayName} ayrıldı; oyun durdu.`,
        },
      };
    }

    case 'presence_back': {
      const withOrder = ensureJoinOrder(st, actorPlayerId);
      if (withOrder.phase !== 'playing' && withOrder.phase !== 'paused') {
        return { ok: true, nextState: null };
      }

      // Asıl oyuncunun kopmuş veya geçici bota verilmiş koltuğunu geri ver (Madde 20 & 21)
      const targetSeat = withOrder.seats.find(
        (s) =>
          s.originalPlayerId === actorPlayerId &&
          ((s.controller === 'human' && !s.connected) ||
            s.controller === 'temp_bot'),
      );
      if (!targetSeat) {
        // Zaten başkası koltuğa oturduysa geri alamaz (Madde 21)
        return { ok: true, nextState: null };
      }

      const nextSeats = withOrder.seats.map((s) =>
        s.seat === targetSeat.seat
          ? {
              ...s,
              controller: 'human' as const,
              activePlayerId: actorPlayerId,
              activeDisplayName: cmd.displayName || s.originalDisplayName || s.activeDisplayName,
              connected: true,
              disconnectedAtMs: null,
            }
          : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      const nextVotes = { ...withOrder.botContinueVotes };
      delete nextVotes[targetSeat.seat];

      // Bu koltuk için açık devralma isteği varsa kapat
      const nextTakeovers = withOrder.takeoverRequests.filter(
        (r) => r.seat !== targetSeat.seat,
      );

      const candidate: RoomState = {
        ...withOrder,
        seats: nextSeats,
        botContinueVotes: nextVotes,
        takeoverRequests: nextTakeovers,
      };
      const nextPhase = hasBlockingPause(candidate) ? 'paused' : 'playing';

      return {
        ok: true,
        nextState: {
          ...candidate,
          phase: nextPhase,
          lastNotice: `${cmd.displayName} koltuğuna döndü.`,
        },
      };
    }

    case 'vote_bot_continue': {
      if (st.phase !== 'paused' && st.phase !== 'playing') {
        return { ok: false, error: 'Aktif oyun yok.' };
      }
      const voteObj = st.botContinueVotes[cmd.seat];
      if (!voteObj) {
        return { ok: false, error: 'Bu koltuk için botla devam oylaması henüz açılmadı.' };
      }
      const targetSeat = st.seats[cmd.seat];
      if (targetSeat.controller !== 'human' || targetSeat.connected) {
        return { ok: false, error: 'Bu koltuk artık bot oylamasına açık değil.' };
      }

      const eligible = getConnectedSeatedHumans(st).filter(
        (s) => s.seat !== cmd.seat,
      );
      if (!eligible.some((s) => s.activePlayerId === actorPlayerId)) {
        return { ok: false, error: 'Yalnızca oyundaki bağlı oyuncular oy kullanabilir.' };
      }

      const yesIds = voteObj.yesPlayerIds.filter((id) => id !== actorPlayerId);
      const noIds = voteObj.noPlayerIds.filter((id) => id !== actorPlayerId);
      if (cmd.vote === 'yes') yesIds.push(actorPlayerId);
      else noIds.push(actorPlayerId);

      if (majorityReached(yesIds.length, eligible.length)) {
        // Geçici bot oturur; startedAsBot = false ve creditedPlayerId = originalPlayerId korunur!
        const nextSeats = st.seats.map((s) =>
          s.seat === cmd.seat
            ? {
                ...s,
                controller: 'temp_bot' as const,
                activePlayerId: null,
                activeDisplayName: `Bot (${s.originalDisplayName ?? s.creditedDisplayName})`,
                connected: true,
              }
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        const nextVotes = { ...st.botContinueVotes };
        delete nextVotes[cmd.seat];

        let candidate: RoomState = {
          ...st,
          seats: nextSeats,
          botContinueVotes: nextVotes,
        };

        const remainingHumans = getConnectedSeatedHumans(candidate);
        if (
          candidate.mola.active &&
          remainingHumans.length > 0 &&
          remainingHumans.every(
            (s) =>
              s.activePlayerId !== null &&
              candidate.mola.readyPlayerIds.includes(s.activePlayerId),
          )
        ) {
          candidate = {
            ...candidate,
            mola: {
              requestPlayerIds: [],
              active: false,
              endsAtMs: null,
              readyPlayerIds: [],
            },
          };
        }

        const nextPhase = hasBlockingPause(candidate) ? 'paused' : 'playing';
        let nextMatch = candidate.match;
        let nextHandReady = candidate.nextHandReadyPlayerIds;

        if (
          nextPhase === 'playing' &&
          nextMatch &&
          nextMatch.hand.phase === 'hand_over' &&
          remainingHumans.length > 0 &&
          remainingHumans.every(
            (s) =>
              s.activePlayerId !== null &&
              nextHandReady.includes(s.activePlayerId),
          )
        ) {
          const handRes = applyOkey101Action(
            nextMatch,
            { type: 'start_next_hand' },
            rng,
          );
          if (handRes.ok) {
            nextMatch = handRes.state;
            nextHandReady = [];
          }
        }

        return {
          ok: true,
          nextState: {
            ...candidate,
            match: nextMatch,
            nextHandReadyPlayerIds: nextHandReady,
            phase: nextPhase,
            lastNotice: `${targetSeat.activeDisplayName} yerine geçici bot geçti.`,
          },
        };
      }

      return {
        ok: true,
        nextState: {
          ...st,
          botContinueVotes: {
            ...st.botContinueVotes,
            [cmd.seat]: {
              ...voteObj,
              yesPlayerIds: yesIds,
              noPlayerIds: noIds,
            },
          },
        },
      };
    }

    case 'request_mola': {
      if (st.phase !== 'playing' && st.phase !== 'paused') {
        return { ok: false, error: 'Mola yalnızca oyun sırasında istenebilir.' };
      }
      if (st.mola.active) {
        return { ok: false, error: 'Mola zaten aktif.' };
      }
      const connectedHumans = getConnectedSeatedHumans(st);
      if (!connectedHumans.some((s) => s.activePlayerId === actorPlayerId)) {
        return { ok: false, error: 'Yalnızca oyundaki bağlı oyuncular mola isteyebilir.' };
      }

      const reqs = Array.from(
        new Set([...st.mola.requestPlayerIds, actorPlayerId]),
      );
      // Madde 20: En az 2 insan isterse 1 dk mola; tek insan varsa kendi isteği yeterlidir.
      const threshold = connectedHumans.length <= 1 ? 1 : 2;

      if (reqs.length >= threshold) {
        return {
          ok: true,
          nextState: {
            ...st,
            phase: 'paused',
            mola: {
              requestPlayerIds: [],
              active: true,
              endsAtMs: nowMs + molaDurationMs,
              readyPlayerIds: [],
            },
            lastNotice: '1 dakikalık mola başladı.',
          },
        };
      }

      return {
        ok: true,
        nextState: {
          ...st,
          mola: {
            ...st.mola,
            requestPlayerIds: reqs,
          },
        },
      };
    }

    case 'ready_from_mola': {
      if (!st.mola.active) {
        return { ok: false, error: 'Aktif mola yok.' };
      }
      const connectedHumans = getConnectedSeatedHumans(st);
      if (!connectedHumans.some((s) => s.activePlayerId === actorPlayerId)) {
        return { ok: false, error: 'Yalnızca bağlı oyuncular hazır verebilir.' };
      }

      const readyIds = Array.from(
        new Set([...st.mola.readyPlayerIds, actorPlayerId]),
      );
      const allReady = connectedHumans.every(
        (s) => s.activePlayerId !== null && readyIds.includes(s.activePlayerId),
      );

      if (allReady) {
        const clearedMola = {
          requestPlayerIds: [],
          active: false,
          endsAtMs: null,
          readyPlayerIds: [],
        };
        const nextPhase = hasBlockingPause({ ...st, mola: clearedMola })
          ? 'paused'
          : 'playing';
        return {
          ok: true,
          nextState: {
            ...st,
            mola: clearedMola,
            phase: nextPhase,
            lastNotice: 'Herkes hazır; mola erken bitti.',
          },
        };
      }

      return {
        ok: true,
        nextState: {
          ...st,
          mola: {
            ...st.mola,
            readyPlayerIds: readyIds,
          },
        },
      };
    }

    case 'request_takeover': {
      const withOrder = ensureJoinOrder(st, actorPlayerId);
      if (withOrder.phase !== 'playing' && withOrder.phase !== 'paused') {
        return { ok: false, error: 'Aktif maç bulunmuyor.' };
      }

      // Madde 21: Maçta zaten oturan biri ikinci bir koltuğu alamaz.
      const alreadySeated = withOrder.seats.some(
        (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
      );
      if (alreadySeated) {
        return { ok: false, error: 'Maçta zaten oturan biri ikinci koltuğu alamaz.' };
      }

      const targetSeat = withOrder.seats[cmd.seat];
      const eligibleSeat =
        targetSeat.controller === 'temp_bot' ||
        (targetSeat.controller === 'human' && !targetSeat.connected) ||
        (targetSeat.controller === 'bot' && targetSeat.startedAsBot);

      if (!eligibleSeat) {
        return { ok: false, error: 'Masa dolu veya bu koltuk devralmaya uygun değil.' };
      }

      const dup = withOrder.takeoverRequests.find(
        (r) =>
          r.candidatePlayerId === actorPlayerId && r.seat === cmd.seat,
      );
      if (dup) {
        return { ok: true, nextState: null };
      }

      const req: TakeoverRequest = {
        requestId: `tk-${generateUuid()}`,
        seat: cmd.seat,
        candidatePlayerId: actorPlayerId,
        candidateDisplayName: cmd.displayName,
        candidatePeerId: cmd.peerId,
        ...(cmd.providerUrl !== undefined
          ? { candidateProviderUrl: cmd.providerUrl }
          : {}),
        requestedAtMs: nowMs,
        approvedPlayerIds: [],
        rejectedPlayerIds: [],
        status: 'voting',
      };

      return {
        ok: true,
        nextState: {
          ...withOrder,
          takeoverRequests: [...withOrder.takeoverRequests, req],
          lastNotice: `${cmd.displayName}, ${cmd.seat + 1}. koltuğu devralmak istiyor.`,
        },
      };
    }

    case 'vote_takeover': {
      const reqIdx = st.takeoverRequests.findIndex(
        (r) => r.requestId === cmd.requestId,
      );
      if (reqIdx === -1) {
        return { ok: false, error: 'Devralma isteği bulunamadı.' };
      }
      const req = st.takeoverRequests[reqIdx]!;
      if (req.status !== 'voting') {
        return { ok: false, error: 'Bu istek zaten onaylandı.' };
      }

      const eligible = getConnectedSeatedHumans(st);
      if (!eligible.some((s) => s.activePlayerId === actorPlayerId)) {
        return { ok: false, error: 'Yalnızca oyundaki bağlı oyuncular oy kullanabilir.' };
      }

      const approved = req.approvedPlayerIds.filter((id) => id !== actorPlayerId);
      const rejected = req.rejectedPlayerIds.filter((id) => id !== actorPlayerId);
      if (cmd.approve) approved.push(actorPlayerId);
      else rejected.push(actorPlayerId);

      // Reddetme çoğunluğa ulaştıysa isteği kaldır
      if (majorityReached(rejected.length, eligible.length)) {
        return {
          ok: true,
          nextState: {
            ...st,
            takeoverRequests: st.takeoverRequests.filter(
              (r) => r.requestId !== req.requestId,
            ),
            lastNotice: `${req.candidateDisplayName} devralma isteği reddedildi.`,
          },
        };
      }

      // Onay çoğunluğa ulaştıysa
      if (majorityReached(approved.length, eligible.length)) {
        const targetSeat = st.seats[req.seat];

        // Baştan bota ait koltuk: hemen oturur, istatistiğe yazılmaz (Madde 21 & 28)
        if (targetSeat.startedAsBot) {
          const nextSeats = st.seats.map((s) =>
            s.seat === req.seat
              ? {
                  ...s,
                  controller: 'human' as const,
                  activePlayerId: req.candidatePlayerId,
                  activeDisplayName: req.candidateDisplayName,
                  originalPlayerId: req.candidatePlayerId,
                  originalDisplayName: req.candidateDisplayName,
                  creditedPlayerId: req.candidatePlayerId,
                  creditedDisplayName: req.candidateDisplayName,
                  startedAsBot: true,
                  excludeFromStats: true,
                  connected: true,
                  disconnectedAtMs: null,
                  ...(req.candidateProviderUrl !== undefined
                    ? { providerUrl: req.candidateProviderUrl }
                    : {}),
                }
              : s,
          ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

          const nextRequests = st.takeoverRequests.filter(
            (r) => r.seat !== req.seat,
          );
          return {
            ok: true,
            nextState: {
              ...st,
              seats: nextSeats,
              takeoverRequests: nextRequests,
              lastNotice: `${req.candidateDisplayName} bot koltuğuna oturdu (istatistik dışı).`,
            },
          };
        }

        // İnsan koltuğu: aday (a) puanı devral / (b) devralma seçimi yapar
        const nextRequests = st.takeoverRequests.map((r) =>
          r.requestId === req.requestId
            ? {
                ...r,
                approvedPlayerIds: approved,
                rejectedPlayerIds: rejected,
                status: 'awaiting_credit_choice' as const,
              }
            : r,
        );
        return {
          ok: true,
          nextState: {
            ...st,
            takeoverRequests: nextRequests,
            lastNotice: `${req.candidateDisplayName} için çoğunluk onayı verildi; puan seçimi bekleniyor.`,
          },
        };
      }

      const nextRequests = st.takeoverRequests.map((r) =>
        r.requestId === req.requestId
          ? {
              ...r,
              approvedPlayerIds: approved,
              rejectedPlayerIds: rejected,
            }
          : r,
      );
      return {
        ok: true,
        nextState: {
          ...st,
          takeoverRequests: nextRequests,
        },
      };
    }

    case 'complete_takeover': {
      const req = st.takeoverRequests.find(
        (r) => r.requestId === cmd.requestId,
      );
      if (!req || req.status !== 'awaiting_credit_choice') {
        return { ok: false, error: 'Onaylanmış devralma isteği bulunamadı.' };
      }
      if (req.candidatePlayerId !== actorPlayerId) {
        return { ok: false, error: 'Bu seçimi yalnızca koltuğu devralan oyuncu yapabilir.' };
      }

      const targetSeat = st.seats[req.seat];
      const takeScore = cmd.creditMode === 'take_score';

      const nextCreditedId = takeScore
        ? req.candidatePlayerId
        : targetSeat.creditedPlayerId;
      const nextCreditedName = takeScore
        ? req.candidateDisplayName
        : targetSeat.creditedDisplayName;

      const nextSeats = st.seats.map((s) =>
        s.seat === req.seat
          ? {
              ...s,
              controller: 'human' as const,
              activePlayerId: req.candidatePlayerId,
              activeDisplayName: req.candidateDisplayName,
              // Asıl oyuncu artık bu koltuğu ancak tekrar boşalırsa geri alabilir (Madde 21)
              originalPlayerId: req.candidatePlayerId,
              originalDisplayName: req.candidateDisplayName,
              creditedPlayerId: nextCreditedId,
              creditedDisplayName: nextCreditedName,
              startedAsBot: false,
              excludeFromStats: false,
              connected: true,
              disconnectedAtMs: null,
              ...(req.candidateProviderUrl !== undefined
                ? { providerUrl: req.candidateProviderUrl }
                : {}),
            }
          : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      let nextMatch = st.match;
      if (nextMatch && takeScore) {
        nextMatch = updateOkey101SeatPlayerId(
          nextMatch,
          req.seat,
          req.candidatePlayerId,
        );
      }

      const nextVotes = { ...st.botContinueVotes };
      delete nextVotes[req.seat];

      const nextRequests = st.takeoverRequests.filter(
        (r) => r.seat !== req.seat,
      );

      const candidate: RoomState = {
        ...st,
        seats: nextSeats,
        match: nextMatch,
        botContinueVotes: nextVotes,
        takeoverRequests: nextRequests,
      };
      const nextPhase = hasBlockingPause(candidate) ? 'paused' : 'playing';

      return {
        ok: true,
        nextState: {
          ...candidate,
          phase: nextPhase,
          lastNotice: takeScore
            ? `${req.candidateDisplayName} koltuğu puanıyla devraldı.`
            : `${req.candidateDisplayName} yalnızca oynamak üzere koltuğa oturdu.`,
        },
      };
    }
  }
}

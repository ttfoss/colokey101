import { DeviceType, PeerDescriptor } from './types';

export function detectDeviceType(): DeviceType {
  try {
    const nav =
      typeof navigator !== 'undefined' ? navigator : undefined;
    const ua = nav?.userAgent ?? '';
    if (/Android|iPhone|iPad|iPod|Mobile|IEMobile|Opera Mini/i.test(ua)) {
      return 'mobile';
    }
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      window.innerWidth <= 1024
    ) {
      return 'mobile';
    }
  } catch {
    // Node / test ortamı
  }
  return 'desktop';
}

/**
 * Madde 18: Yürütücü seçim önceliği.
 * 1) Masaüstü (desktop) her zaman telefondan (mobile) önceliklidir.
 * 2) Aynı cihaz türünde odaya giriş sırası (joinOrder) küçük olan önceliklidir.
 * 3) Eşitlikte playerId leksikografik küçük olan seçilir (tam determinizm).
 *
 * Negatif dönüş değeri `a` adayının `b` adayından daha yüksek öncelikli olduğunu gösterir.
 */
export function compareExecutorPriority(
  a: Pick<PeerDescriptor, 'playerId' | 'deviceType'>,
  b: Pick<PeerDescriptor, 'playerId' | 'deviceType'>,
  joinOrder: Readonly<Record<string, number>>,
): number {
  if (a.deviceType !== b.deviceType) {
    return a.deviceType === 'desktop' ? -1 : 1;
  }
  const orderA = joinOrder[a.playerId] ?? Number.MAX_SAFE_INTEGER;
  const orderB = joinOrder[b.playerId] ?? Number.MAX_SAFE_INTEGER;
  if (orderA !== orderB) {
    return orderA - orderB;
  }
  return a.playerId.localeCompare(b.playerId);
}

export function electExecutor<
  T extends Pick<PeerDescriptor, 'playerId' | 'deviceType'>,
>(
  connectedPeers: readonly T[],
  joinOrder: Readonly<Record<string, number>>,
): T | null {
  if (connectedPeers.length === 0) return null;
  const sorted = [...connectedPeers].sort((a, b) =>
    compareExecutorPriority(a, b, joinOrder),
  );
  return sorted[0] ?? null;
}

/**
 * Split-brain (çift yürütücü) durumunda hangi yürütücünün yetkili kalacağını belirler.
 * Yüksek epoch her zaman kazanır; eşit epoch'ta deterministik öncelik kazanır.
 */
export function isHigherAuthority(
  incoming: {
    readonly epoch: number;
    readonly peer: Pick<PeerDescriptor, 'playerId' | 'deviceType'>;
  },
  current: {
    readonly epoch: number;
    readonly peer: Pick<PeerDescriptor, 'playerId' | 'deviceType'>;
  },
  joinOrder: Readonly<Record<string, number>>,
): boolean {
  if (incoming.epoch !== current.epoch) {
    return incoming.epoch > current.epoch;
  }
  return compareExecutorPriority(incoming.peer, current.peer, joinOrder) < 0;
}

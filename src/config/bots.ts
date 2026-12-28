export interface BotCharacter {
  readonly playerId: string;
  readonly displayName: string;
}

/**
 * Madde 22 & 25: Sabit kalıcı kimliğe sahip 3 özel bot karakteri.
 * Kapışma maçlarında sıralamada gerçek karakterler olarak yer alırlar.
 */
export const BOT_CHARACTERS: readonly [BotCharacter, BotCharacter, BotCharacter] =
  Object.freeze([
    Object.freeze({
      playerId: 'bot-polat-perimdar',
      displayName: 'Polat Perimdar',
    }),
    Object.freeze({
      playerId: 'bot-joker-ziya',
      displayName: 'Joker Ziya',
    }),
    Object.freeze({
      playerId: 'bot-gosterge-necmi',
      displayName: 'Gösterge Necmi',
    }),
  ]);

const BOT_ID_SET = new Set<string>(BOT_CHARACTERS.map((b) => b.playerId));

export function getBotCharacter(index: number): BotCharacter {
  const safeIdx = ((index % BOT_CHARACTERS.length) + BOT_CHARACTERS.length) % BOT_CHARACTERS.length;
  return BOT_CHARACTERS[safeIdx]!;
}

export function isBotCharacterId(playerId: string): boolean {
  return BOT_ID_SET.has(playerId);
}

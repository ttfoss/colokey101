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

export function shuffleBotCharacters(
  rng: () => number = Math.random,
): [BotCharacter, BotCharacter, BotCharacter] {
  const arr: [BotCharacter, BotCharacter, BotCharacter] = [
    BOT_CHARACTERS[0],
    BOT_CHARACTERS[1],
    BOT_CHARACTERS[2],
  ];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

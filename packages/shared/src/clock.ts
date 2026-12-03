// The common clock of the world (phase 5, lot 5.7): a game day is a fixed length of real time, counted from
// UTC by the server, the same on every island and for every player (G1). Pure. Nothing of the gameplay waits
// on it yet: night is to be seen, never to block (CLAUDE.md §10).

export interface ClockRule {
  /** Real milliseconds in a game day. */
  readonly dayMs: number;
}

export interface GameTime {
  /** Days since the epoch of the clock. */
  readonly day: number;
  /** The hour of the game day, 0 to 23, and its minute. */
  readonly hour: number;
  readonly minute: number;
  /** How dark it is: 0 by day, 1 deep in the night, between at dusk and dawn. */
  readonly night: number;
}

/** Dusk from 20:00 to 22:00, night until 04:00, dawn until 06:00. */
const DUSK = 20;
const DARK = 22;
const PRE_DAWN = 4;
const DAWN = 6;

/** The game time at a server time (milliseconds since the epoch, UTC). */
export function gameTime(now: number, rule: ClockRule): GameTime {
  const day = Math.floor(now / rule.dayMs);
  const into = (now - day * rule.dayMs) / rule.dayMs; // 0 to 1
  const hours = into * 24;
  const hour = Math.floor(hours);
  const minute = Math.floor((hours - hour) * 60);
  return { day, hour, minute, night: nightAt(hours) };
}

/** How dark it is at a fractional hour of the day. */
export function nightAt(hours: number): number {
  if (hours >= DARK || hours < PRE_DAWN) return 1;
  if (hours >= DUSK) return smooth((hours - DUSK) / (DARK - DUSK));
  if (hours < DAWN) return smooth(1 - (hours - PRE_DAWN) / (DAWN - PRE_DAWN));
  return 0;
}

/** Eased, so that dusk and dawn come gently. */
const smooth = (x: number): number => x * x * (3 - 2 * x);

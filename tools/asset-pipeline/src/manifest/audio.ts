import type { AudioDeclaration, SoundCategory } from '../audio.ts';

/**
 * The 22 sound effects of the `Audio/` folder (register R-03: Early Access content without a formal
 * licence, decision D-06). Prototype use only: the release build refuses them until the author answers.
 * Identifiers follow the file names; categories and levels will be set when each sound gets a use.
 */
const SOUNDS: readonly [file: string, id: string][] = [
  ['bing_1', 'sfx.bing.1'],
  ['bip_1', 'sfx.bip.1'],
  ['blup_1', 'sfx.blup.1'],
  ['blup_2', 'sfx.blup.2'],
  ['boo_1', 'sfx.boo.1'],
  ['boo_2', 'sfx.boo.2'],
  ['flute_1', 'sfx.flute.1'],
  ['flute_2', 'sfx.flute.2'],
  ['flute_3', 'sfx.flute.3'],
  ['flute_4', 'sfx.flute.4'],
  ['phone_1', 'sfx.phone.1'],
  ['phone_2', 'sfx.phone.2'],
  ['punch_1', 'sfx.punch.1'],
  ['punch_2', 'sfx.punch.2'],
  ['punch_3', 'sfx.punch.3'],
  ['punch_4', 'sfx.punch.4'],
  ['punch_5', 'sfx.punch.5'],
  ['punch_6', 'sfx.punch.6'],
  ['squick_1', 'sfx.squick.1'],
  ['squick_2', 'sfx.squick.2'],
  ['squick_squick_1', 'sfx.squick-squick.1'],
  ['squick_squick_2', 'sfx.squick-squick.2'],
];

const category: SoundCategory = 'sfx';

export const AUDIO_DECLARATIONS: readonly AudioDeclaration[] = SOUNDS.map(([file, id]) => ({
  id,
  pack: 'sprout-lands.early-access',
  file: `Audio/${file}.wav`,
  category,
}));

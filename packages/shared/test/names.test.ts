import { describe, expect, it } from 'vitest';
import { nameProblem, normalizeName } from '../src/index.ts';

describe('player names', () => {
  it('normalizes spaces, apostrophes and decomposed accents', () => {
    expect(normalizeName('  Île   du\tLoup’s  ')).toBe("Île du Loup's");
    expect(normalizeName('Cle\u0301mence')).toBe('Clémence');
  });

  it('accepts French names within the limits', () => {
    for (const name of ['Zoé', "L'Île aux Pins", 'Jean-Ève', 'Anaïs 2', 'Cœur'])
      expect(nameProblem('island', name)).toBeNull();
    expect(nameProblem('character', 'Al')).toBeNull();
  });

  it('refuses names that are too short, too long or not drawable', () => {
    expect(nameProblem('character', ' A ')).toBe('too-short');
    expect(nameProblem('character', 'Bartholomé-Augustin')).toBe('too-long');
    expect(nameProblem('island', 'Île@home')).toBe('characters');
    expect(nameProblem('island', 'Ñandú')).toBe('characters'); // not in the fonts
    expect(nameProblem('island', 'ok😀')).toBe('characters');
  });

  it('requires a letter and tidy punctuation', () => {
    for (const name of ['1234', "'Zoé", 'Zoé-', 'Zo--é', "Zo''é", 'Zo - é'])
      expect(nameProblem('island', name)).toBe('format');
  });
});

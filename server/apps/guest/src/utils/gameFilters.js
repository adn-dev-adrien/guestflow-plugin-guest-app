/**
 * The three filters of « Ludothèque » (specs/guest-app/guest-app-game-library.md rule 7). They only narrow the list the server
 * shaped: no stock, price or right is judged here.
 */
export const AGES = Object.freeze([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
export const PLAYERS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const NO_FILTER = Object.freeze({ age: null, players: null, kind: 'all' });

const KINDS = Object.freeze({
  all: () => true,
  borrow: (g) => g.borrowable && g.kind !== 'escape',
  digital: (g) => g.kind === 'digital',
  escape: (g) => g.kind === 'escape',
});

/** The types at least one game of the list answers. */
export const kindsOf = (games) => Object.keys(KINDS).filter((kind) => kind === 'all' || games.some(KINDS[kind]));

// The last age, 14, means « 14 and over »: every game without a maximum below it.
const fitsAge = (g, age) => age === null || ((age === 14 || g.minAge <= age) && (g.maxAge === null || g.maxAge >= age));

// Likewise the last number of players, 6, means « 6 and more ».
export const filterGames = (games, { age, players, kind }) => games.filter((g) => fitsAge(g, age)
  && (players === null || ((players === 6 || g.minPlayers <= players) && g.maxPlayers >= players))
  && KINDS[kind](g));

/**
 * Lists what each kind of body can contain, and turns a good body into its row in Axiom.
 *
 * Each list pairs a field with the function that checks its value. The service drops any field that the lists lack.
 */
import { asAmounts, asErrorLines, asFlag, asName, asNumber, listOf, MAX_NAMES, objectOf } from './values.js';

const SCHEMA_VERSION = 1;

/** The most list items and object fields in one body. More would use up the time that Cloudflare allows. */
const MAX_ITEMS = 12_000;

/** How many characters longer a real body can get, because `(removed)` can be longer than the name that it replaces. */
const SPARE_CHARACTERS = 1024;

/** What comes straight before each list item and each object field. */
const BEFORE_AN_ITEM = /[,[{]/;

const EFFECTS = ['skipped', 'switchedOff', 'notLoaded', 'endedDuring'];

const versions = { schemaVersion: asNumber, modVersion: asName, gameVersion: asName };

const asCreatureState = objectOf({
  hp: asNumber,
  maxHp: asNumber,
  block: asNumber,
  powers: asAmounts,
  orbs: listOf(objectOf({ model: asName, passive: asNumber, evoke: asNumber })),
});

const asIntents = listOf(objectOf({ kind: asName, damage: asNumber, hits: asNumber }));

const asModifiers = listOf(objectOf({ source: asName, share: asNumber }));

const asReceipt = listOf(
  objectOf({
    moment: asName,
    event: asName,
    source: asName,
    amount: asNumber,
    dealer: asNumber,
    times: asNumber,
    modifiers: asModifiers,
    hpModifiers: asModifiers,
    hpAfter: asNumber,
    blockAfter: asNumber,
    chance: asNumber,
  }),
);

const asCreature = objectOf({
  model: asName,
  slot: asNumber,
  side: asName,
  owner: asNumber,
  before: asCreatureState,
  relics: listOf(asName),
  move: asName,
  planned: asIntents,
  shown: asIntents,
  forecast: listOf(objectOf({ hp: asNumber, block: asNumber, chance: asNumber })),
  notPreviewed: listOf(asName),
  receipt: asReceipt,
  after: asCreatureState,
  fits: asFlag,
});

const asMismatch = objectOf({
  ...versions,
  verdict: asName,
  truncated: asFlag,
  fightEnded: asFlag,
  round: asNumber,
  playerCount: asNumber,
  isMultiplayer: asFlag,
  encounterId: asName,
  hasUnmarkedMismatch: asFlag,
  gameplayMods: listOf(objectOf({ id: asName, version: asName })),
  creatures: listOf(asCreature),
  history: listOf(
    objectOf({ kind: asName, slot: asNumber, by: asNumber, model: asName, amount: asNumber, blocked: asNumber }),
  ),
});

/** A crash has no `errors` or `stack`, because a game that ended leaves only the name of the mod's work, in `during`. */
const asError = objectOf({ ...versions, effect: asName, during: asName, errors: asErrorLines, stack: asErrorLines });

/** Each address that the service accepts. `isValid` and `toRow` see only what `clean` found safe to keep. */
export const FORMATS = {
  '/v1/vanilla-plus-ui/mismatch': {
    dataset: 'vanilla-plus-ui',
    clean: asMismatch,
    isValid: (report) => report.gameplayMods !== undefined && report.creatures !== undefined,
    toRow: mismatchRow,
  },
  '/v1/vanilla-plus-ui/error': {
    dataset: 'vanilla-plus-ui',
    clean: asError,
    isValid: (report) => EFFECTS.includes(report.effect),
    toRow: (report) => report,
  },
};

/** Returns the row to keep, or `null` when the body isn't good. */
export function readRow(text, format, env) {
  if (countItems(text) > MAX_ITEMS) return null;
  const body = format.clean(parseJson(text));
  if (body?.schemaVersion !== SCHEMA_VERSION || !format.isValid(body) || hasGrown(body, text)) return null;
  return format.toRow(body, env);
}

/** Counts a little high, because text can contain the same characters. It runs before the text is parsed, to save time. */
function countItems(text) {
  return text.split(BEFORE_AN_ITEM).length;
}

/** Returns `undefined` for text that isn't JSON. No JSON text gives that value, and every `clean` rejects it. */
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Finds a body that was built to take more room in Axiom than it took to send. */
function hasGrown(body, text) {
  return JSON.stringify(body).length > text.length + SPARE_CHARACTERS;
}

/** Gives every row the small fields for the charts, and one row in every `WHOLE_ONE_IN` the whole report too. */
function mismatchRow(report, env) {
  const modIds = report.gameplayMods.map((mod) => mod.id).filter((id) => id !== undefined);
  const isKeptWhole = Math.random() * env.WHOLE_ONE_IN < 1;
  return {
    modVersion: report.modVersion,
    gameVersion: report.gameVersion,
    encounter: report.encounterId,
    mods: modIds.slice(0, MAX_NAMES),
    inTheFight: powersAndRelics(report.creatures).slice(0, MAX_NAMES),
    report: isKeptWhole ? JSON.stringify(report) : undefined,
  };
}

/** Names each power and relic once, however many creatures have it. */
function powersAndRelics(creatures) {
  const names = creatures.flatMap(({ before, relics }) => [...Object.keys(before?.powers ?? {}), ...(relics ?? [])]);
  return [...new Set(names)];
}

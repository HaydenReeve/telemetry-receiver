/**
 * Checks each value in a body.
 *
 * Each `as` function takes a value that could be anything, and returns what is safe to keep. It returns `undefined`
 * when nothing is, and JSON then leaves the field out. `listOf` and `objectOf` build such a function from smaller ones.
 */

/** The most names in one group of amounts, and in each of the two lists that a row has for the charts. */
export const MAX_NAMES = 200;

/** The most lines in each list of an error. */
const MAX_LINES = 30;

/** Takes the place of text that breaks the rules, so that the row still shows that something was there. */
const REMOVED = '(removed)';

/** A name from the game or the mod, such as `RELIC.CRACKED_CORE`. */
const PLAIN_NAME = /^[\w.+-]{1,64}$/;

/** A type or a method in the mod's form, such as `System.Collections.Generic.Dictionary`2.get_Item+23`. */
const ERROR_LINE = /^(mod:)?([\w.+<>|,$-]|`\d){1,200}$/;

const isPlainName = (value) => typeof value === 'string' && PLAIN_NAME.test(value);
const isErrorLine = (value) => typeof value === 'string' && ERROR_LINE.test(value);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

export function asNumber(value) {
  return Number.isFinite(value) ? value : undefined;
}

export function asFlag(value) {
  return typeof value === 'boolean' ? value : undefined;
}

export function asName(value) {
  if (value === undefined || value === null) return undefined;
  return isPlainName(value) ? value : REMOVED;
}

export function asErrorLines(value) {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, MAX_LINES).map((line) => (isErrorLine(line) ? line : REMOVED));
}

/**
 * Keeps an object that maps names to numbers, such as each power and its count.
 *
 * The mod's own names can have spaces. A bad name is left out, because an object can't hold `(removed)` twice.
 */
export function asAmounts(value) {
  if (!isObject(value)) return undefined;
  const good = Object.entries(value)
    .map(([key, amount]) => [key.replaceAll(' ', '_'), amount])
    .filter(([key, amount]) => isPlainName(key) && Number.isFinite(amount));
  return Object.fromEntries(good.slice(0, MAX_NAMES));
}

/** Builds the function for a list, which leaves out each item that has nothing safe to keep. */
export function listOf(asItem) {
  return (value) => {
    if (!Array.isArray(value)) return undefined;
    return value.map(asItem).filter((item) => item !== undefined);
  };
}

/** Builds the function for an object, which drops each field that `fields` doesn't name. */
export function objectOf(fields) {
  return (value) => {
    if (!isObject(value)) return undefined;
    const known = Object.entries(value).filter(([key]) => Object.hasOwn(fields, key));
    return Object.fromEntries(known.map(([key, field]) => [key, fields[key](field)]));
  };
}

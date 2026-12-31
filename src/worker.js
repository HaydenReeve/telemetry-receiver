const MAX_BYTES = 131_072;
const MAX_PARTS = 12_000; // The values in one body. More would use up the time that Cloudflare allows.
const MAX_NAMES = 200; // The names in each list that the charts use, and in each group of counts.
const MAX_LINES = 30; // The most lines in each list of an error.
const MAX_ROUNDS = 1000; // The most in a real count, so that one false count can't spoil a chart's sum.

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const format = FORMATS[pathname];
    if (request.method !== 'POST' || !format) return reply(404);
    // A browser asks permission before a web page sends this type to another site. The 404 above refuses it, so a page
    // can't send reports through its visitors.
    if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415);
    const size = Number(request.headers.get('content-length') ?? NaN);
    if (!(size >= 0 && size <= MAX_BYTES)) return reply(413);

    // Both limits count kilobytes at one Cloudflare location. Only a good body counts towards the shared one.
    const delta = Math.ceil(size / 1024) || 1;
    const sender = network(request.headers.get('cf-connecting-ip') ?? '');
    if (!(await env.SENDER_LIMIT.limit({ key: sender, delta })).success) return reply(429);
    const row = toRow(await request.text(), format, env);
    if (!row) return reply(400);
    if (!(await env.SHARED_LIMIT.limit({ key: 'everyone', delta })).success) return reply(429);

    // The mod's name in the address is also the name of its Axiom dataset.
    const dataset = pathname.split('/')[2];
    const sent = await fetch(`https://${env.AXIOM_DOMAIN}/v1/ingest/${dataset}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.AXIOM_TOKEN}`,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '0.0.0.0', // Hides the sender's address from Axiom.
      },
      body: JSON.stringify([row]),
      signal: AbortSignal.timeout(4000), // The mod gives up after 5 seconds.
    }).catch(() => null);
    return reply(sent?.ok ? 204 : 502);
  },
};

const reply = (status) => new Response(null, { status });

// One customer can own every IPv6 address that starts with the same three groups, so those count as one sender.
// An IPv4 address stays whole, and only gains two zeros.
const network = (ip) => [...ip.split('::')[0].split(':'), 0, 0].slice(0, 3).join(':');

// Each reader returns a value that is safe to keep, or undefined, which JSON leaves out.
const number = (value) => (Number.isFinite(value) ? value : undefined);
const rounds = (value) => (Number.isInteger(value) && value >= 0 && value <= MAX_ROUNDS ? value : undefined);
const flag = (value) => (typeof value === 'boolean' ? value : undefined);
const isName = (value) => typeof value === 'string' && /^[\w.+-]{1,64}$/.test(value);
const name = (value) => (isName(value) ? value : value == null ? undefined : '(removed)');
// The mod's name for a type or a method, such as `System.Collections.Generic.Dictionary`2.get_Item+23`.
const isCode = (value) => typeof value === 'string' && /^(mod:)?([\w.+<>|,$-]|`\d){1,200}$/.test(value);
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (read) => (value) => (Array.isArray(value) ? value.map(read).filter(Boolean) : undefined);
const code = (value) => list((line) => (isCode(line) ? line : '(removed)'))(value)?.slice(0, MAX_LINES);
const object = (fields) => (value) =>
  isObject(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => Object.hasOwn(fields, key))
          .map(([key, field]) => [key, fields[key](field)]),
      )
    : undefined;
const amounts = (read) => (value) =>
  isObject(value)
    ? Object.fromEntries(
        Object.entries(value)
          .map(([key, amount]) => [key.replaceAll(' ', '_'), read(amount)])
          .filter(([key, amount]) => isName(key) && amount !== undefined)
          .slice(0, MAX_NAMES),
      )
    : undefined;

const state = object({
  hp: number,
  maxHp: number,
  block: number,
  powers: amounts(number),
  orbs: list(object({ model: name, passive: number, evoke: number })),
});
const intents = list(object({ kind: name, damage: number, hits: number }));
const modifiers = list(object({ source: name, share: number }));

const EFFECTS = ['skipped', 'switchedOff', 'notLoaded', 'endedDuring'];
const header = { schemaVersion: number, modVersion: name, gameVersion: name };

// Every body that the service accepts. It drops any field that this list lacks.
const FORMATS = {
  '/v1/vanilla-plus-ui/mismatch': {
    read: object({
      ...header,
      verdict: name,
      truncated: flag,
      fightEnded: flag,
      round: number,
      playerCount: number,
      isMultiplayer: flag,
      encounterId: name,
      hasUnmarkedMismatch: flag,
      gameplayMods: list(object({ id: name, version: name })),
      creatures: list(
        object({
          model: name,
          slot: number,
          side: name,
          owner: number,
          before: state,
          relics: list(name),
          move: name,
          planned: intents,
          shown: intents,
          forecast: list(object({ hp: number, block: number, chance: number })),
          notPreviewed: list(name),
          receipt: list(
            object({
              moment: name,
              event: name,
              source: name,
              amount: number,
              dealer: number,
              times: number,
              modifiers,
              hpModifiers: modifiers,
              hpAfter: number,
              blockAfter: number,
              chance: number,
            }),
          ),
          after: state,
          fits: flag,
        }),
      ),
      history: list(object({ kind: name, slot: number, by: number, model: name, amount: number, blocked: number })),
    }),
    // The charts need only the small fields, so the whole report can stay out of some rows.
    toRow: (report, env) => {
      const inTheFight = report.creatures.flatMap((creature) => [
        ...Object.keys(creature.before?.powers ?? {}),
        ...(creature.relics ?? []),
      ]);
      return {
        modVersion: report.modVersion,
        gameVersion: report.gameVersion,
        encounter: report.encounterId,
        noQuestionMark: report.hasUnmarkedMismatch,
        mods: report.gameplayMods.flatMap((mod) => mod.id ?? []).slice(0, MAX_NAMES),
        inTheFight: [...new Set(inTheFight)].slice(0, MAX_NAMES),
        report: Math.random() * env.WHOLE_ONE_IN < 1 ? JSON.stringify(report) : undefined,
      };
    },
  },
  '/v1/vanilla-plus-ui/marks': {
    read: object({
      ...header,
      rounds,
      wrongRounds: rounds,
      markedRounds: rounds,
      missingRounds: rounds,
      causes: amounts(rounds),
    }),
    // Axiom turns each key of an object into a field, and allows 256 fields. So the names and their rounds go in as lists.
    toRow: ({ causes, ...count }) =>
      count.rounds !== undefined && {
        ...count,
        causes: Object.keys(causes),
        causeRounds: Object.values(causes),
      },
  },
  '/v1/vanilla-plus-ui/error': {
    // A crash has no list, because a game that ended leaves only the name of the mod's work.
    read: object({ ...header, effect: name, during: name, errors: code, stack: code }),
    toRow: (error) => EFFECTS.includes(error.effect) && error,
  },
};

function toRow(text, format, env) {
  if (text.split(/[,[{]/).length > MAX_PARTS) return null;
  try {
    const body = format.read(JSON.parse(text));
    // Only a crafted body grows much. The spare 1024 is room for a few names that became `(removed)`.
    const isGood = body.schemaVersion === 1 && JSON.stringify(body).length <= text.length + 1024;
    return isGood ? format.toRow(body, env) : null;
  } catch {
    // Not JSON, or a part that the row needs is missing.
    return null;
  }
}

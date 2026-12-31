<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="The checks from report to Axiom: address, type, size, sender, body, and everyone. A failed one has its own answer.">
</p>

# telemetry-receiver

This service collects reports from game mods, so that their authors can find and fix faults.

It's one [Cloudflare Worker](https://developers.cloudflare.com/workers/), which is a script that Cloudflare runs on each request. It checks each report and passes it on to [Axiom](https://axiom.co), a hosted log database. It keeps the token that adds data there, so no mod has to ship one.

A mod sends a report only after its player ticks a box.

## What it receives

It accepts reports from [Vanilla+ UI](https://github.com/HaydenReeve/sts2-vanilla-plus-ui), a Slay the Spire 2 mod that forecasts each round of a fight and shows a `?` when it isn't sure.

| Request | Body |
| --- | --- |
| `POST /v1/vanilla-plus-ui/mismatch` | One round that ended differently from the mod's forecast, as in [`every-field.json`](tests/every-field.json) |
| `POST /v1/vanilla-plus-ui/marks` | One fight's count of wrong rounds, of right rounds with a `?` that chance alone doesn't explain, and of rounds with no forecast, as in [`every-count.json`](tests/every-count.json) |
| `POST /v1/vanilla-plus-ui/error` | One error in the mod, or the name of the mod's work that the game's last launch ended during, as in [`every-error.json`](tests/every-error.json) |

A report of a wrong round has the HP, block, powers, relics, and orbs of everyone in the fight. It has the forecast, what happened, and the cards and hits behind the result. It also has the versions of the game and the mod, and the ID and version of each mod that changes gameplay.

A report of an error has what the error did to the mod, what the mod was doing, the exception types, and the stack trace as method names. No field is for a player's name, a Steam ID, or the text of an error.

No address gives any data back.

## See it work

This is the [example count](tests/every-count.json) with a `playerName` added, which is a field that the service doesn't know:

```json
{
  "schemaVersion": 1,
  "modVersion": "0.1.2",
  "gameVersion": "v0.115.0",
  "playerName": "Alex",
  "rounds": 21,
  "wrongRounds": 1,
  "markedRounds": 19,
  "missingRounds": 2,
  "causes": { "RELIC.CHARONS_ASHES": 12, "POWER.HAILSTORM_POWER": 7 }
}
```

The service sends this row to Axiom, without the `playerName`:

```json
{
  "schemaVersion": 1,
  "modVersion": "0.1.2",
  "gameVersion": "v0.115.0",
  "rounds": 21,
  "wrongRounds": 1,
  "markedRounds": 19,
  "missingRounds": 2,
  "causes": ["RELIC.CHARONS_ASHES", "POWER.HAILSTORM_POWER"],
  "causeRounds": [12, 7]
}
```

## What it keeps

For each request that it accepts, the service writes one row to the Axiom dataset named after the mod.

The service doesn't store anything itself.

- **Only known fields.** It drops every other field.
- **Only plain names.** A name, such as a relic's, can contain only the letters A to Z, digits, `_`, `.`, `+`, and `-`, up to 64 characters. The service replaces any other text in a name with `(removed)`. In the names of powers and causes, it turns each space into `_`, and drops a name that still breaks the rule.
- **Only lines of code.** A line of an error can also contain `<`, `>`, `` ` ``, `|`, `,`, and `$`, and can start with `mod:`. It can have up to 200 characters. Each list of lines stops at 30.
- **No IP address.** The service uses the address to limit each sender, and doesn't pass it on. Cloudflare's stored logs can record it, so they're off.
- **The whole report.** The row of a wrong round has a few small fields to search by, and every known field of the report as JSON, in `report`. To save storage, raise `WHOLE_ONE_IN` in `wrangler.jsonc`: at 10, about one wrong round in ten keeps its `report`.
- **30 days.** Axiom's free plan deletes older rows.

## What it answers

After any answer but `204`, the mod stops sending until the game next starts.

| Answer | Meaning |
| --- | --- |
| `204` | The row is in Axiom. |
| `400` | The body isn't JSON, has another `schemaVersion`, lacks a part that the row needs, or contains more than a real report would |
| `404` | Any other address or method |
| `413` | More than 128 KB, or no stated size |
| `415` | A `Content-Type` that doesn't start with `application/json` |
| `429` | Too much in one minute, from one sender or from everybody together |
| `502` | Axiom refused the row, or didn't answer in time |

`wrangler.jsonc` sets both limits that answer `429`: one for each sender, and one that everybody shares. They count kilobytes a minute at one Cloudflare data centre, and they are approximate, because of [how Cloudflare counts](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/#accuracy). Only a report with a good body counts towards the shared one.

A flood of requests can use up [the free plan's 100,000 a day](https://developers.cloudflare.com/workers/platform/limits/), and no code here can stop it. The service then doesn't run until midnight UTC, and those reports never arrive.

## Deploy it

You need a Cloudflare account, an Axiom account, [Node.js](https://nodejs.org) 22.19 or later, and PowerShell 7.3 or later.

### Set up the accounts

Follow these steps in order, because the public address and the region are hard to change later.

1. Turn on [two-factor sign-in](https://developers.cloudflare.com/fundamentals/user-profiles/2fa/) for Cloudflare, and for the account that you sign in to Axiom with.
2. In Cloudflare, open `Workers & Pages` and read **Your subdomain**. It's part of the service's public address, so [change it](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) now if it says something about you. Each build of the mod keeps the address that it shipped with, so don't change the subdomain after a release.
3. When you create your Axiom organisation, choose its [region](https://axiom.co/docs/reference/edge-deployments). You can't change it later. Set `AXIOM_DOMAIN` in `wrangler.jsonc` to that region's domain.
4. In Axiom, create a dataset with the name `vanilla-plus-ui` and the kind **Events**.
5. Create two [API tokens](https://axiom.co/docs/reference/tokens), each for that dataset alone. A **Basic** token adds data, and the service uses it. An **Advanced** token that can only query is for reading. Copy each one when it appears, because Axiom shows it only once.

### Put the service online

Run these commands at the root of the repository.

```powershell
npm ci
npx wrangler login --use-keyring
npx wrangler secret put AXIOM_TOKEN
npx wrangler deploy
```

- `npm ci` installs [Wrangler](https://developers.cloudflare.com/workers/wrangler/), Cloudflare's deploy tool, at the version in `package.json`.
- `--use-keyring` encrypts your Cloudflare login, and stores its key in the system's keychain. If Wrangler warns that it can't use the keychain, it writes a plain text file.
- `secret put` asks for the **Basic** token. The first time, it also asks to create the Worker, so answer yes.
- `deploy` prints the service's address.

Change settings only in `wrangler.jsonc`, then deploy again. A deploy replaces what the dashboard changed in those settings, and keeps the token.

### After the deploy

Check the live address and both tokens with the steps in [Run the service](docs/running.md).

Then put the address in the mod, and release it. Until a build has the address, it doesn't send reports.

The same page has the queries that read the data, and the steps to switch the service off or replace its token.

## Change what it accepts

`FORMATS` in `src/worker.js` lists each address with the fields that it accepts.

- **To add a field,** add it to `FORMATS` and to the example file, then deploy. The mod can send it after that. Until the service knows a field, it drops it. A new field of a wrong round goes into `report`, so add it to `toRow` too if you want to search by it.
- **To add a mod,** add its addresses to `FORMATS`, and create a dataset with the same name as the mod. Axiom's free plan [limits the number of datasets](https://axiom.co/docs/reference/limits). A token's access can't change later, so [replace both tokens](docs/running.md#replace-the-token) with ones that cover every dataset. Then deploy.

## Development

The tests need only Node.js, because they run the service against a stand-in for Axiom.

```powershell
node --test
```

## Layout

Wrangler and npm look for their files at the root.

- `src/` holds the service.
- `tests/` holds the tests, an example of each body, and the reporter that prints results for the shared check.
- `docs/` holds the steps to run the service after its first deploy.
- `assets/readme/` holds this page's picture.
- `wrangler.jsonc` holds the service's settings.
- `package.json` and `package-lock.json` pin Wrangler and what it brings. The service itself doesn't need a package.
- `.githooks/` holds the leak guard hooks, described in its [README](.githooks/README.md).
- `.github/` holds the workflows and the versions of the shared checks from [`HaydenReeve/.github`](https://github.com/HaydenReeve/.github).

## Licence

This repository uses the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`).

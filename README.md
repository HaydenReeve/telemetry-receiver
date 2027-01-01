<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Each report passes six checks on its way to Axiom: address, type, size, sender, body, and a limit that all senders share. Each failed check answers with its own status code.">
</p>

# telemetry-receiver

This service collects reports from game mods, so that their authors can find and fix faults.

It's one [Cloudflare Worker](https://developers.cloudflare.com/workers/), which is a script that Cloudflare runs on each request. It checks each report and passes it on to [Axiom](https://axiom.co), a hosted log database. It keeps the token that adds data there, so no mod has to ship one.

A mod sends a report only after its player ticks a box.

## What it receives

It accepts reports from [Vanilla+ UI](https://github.com/HaydenReeve/sts2-vanilla-plus-ui), a Slay the Spire 2 mod that forecasts each round of a fight and shows a `?` when it isn't sure.

| Request | Body |
| --- | --- |
| `POST /v1/vanilla-plus-ui/mismatch` | One round that ended differently from the mod's forecast, with no `?` to warn of it, in the format of [`every-field.json`](tests/every-field.json) |
| `POST /v1/vanilla-plus-ui/error` | One error in the mod. If the game ended while the mod was working, the body instead names that work. Both use the format of [`every-error.json`](tests/every-error.json). |

A report of a wrong round has the HP, block, powers, relics, and orbs of everyone in the fight. It has the forecast, what happened, and the cards and hits behind the result. It also has the versions of the game and the mod, and the ID and version of each mod that changes gameplay.

A report of an error has the versions of the game and the mod. It also has what the error did to the mod, what the mod was doing, the exception types, and the stack trace as method names.

The service only receives data. Each of its answers is a bare status code.

## See it work

This made-up error, in the format of [`every-error.json`](tests/every-error.json), adds a `playerName`, which the service doesn't know:

```json
{
  "schemaVersion": 1,
  "modVersion": "0.1.2",
  "gameVersion": "v0.115.0",
  "playerName": "Alex",
  "effect": "switchedOff",
  "during": "Tick",
  "errors": ["System.InvalidOperationException"],
  "stack": ["VanillaPlusUI.Display.BarMarks.Add+31", "mod:SomeMod"]
}
```

The service sends this to Axiom as it is, without the `playerName`.

## What it keeps

For each request that it accepts, the service writes one row to the Axiom dataset named after the mod.

The service doesn't store anything itself.

- **Only known fields.** It drops every other field.
- **Only plain names.** A name, such as a relic's, can contain only the letters A to Z, digits, `_`, `.`, `+`, and `-`, up to 64 characters. The service replaces any other text in a name with `(removed)`. In the names of powers, it turns each space into `_`, and drops a name that still breaks the rule.
- **Only lines of code.** A line of an error can also contain `<`, `>`, `` ` ``, `|`, `,`, and `$`, and can start with `mod:`. It can have up to 200 characters. Each list of lines stops at 30.
- **IP address.** The service uses it to limit each sender, and passes on the report's known fields alone. Cloudflare's stored logs can record the address, so they're off.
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
5. Create a **Basic** [API token](https://axiom.co/docs/reference/tokens) for that dataset alone. It can add data and do nothing else. Name it after what uses it, such as `telemetry-receiver:vanilla-plus-ui:ingest`. Copy it when it appears, because Axiom shows it only once.

### Put the service online

Fork this repository and clone your fork. Then run these commands at its root for the first deploy.

```powershell
npm ci
npx wrangler login --use-keyring
npx wrangler secret put AXIOM_TOKEN
npx wrangler deploy
```

- `npm ci` installs [Wrangler](https://developers.cloudflare.com/workers/wrangler/), Cloudflare's deploy tool, at the version in `package.json`.
- `--use-keyring` encrypts your Cloudflare login, and stores its key in the system's keychain. If Wrangler warns that it can't use the keychain, it writes a plain text file.
- `secret put` asks for the token. The first time, it also asks to create the Worker, so answer yes.
- `deploy` prints the service's address.

### Deploy each merge

Cloudflare's [Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/) tests and deploys each push to `main`.

1. Merge any change that you made to `wrangler.jsonc`, because the next deploy uses the file on `main`.
2. In Cloudflare, open the Worker's **Settings**, go to **Builds**, and press **GitHub**.
3. Give Cloudflare's GitHub app access to your fork alone.
4. Save these settings:

	| Setting | Value |
	| --- | --- |
	| Production branch | `main` |
	| Build command | `node --test` |
	| Deploy command | `npx wrangler deploy` |
	| Builds for Preview branches | Off |
	| API token | The one that Cloudflare creates |

	The build command runs the tests before each deploy. Only `main` needs a build.
5. Run `npx wrangler logout`, because your login can change far more than this Worker.

Change the service's settings only in `wrangler.jsonc`, and merge the change. A deploy replaces what the dashboard changed in those settings, and keeps the token.

### After the deploy

Check the live address with the steps in [Run the service](docs/running.md).

Then put the address in your copy of the mod, and release it. Only a build with the address can send reports.

The same page has the steps to load the Axiom dashboard, the queries that read the data, and the steps to switch the service off or replace its token.

## Change what it accepts

In `src/formats.js`, `FORMATS` lists each address, and the lists above it name the fields of each body.

- **To add a field,** add it to its list in `src/formats.js` and to the example file, then merge the change. The mod can send it once that deploy finishes. Until the service knows a field, it drops it. A new field of a wrong round goes into `report`, so add it to `mismatchRow` too if you want to search by it.
- **To add a mod,** add its addresses, fields, and `dataset` name to `src/formats.js`, and create a dataset with the same name as the mod. Axiom's free plan [limits the number of datasets](https://axiom.co/docs/reference/limits). A token's access can't change later, so [replace the token](docs/running.md#replace-the-token) with one that covers every dataset. Then merge the change.

## Development

The tests need only Node.js, because they run the service against a stand-in for Axiom.

```powershell
node --test
```

## Layout

Wrangler and npm look for their files at the root.

- `src/` holds the service: `worker.js` answers each request, `formats.js` says what a body can contain, and `values.js` checks each value.
- `tests/` holds the tests, an example of each body, and the reporter that formats test results for the `Unit tests` check on pull requests.
- `docs/` holds the steps to run the service after its first deploy, and the Axiom dashboard.
- `assets/readme/` holds this page's picture.
- `wrangler.jsonc` holds the service's settings.
- `package.json` and `package-lock.json` pin Wrangler and what it brings. The service itself doesn't need a package.
- `.github/` holds the workflows, and pins the version of each check that comes from [`HaydenReeve/.github`](https://github.com/HaydenReeve/.github).

## Licence

This repository uses the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`).

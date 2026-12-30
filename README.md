# telemetry-receiver

This service receives reports from game mods, checks them, and passes them on to [Axiom](https://axiom.co), a hosted log database.

A mod sends a report only after its player ticks a box.

It's one [Cloudflare Worker](https://developers.cloudflare.com/workers/), which is a script that Cloudflare runs on each request. It keeps the token that adds data to Axiom, so no mod has to ship one.

## What it receives

It accepts one mod, [Vanilla+ UI](https://github.com/HaydenReeve/sts2-vanilla-plus-ui), which forecasts each round of a fight and shows a `?` when it isn't sure.

| Request | Body | Example |
| --- | --- | --- |
| `POST /v1/vanilla-plus-ui/mismatch` | One round that ended differently from the mod's forecast | [`every-field.json`](tests/every-field.json) |
| `POST /v1/vanilla-plus-ui/marks` | One fight's count of wrong rounds, and of right rounds that showed a `?` | [`every-count.json`](tests/every-count.json) |

No address gives any data back.

## What it keeps

For each request that it accepts, the service writes one row to the Axiom dataset named after the mod. It doesn't store anything itself.

- **Only known fields.** It builds each row from a fixed list of fields, and drops the rest. A name, such as a relic's, can contain only letters, digits, `_`, `.`, `+`, and `-`, up to 64 characters. Any other text there becomes `(removed)`. In the names of powers and causes, a space becomes `_`, and the service drops a name that still breaks the rule. It keeps the first 200 in each group. A count's rounds are whole numbers up to 1,000.
- **No IP address.** The service uses the address to limit each sender, and doesn't pass it on. Cloudflare's request logs can record it, so they're off.
- **Small fields and the whole report.** The charts use the small fields. The row of a wrong round also has the whole report as JSON, in `report`. To save storage, raise `WHOLE_ONE_IN` in `wrangler.jsonc`: at 10, about one row in ten keeps its `report`.
- **30 days.** Axiom's free plan deletes older rows.

Anyone can send a false report that looks real, so treat each one as a lead to confirm. A name can still spell a short sentence or a web address, so don't act on either. Give an AI agent only the token that reads.

## What it refuses

After any answer but `204`, the mod stops sending until the game next starts.

| Answer | Meaning |
| --- | --- |
| `204` | The row is in Axiom. |
| `400` | The body isn't JSON, has another `schemaVersion`, lacks a part that the row needs, has about 12,000 values or more, or would grow when the service rebuilds it |
| `404` | Any other address or method |
| `413` | More than 128 KB, or no stated size |
| `415` | A `Content-Type` other than `application/json` |
| `429` | At one Cloudflare data centre, more than about 500 KB in a minute from one sender, or 2,000 KB from everybody |
| `502` | Axiom refused the row, or didn't answer within 4 seconds |

Both limits are approximate, because of [how Cloudflare counts](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/#accuracy). Each request counts as 1 KB or more, and only an accepted one counts towards the limit for everybody.

A flood of requests can use up [the free plan's 100,000 a day](https://developers.cloudflare.com/workers/platform/limits/), and no code here can stop it. Cloudflare then refuses every request until midnight UTC, and those reports are lost.

## Deploy it

You need a Cloudflare account, an Axiom account, [Node.js](https://nodejs.org) 22.19 or later, and PowerShell 7.3 or later.

### Set up the accounts

Follow these steps in order, because the public address and the region are hard to change later.

1. Turn on [two-factor sign-in](https://developers.cloudflare.com/fundamentals/user-profiles/2fa/) for Cloudflare, and for the account that you sign in to Axiom with.
2. In Cloudflare, open `Workers & Pages` and read **Your subdomain**. It's part of the service's public address, so [change it](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) now if it says something about you. Each build of the mod keeps the address that it shipped with, so don't change the subdomain after a release.
3. When you create your Axiom organisation, choose its [region](https://axiom.co/docs/reference/edge-deployments). You can't change it later. The file `wrangler.jsonc` has the domain of the US one, so set `AXIOM_DOMAIN` there if you choose another.
4. In Axiom, create a dataset with the name `vanilla-plus-ui` and the kind **Events**.
5. Create two [API tokens](https://axiom.co/docs/reference/tokens), each for that dataset alone. A **Basic** token adds data, and the service uses it. An **Advanced** token that can only query is for reading. Copy each one when it appears, because Axiom shows it only once.

### Put the service online

Run these at the root of the repository.

```powershell
npm ci
npx wrangler login --use-keyring
npx wrangler secret put AXIOM_TOKEN
npx wrangler deploy
```

- `npm ci` installs [Wrangler](https://developers.cloudflare.com/workers/wrangler/), Cloudflare's deploy tool, at the version in `package.json`.
- `--use-keyring` stores your Cloudflare login in the system's keychain, and not in a plain text file.
- `secret put` asks for the **Basic** token. The first time, it also asks to create the Worker, so answer yes.
- `deploy` prints the service's address.

Change settings only in `wrangler.jsonc`, then deploy again. Each deploy overwrites the changes made on Cloudflare's dashboard.

## Check it live

These checks add one report and one count to the dataset.

Put your own address in the first line. Each comment gives the answer to expect.

```powershell
$mod = 'https://telemetry-receiver.<your subdomain>.workers.dev/v1/vanilla-plus-ui'
$check = '-s', '-w', '%{http_code}\n', '-H', 'Content-Type: application/json'

# A report and a count: 204 and 204.
curl @check --data-binary '@tests/every-field.json' "$mod/mismatch"
curl @check --data-binary '@tests/every-count.json' "$mod/marks"

# A body that isn't JSON: 400.
curl @check --data 'hello' "$mod/mismatch"

# The licence four times over, which is more than 128 KB: 413.
$large = @('--data-binary', '@LICENSE') * 4
curl @check @large "$mod/mismatch"

# A burst from one sender: 400 about 15 times, then 429.
curl @check --data-binary '@LICENSE' "$mod/mismatch?[1-60]"
```

Cloudflare's count is approximate, so send the burst again if it doesn't reach `429`.

### Check the tokens

These checks show that each token does only its own job. Use the domain from `AXIOM_DOMAIN`.

```powershell
$axiom = 'https://us-east-1.aws.edge.axiom.co/v1'
$add = Read-Host -MaskInput 'The token that adds data'
$read = Read-Host -MaskInput 'The token that reads data'
$query = '{"apl": "[''vanilla-plus-ui''] | limit 5", "startTime": "now-1d", "endTime": "now"}'

# The token that adds data can't read: 403.
curl @check -H "Authorization: Bearer $add" --data $query "$axiom/query/_apl?format=tabular"

# The token that reads can't add data: 403.
curl @check -H "Authorization: Bearer $read" --data '[{"note": "test"}]' "$axiom/ingest/vanilla-plus-ui"

# The token that reads can read: the two rows, then 200.
curl @check -H "Authorization: Bearer $read" --data $query "$axiom/query/_apl?format=tabular"
```

Then check that neither row contains your IP address.

## Read the data

Paste a query into the **Query** tab in Axiom.

A row with `rounds` is a count, and any other row is a report.

### Wrong numbers with no `?`

This query shows what was in the fight when a number was wrong with no `?` to warn the player.

```kusto
['vanilla-plus-ui']
| where noQuestionMark == true
| mv-expand inTheFight to typeof(string)
| summarize reports = count() by inTheFight, modVersion
| order by reports desc
```

### Wrong and marked rounds

This query adds up each release's rounds, the wrong ones, and the right ones that showed a `?`.

```kusto
['vanilla-plus-ui']
| where isnotnull(rounds)
| summarize rounds = sum(rounds), wrong = sum(wrongRounds), marked = sum(markedRounds) by modVersion
```

### Causes of a `?`

This query shows what causes the most `?` marks. The example count gives 12 and 7.

```kusto
['vanilla-plus-ui']
| where isnotnull(rounds)
| mv-expand causes to typeof(string), causeRounds to typeof(long)
| summarize rounds = sum(causeRounds) by causes
| order by rounds desc
```

## Switch it off

Set `workers_dev` to `false` in `wrangler.jsonc`, and deploy.

Each installed mod then stops at its next report, and tries again when the game next starts. To switch the service on at the same address, set `workers_dev` back to `true` and deploy.

Cloudflare's dashboard has a [**Disable** button](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/#disabling-workersdev-in-the-dashboard) that works faster, but the next deploy switches the service on again.

## Replace the token

Replace it when a row appears in Axiom that the service couldn't have written.

One sign is a field that isn't in `src/worker.js`. Axiom adds `_time` and `_sysTime` itself.

1. In Axiom, create another **Basic** token for the same dataset.
2. Run `npx wrangler secret put AXIOM_TOKEN`, which asks for the new token. The service uses it straight away.
3. Delete the old token in Axiom.

## Change what it accepts

`FORMATS` in `src/worker.js` lists each address with the fields that it accepts.

- **To add a field,** add it to `FORMATS` and to the example file, then deploy. The mod can send it after that. Until the service knows a field, it drops it.
- **To add a mod,** add its addresses to `FORMATS`, and create a dataset with the same name as the mod. A token's access can't change later, so [replace the token](#replace-the-token) with one that covers every dataset. Then deploy.

## Development

The tests need only Node.js, because they run the service against a stand-in for Axiom.

```powershell
node --test
```

## Layout

Each file is where its tool looks for it by default.

- `src/` holds the service.
- `tests/` holds the tests, an example of each body, and the reporter that prints results for the shared check.
- `wrangler.jsonc` holds the service's settings. Wrangler looks for it at the root.
- `package.json` and `package-lock.json` pin Wrangler and what it brings. The service itself doesn't need a package.
- `.githooks/` holds the leak guard hooks, described in its [README](.githooks/README.md).
- `.github/` holds the workflows and the versions of the shared checks from [`HaydenReeve/.github`](https://github.com/HaydenReeve/.github).

## Licence

This repository uses the GNU Affero General Public License, version 3 only (`AGPL-3.0-only`). See [LICENSE](LICENSE).

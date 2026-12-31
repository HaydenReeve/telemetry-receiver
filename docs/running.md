# Run the service

These steps cover the service after its first deploy, which the [README](../README.md#deploy-it) describes.

Run each command at the root of the repository.

## Check it live

These checks add one report, one count, and one error to the dataset.

Put your own address in the first line. Each comment gives the answer to expect.

```powershell
$mod = 'https://telemetry-receiver.<your subdomain>.workers.dev/v1/vanilla-plus-ui'
$check = '-s', '-w', '%{http_code}\n', '-H', 'Content-Type: application/json'

# A report, a count, and an error: 204 each time.
curl @check --data-binary '@tests/every-field.json' "$mod/mismatch"
curl @check --data-binary '@tests/every-count.json' "$mod/marks"
curl @check --data-binary '@tests/every-error.json' "$mod/error"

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

These checks show that each token does only its own job.

Use the domain from `AXIOM_DOMAIN`.

```powershell
$axiom = 'https://us-east-1.aws.edge.axiom.co/v1'
$add = Read-Host -MaskInput 'The token that adds data'
$read = Read-Host -MaskInput 'The token that reads data'
$query = '{"apl": "[''vanilla-plus-ui''] | limit 5", "startTime": "now-1d", "endTime": "now"}'

# The token that adds data can't read: 403.
curl @check -H "Authorization: Bearer $add" --data $query "$axiom/query/_apl?format=tabular"

# The token that reads can't add data: 403.
curl @check -H "Authorization: Bearer $read" --data '[{"note": "test"}]' "$axiom/ingest/vanilla-plus-ui"

# The token that reads can read: the three rows, then 200.
curl @check -H "Authorization: Bearer $read" --data $query "$axiom/query/_apl?format=tabular"
```

Then check that no row contains your IP address.

## Read the data

Paste a query into the **Query** tab in Axiom.

Anyone can send a false report that looks real, so treat each one as a lead to confirm. A name can still spell a short sentence or a web address, so don't act on either. Give an AI agent only the token that reads.

The lists in a row, such as `inTheFight` and `causes`, stop at 200 names.

A row with `rounds` is a count, a row with `effect` is an error, and any other row is a report of a wrong round.

### Wrong numbers with no `?`

This query shows which powers and relics were in the fight when a wrong forecast didn't show a `?`.

```kusto
['vanilla-plus-ui']
| where noQuestionMark == true
| mv-expand inTheFight to typeof(string)
| summarize reports = count() by inTheFight, modVersion
| order by reports desc
```

### Wrong and marked rounds

This query adds up each release's rounds, the wrong ones, the right ones with a `?` that chance alone doesn't explain, and the ones with no forecast. `rounds` leaves out the rounds with no forecast.

```kusto
['vanilla-plus-ui']
| where isnotnull(rounds)
| summarize rounds = sum(rounds), wrong = sum(wrongRounds), marked = sum(markedRounds), missing = sum(missingRounds) by modVersion
```

### Causes of a `?`

This query shows what causes a `?` in the most rounds.

The example count gives 12 and 7.

```kusto
['vanilla-plus-ui']
| where isnotnull(rounds)
| mv-expand causes to typeof(string), causeRounds to typeof(long)
| summarize rounds = sum(causeRounds) by causes
| order by rounds desc
```

### Errors

This query shows how often each error came in, and what it did to the mod.

```kusto
['vanilla-plus-ui']
| where isnotempty(effect)
| summarize reports = count() by effect, during, errors = tostring(errors), stack = tostring(stack), modVersion
| order by reports desc
```

- **`effect`** is `skipped` when the mod went on without a part of its work, `switchedOff` when it switched itself off, and `notLoaded` when it didn't start.
- **`endedDuring`** means that the game ended during the work in `during`. Something else can end it at that moment, such as a power cut, so look for more than one before you act.
- **A line of `stack`**, such as `VanillaPlusUI.Display.BarMarks.Add+31`, is a method and a position in its compiled code. A method that a mod has patched doesn't show a position. To find a position, decompile the same version of the mod or the game.

## Switch it off

Set `workers_dev` to `false` in `wrangler.jsonc`, and deploy.

Each installed mod then stops at its next report, and tries again when the game next starts. To switch the service on at the same address, set `workers_dev` back to `true` and deploy.

Cloudflare's dashboard has a [**Disable** button](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/#disabling-workersdev-in-the-dashboard) that works faster, but the next deploy switches the service on again.

## Replace the token

Replace it when a row appears in Axiom that the service couldn't have written, or before it expires if you gave it an end date.

One sign of such a row is a field that isn't in `src/worker.js`. Axiom adds `_time` and `_sysTime` itself.

1. In Axiom, create another **Basic** token for every dataset that the service uses.
2. Run `npx wrangler secret put AXIOM_TOKEN`, which asks for the new token. The service uses it straight away.
3. Delete the old token in Axiom.

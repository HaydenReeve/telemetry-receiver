# Run the service

These steps cover the service after its first deploy, which the [README](../README.md#deploy-it) describes.

Run each command at the root of the repository.

## Check it live

These checks add one report and one error to the dataset.

Put your own address in the first line. Each comment gives the answer to expect.

```powershell
$mod = 'https://telemetry-receiver.<your subdomain>.workers.dev/v1/vanilla-plus-ui'
$check = '-s', '-w', '%{http_code}\n', '-H', 'Content-Type: application/json'

# A report and an error: 204 each time.
curl @check --data-binary '@tests/every-field.json' "$mod/mismatch"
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

### Check the rows and the token

This query shows the report and the error in Axiom's **Query** tab.

```kusto
['vanilla-plus-ui']
| limit 5
```

1. Check that no row contains your IP address.
2. Open the token under **Settings**, **API tokens**. Its permissions should read **Basic**, with `vanilla-plus-ui` as its only dataset.

## Read the data

Paste a query into the **Query** tab in Axiom.

Anyone can send a false report that looks real, so treat each one as a lead to confirm. A name can still spell a short sentence or a web address, so don't act on either.

An AI agent can read the data through [Axiom's MCP server](https://axiom.co/docs/console/intelligence/mcp-server). The agent then acts as you. In the agent's settings, block the Axiom tools that change or delete things.

The lists in a row, such as `inTheFight` and `mods`, stop at 200 names.

A row with `effect` is an error, and any other row is a report of a wrong round.

### Wrong numbers

This query counts the reports of wrong rounds for each power and relic in the fight.

```kusto
['vanilla-plus-ui']
| where isempty(effect)
| mv-expand inTheFight to typeof(string)
| summarize reports = count() by inTheFight, modVersion
| order by reports desc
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

## The dashboard

[`dashboard.json`](dashboard.json) defines an Axiom dashboard of the reports from the last 30 days.

| Chart | What it tells you |
| --- | --- |
| **Versions reporting** | Whether reports arrive, from which versions of the mod and the game, and when the last one came. |
| **Wrong forecasts** | What the mod thought likeliest and what happened, for the creatures in the 50 most recent wrong rounds. `on its own` means that no outcome of the forecast fits that creature. `only with the others` means that each creature fits alone, but not all together. |
| **Powers, relics, and mods** | Which were in the most wrong rounds. |
| **Cards that acted after the turn ended** | Which cards dealt damage, gave block, or finished playing between the end of the players' turn and the result. The rows don't hold the cards that players played before that. |
| **Errors** | How often each error came in, and from which version. |

The mod reports only rounds that it got wrong without showing a `?`, so a high count doesn't mean a high failure rate. A relic that many players hold can top a list for that alone.

**Wrong forecasts** and **Cards that acted after the turn ended** read `report`. If you raise `WHOLE_ONE_IN` in `wrangler.jsonc` above 1, some rows have no `report`, and both charts miss them.

### Load it

These steps send the file to Axiom's API, because Axiom's documentation describes no way to import a dashboard file on its website.

1. In Axiom, press **New API token** under **Settings**, **API tokens**.
2. Name the token `dashboard:load`, with an end date of the next day.
3. In **Permissions**, choose **Advanced**.
4. In **Advanced permissions**, choose **Custom**.
5. Under `Organization`, give **Dashboards** the **Create** and **Update** permissions, and nothing else.
6. Press **Create token**.
7. Copy the token.
8. Run these commands in PowerShell 7, from the root of the repository. They ask for the token, then print `created`, or `updated` the next time.

	```powershell
	$body = @{
	    uid = 'vanilla-plus-ui'
	    overwrite = $true
	    dashboard = Get-Content -Raw docs/dashboard.json | ConvertFrom-Json
	} | ConvertTo-Json -Depth 10
	$send = @{
	    Uri = 'https://api.axiom.co/v2/dashboards'
	    Method = 'Post'
	    ContentType = 'application/json'
	    Body = $body
	    Authentication = 'Bearer'
	    Token = Read-Host -AsSecureString 'Token'
	}
	(Invoke-RestMethod @send).status
	```

9. Delete the token in Axiom.
10. In **Dashboards**, press **Vanilla+ UI reports**. Loading the file again replaces any change that you made to the dashboard in Axiom.

## Switch it off

Set `workers_dev` to `false` in `wrangler.jsonc`, and merge the change.

Each installed mod then stops at its next report, and tries again when the game next starts. To switch the service on at the same address, set `workers_dev` back to `true` and merge that.

Cloudflare's dashboard has a [**Disable** button](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/#disabling-workersdev-in-the-dashboard) that works faster, but the next deploy switches the service on again.

## Replace the token

A row in Axiom that the service couldn't have written means that someone else has the token. Replace the token then. If you gave it an end date, also replace it before that date.

One sign of such a row is a field that isn't in `src/formats.js`. Axiom adds `_time` and `_sysTime` itself.

1. In Axiom, create another **Basic** token for every dataset that the service uses.
2. Run `npx wrangler login --use-keyring`.
3. Run `npx wrangler secret put AXIOM_TOKEN`, which asks for the new token. The service uses it straight away.
4. Run `npx wrangler logout`.
5. Delete the old token in Axiom.

# Update logs from older releases

Used by `tests/sim/delivery-faults.test.js` ("history from …"). Each
`.json.gz` is one seeded session (seed 12) played by that release's own
handlers through the `tests/sim/_sim.js` driver: Alice plays, Bob joins, Alice
plays on. Fields:

- `updates`: every update payload in the chat, in order (what a messenger stores)
- `finals`: `persistentView` of each player's state after a cold start + `loadGame`
- `now`: the game clock at that moment
- `save`: the save file Alice exported at the end (`exportSave`)

| file | release | wire format |
| --- | --- | --- |
| `release-v0.5.0.json.gz` | v0.5.0 (v0.4.0 sends the same shapes) | no `seq`, no `id`; chargePerp carries `cashDelta`/`xpInc` and token snapshots; integrate sends whole token nodes |
| `master-142fd2a.json.gz` | master after #388, before #387 | `seq` + `id`, legacy charge/integrate shapes |

## Regenerating

`generate.js.txt` is the generator. In a checkout of the release:

```sh
git worktree add /tmp/wt <tag-or-commit>
cp tests/sim/_sim.js /tmp/wt/tests/sim/_sim.js   # the driver, if the release lacks it
cp tests/sim/fixtures/generate.js.txt /tmp/wt/tests/sim/gen-fixture.test.js
ln -s "$PWD/node_modules" /tmp/wt/node_modules
# The fixtures were made with collectPerp weighted 12 and integrateCollected 25
# in the copied _sim.js ACTIONS, so the log has integrations in it.
(cd /tmp/wt && FIXTURE_SEED=12 FIXTURE_RELEASE=<name> FIXTURE_OUT=/tmp/out.json npx vitest run tests/sim/gen-fixture.test.js)
gzip -9 -c /tmp/out.json > tests/sim/fixtures/<name>.json.gz
```

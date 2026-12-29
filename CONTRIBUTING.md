# Table tools development

Use Node.js 24 and run `npm ci`. Run `npm run check` and `npm test` for Biome and the unit tests. Run `python3 -m unittest discover -s .github/scripts` to test packaging and release recovery.

## Foundry integration

The suite writes to a disposable copy of the `mcp-test` world. On an isolated Linux runner, set `FOUNDRY_MAIN` to the Foundry 14 `main.mjs` path and `FOUNDRY_SEED` to an offline test data directory. It needs `Config/license.json`, `Data/systems/dnd5e`, and `Data/worlds/mcp-test`. Use a test GM named `Gamemaster`. Keep the seed offline while copying it.

Run `bash .github/scripts/integration.sh` with Chromium, curl, jq, Python 3, and unzip installed. The script starts Foundry on port 31099 with the packaged module and discards the copy on exit. Set `FOUNDRY_PASSWORD` if the test GM requires one.

For GitHub Actions, use an isolated ephemeral runner labeled `foundry-test` with those paths set. Restrict the runner group to the trusted integration workflow on `main`. Set the optional `FOUNDRY_TEST_PASSWORD` secret. Choose **Actions → Foundry integration → Run workflow** on `main`.

Run the [settings migration checks](docs/settings-migration.md) separately when changing world defaults.

## Releases

Squash merges use the PR title for the changelog. Before 1.0, `fix:` and `feat:` ship a patch. Use `feat!:` for a minor release. Release PRs merge automatically after required checks pass. For multiple entries, use a [commit override](https://github.com/googleapis/release-please#how-can-i-fix-release-notes) in the PR body.

The workflow checks the tagged source, builds and attests the ZIP and manifest, then publishes the draft. To resume an interrupted upload, run **Actions → Release → Run workflow** on `main` with its existing tag, including the `v`. Recovery refuses published tags and conflicting assets.

Verify a download with `gh attestation verify module.zip -R echo8134/foundry-my-modules`.

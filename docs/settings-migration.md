# Test the settings migration

Run `node e2e/settings-lifecycle.e2e.mjs <stage>` against disposable dnd5e worlds. Give each test server its own copy of the system. Keep the same world data between stages of each test.

1. In a new world, run `install`. Restart the server and run `restart`.
2. In another new world with module 0.10.25, run `current` to save a mix of defaults and custom options. Install the new module, restart Foundry, and run `upgrade`. This checks the migration and changes several settings. Advance the test manifest version, restart Foundry, and run `later` to check those changes survived.
3. Run `import`, `player-first` and `two-gms` in separate fresh worlds with the new module installed and inactive. These tests cover imported flags, a player's saved preference before the first GM loads the module, and a second GM joining during migration.
4. Run `writer-left` and `writer-reload` in separate fresh worlds. Both check that a connected GM finishes an interrupted migration without reloading.
5. In two more fresh worlds, run `pending-save` and `pending-render`. The first saves an edit in **Configure Settings** while another GM is still saving defaults. The second finishes migration while the form opens.

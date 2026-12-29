# Quest journal fields

## Data model

A quest is an ordinary `JournalEntry`, so the bridge's generic `create_documents` and `update_documents` can write it without a tool of its own, and Foundry's own permissions decide who sees it.

- **Where:** a journal folder named by the world setting `questFolder` (default "Quests"). The module creates it on first use (GM only).
- **Quest data:** the flag `flags.foundry-my-modules.quest`:

```js
{
  status: "active" | "available" | "completed" | "failed" | "hidden", // hidden: the GM's alone
  giver: { name: "Carolyn", img: "path/to/portrait.webp", uuid: "Actor.abc" | null },
  objectives: [            // ordered; nesting is one level of children
    { id: "find-herb", text: "Finde das Fieberkraut", done: false, hidden: false,
      children: [{ id: "ask-sulwotik", text: "...", done: false, hidden: false }] }
  ],
  rewards: [               // an item to drag onto a sheet, or a line of text
    { id: "r1", uuid: "Item.xyz" | null, text: "50 Gold", hidden: false, locked: true }
  ],
  parent: "JournalEntry.<id>" | null,   // a sub-quest names its parent quest
  personal: [],            // user ids who may see it; empty means every player
  primary: false,          // at most one quest is primary at a time
  source: "The Baker's Husband" | null, // the vault's key for the sync; never shown
  sort: 0
}
```

- **Text:** the journal's pages. New quests have a public description page and a private GM notes page. The `flags.foundry-my-modules.questPage` values `description` and `gmNotes` identify them across client languages and after renaming. More pages are allowed and shown in order.
- **Visibility:** Players have no access to hidden quests. Other quests grant Observer to the players in `personal`, or to all players if the list is empty. A hidden objective stays in the journal data. Keep secrets in the GM notes page.
- **IDs:** Use stable objective and reward IDs. See [the scripting guide](table-tools-spec.md#write-a-quest-from-a-script) for updates that preserve progress.

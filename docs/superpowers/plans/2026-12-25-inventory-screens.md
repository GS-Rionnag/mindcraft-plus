# Inventory screens: plan

Goal: the bot uses inventory screens as a person does. It opens them, moves the cursor to a slot along a smooth path and
clicks, and it loses nothing when a click goes wrong, the inventory is full or the owner takes over.

## The mod, `mindcraftplus.client.screen`

- `CursorPath`: the way of the cursor for one move, without game objects. Faster over long ways, slightly bent, varied.
- `ScreenReader`: the open screen as JSON. Text others wrote (names of chests and items) is marked as such.
- `Screens`: which screen is the bot's, and what is being clicked. A screen is the bot's only when the bot asked for one
  just before. Any other makes it wait, as before.
  - Where the slots are is found by asking the screen which slot is under a point (`getHoveredSlot`, which only reads), so
    any GUI scale, window size and an open recipe book are right. Each click is made only with the cursor over its slot.
  - `leave()` closes the bot's screen within the tick in which the owner takes over. The server puts the cursor's and the
    crafting grid's items back if there is room; when there is not, they are first clicked into a slot that takes them.
    If there is none, the screen stays open and the owner is told.
  - The input with which the owner took over goes no further when a screen of the bot was open: it was not meant for the
    world behind it.

## Node

- `client_body.js`: `screen()`, `clickSlot(index, {button, shift, times})`, `openInventory()`, `containerOpens()`,
  `closeScreen()`. Protocol 3.
- `skills/screen.js`: working in a screen. Every click is compared with what the game's rules say it must give, with one
  way back: put down what is on the cursor and look again.
- `skills/container.js`: getting to a chest, table or furnace and opening it.
- `skills/items.js`: equip, discard, viewChest, takeFromChest, putInChest. `skills/craft.js`: craftRecipe, smeltItem,
  clearFurnace.
- `recipes.js` with `recipes-26.1.2.json`: recipes, smelting and fuel. minecraft-data has too little, see below.

## Recipes

minecraft-data 3.120.0 has data for 26.1. Compared with the recipe files of the 26.1.2 game, 91 of 887 results are wrong or
too narrow: where an ingredient without a shape can be one of several, it knows only the first (planks only from a log, not from wood or
stripped logs; dyeing only from one colour). Dyed shulker boxes and bundles are missing, and there is nothing on smelting.
So the table is made from the game's own files with `node tests/make_recipes.js <folder>`, where the folder
is `data/minecraft` unpacked from the game's jar.

## Tests

- Unit: the cursor path and the guard in Java; clicks, skills and recipes in Node on a simulated screen with the game's rules.
- `tests/client/`: each scene in a real client in survival, at least 5 times, items counted on the server before and after,
  at two GUI scales and window sizes.

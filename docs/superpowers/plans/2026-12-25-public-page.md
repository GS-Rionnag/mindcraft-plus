# The public page: the tests and films for everyone to see, and nothing else

What it is for and how it works: "The public page" in `tests/wall/README.md`.

1. **A program of its own**, `public.js` on 8610. It reads the owner's page on 8600 as a browser on this PC does, and has no code that
   writes notes, mails or gives orders.
2. **One gate.** `public_view.js` says which fields there are and of what kind each is. Everything that goes out is built anew through it, and
   each text in it goes through `public_words.js`.
3. **Names made up.** Films and pictures lie in memory or in a folder of the program, under names made from what is in them. A visitor's
   address is only looked up in a list.
4. **Many visitors.** Pictures at most once a second for each game, the same for all; limits by visitor, for all, and in bytes a second.
5. **The owner's side.** `public_switch.js` in the server on 8600: on or off, who watches, what is hidden and what is held back. The two
   programs talk through two small files.
6. **Shown to work.** Unit tests, a search through all it answers with real data, 200 visitors while a game runs, pictures of the page.

Not here: the tunnel, DNS and Cloudflare. That comes after a security review.

# Akin

A word-grouping puzzle for the browser. Every board hides a set of groups; you sort the tiles
into them. Boards run from 3×3 to 10×10, in four difficulties, with a new puzzle whenever you
want one.

> [!WARNING]
> Akin was written by an AI, and nobody has audited the code or proofread the puzzles by hand.
> Read the [AI Disclaimer](#ai-disclaimer) and [Dead Dove: Do Not Eat](#dead-dove-do-not-eat)
> before you rely on any of it.

Akin is its own game in the same family as the *Only Connect* wall and the newspaper puzzles
that followed it. It is not affiliated with any of them and uses none of their puzzles.

## Play it

Open `index.html`. There is nothing to install or build, and no server is needed.

## Put it on GitHub Pages

1. Create a repository and push this folder to it:
   ```sh
   git init && git add . && git commit -m "Akin"
   git branch -M main
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
2. On GitHub: **Settings → Pages → Build and deployment → Deploy from a branch**, pick `main`
   and `/ (root)`.
3. The game appears at `https://<you>.github.io/<repo>/` a minute later.

Once it is hosted, puzzle links work, and the game installs to a phone's home screen and plays
offline.

## What is in it

- **Sizes** 3×3 to 10×10. Mistakes allowed: four, or one per group on bigger boards.
- **Difficulty**: Beginner (plain categories, no overlaps), Easy, Medium (missing words, rhymes,
  a few red herrings) and Hard (planned decoys, double meanings, harder wordplay).
- **A daily, with a calendar**. One 4×4 a day, the same for everyone: gentlest on Monday, hardest
  at the weekend. The calendar keeps your results and your streak, opens any earlier day to play
  or to look at its finished board again, and holds on to a daily you left unfinished.
- **Puzzle codes**. Every puzzle has a short code and a link that reproduce it exactly. Any word
  works as a seed. Each size and difficulty also has a puzzle of its own for any date.
- **Make your own**. Write the groups, copy the link. The answers are compressed and scrambled
  inside the link, so it does not give them away. Groups and group size can differ (2 to 10 each).
  Puzzles you are writing can be saved in the browser under "My puzzles", finished or not, and a
  code or link loads its puzzle back into the editor.
- **Timer** that can be hidden, pauses, and stops when the window loses focus. While paused the
  board is blurred and hidden. Both behaviours can be switched off.
- **Organize**, on every board: lines up the tiles you have selected at the top, side by side,
  and leaves the rest in the order they were in. Tiles tagged with markers are lined up too, each
  marker in a row of its own.
- **Sorting tools** for big boards: drag tiles to swap them, tag candidate groups with numbered
  markers, and highlight every tile containing some letters.
- **Feedback**: how many tiles a near miss was off by, a permanent list of guesses, stepped hints,
  and the option to keep playing after running out of mistakes.
- **History**. Everything done to the tiles is listed under the board, a line a move: selecting,
  swapping, shuffling, organizing, marking. Press a line (or Z and Y) to put the tiles back as they
  were then, or go forward again. Guesses and hints are listed too but are never taken back, so
  mistakes stay counted. The list is kept with the game between visits.
- **Results** with time, a shareable emoji grid, and statistics kept on the device.
- **Colours** are computed per puzzle: the set whose closest pair is furthest apart, for typical
  vision and for simulated red-green colour blindness. Each group also has a shape.
- Keyboard play, screen-reader labels, dark mode, reduced motion. No tracking, no network calls.

## How puzzles are made

`js/bank.js` holds about 930 categories covering some 7,000 tiles:

| Kind | Example | Source |
| --- | --- | --- |
| Categories and synonym sets | Fruits, Slang for money | written out, not mined (`tools/bank/`) |
| Fill in the blank | ___ BALL, FIRE ___ | mined from a dictionary and phrase counts, then curated |
| Twists on a category | Start with a body part, Hidden animals, Anagrams of fruits | mined from seed lists |
| Rhymes | Rhyme with YOU | pronouncing dictionary |
| Letter patterns | Double Z, RA•E, Start with STR | word list |
| Letter tricks | Palindromes, No A, E, I, O or U | word list |
| Wordplay lore | Silent B, Homophones of animals | written out, not mined |

The generator (`js/engine.js`) picks categories to suit the difficulty, then deals tiles so that
**every board has exactly one solution**. It knows every category each tile could belong to, and
only allows overlaps that point one way: a tile may also fit a later group, never an earlier
one, so no two tiles can swap places. `tools/test.mjs` re-checks a sample of boards by brute
force.

Difficulty comes from overlap, not obscure words. Hard boards plan a decoy first: an absent
category (say, Birds) whose members are scattered through other groups under their other meanings.

## Layout

```
index.html          the page
css/style.css
js/bank.js          generated category bank
js/engine.js        generator, codes, colours, rules (no DOM)
js/app.js           interface
sw.js               offline cache
tools/              everything used to build the bank, and the tests (not needed to play)
```

## What the browser keeps

Everything is in `localStorage`, on the device, under these names. Nothing is sent anywhere.

| Name | What |
| --- | --- |
| `akin.settings` | settings, and the size and difficulty last chosen |
| `akin.game` | the puzzle on the board, how far it has got, and its history (up to 200 moves) |
| `akin.stats` | statistics for generated puzzles |
| `akin.daily` | the calendar: for each date the first result, its finished board (packed small), and any daily put aside unfinished; plus the streak |
| `akin.draft` | the puzzle in the editor |
| `akin.sets` | "My puzzles": the puzzles saved from the editor |

The daily for a date is `Akin.dailyPlan(date)` in `js/engine.js`: a 4×4 with no US-only trivia,
its difficulty set by the weekday. The streak counts dailies solved within the mistake limit on
their own day; an earlier day played late goes in the calendar but leaves the streak alone, and
playing a day a second time changes nothing that was recorded.

## Tests

```sh
node tools/test.mjs          # the generator, codes and rules
node tools/page.test.mjs     # the interface: the daily, its calendar, the puzzle maker
node tools/page2.test.mjs    # more of it: hints, midnight, sharing, the limits on what is kept
```

Deno runs them as well (`deno run -A tools/test.mjs`). The page tests run the real `js/app.js`
against a small stand-in for the browser (`tools/page-stub.mjs`) with a clock that can be moved.
It has no layout engine, so they check behaviour (what a press does, what is stored, what the
calendar shows) and say nothing about looks.

## Changing the word bank

The bank is built from the text files in `tools/bank/` and `tools/curation.txt`, plus open word
data that is downloaded, not committed.

```sh
sh tools/fetch-sources.sh         # about 40 MB into tools/sources (git-ignored)
node tools/build.mjs              # or: deno run -A tools/build.mjs
node tools/test.mjs               # or: deno run -A tools/test.mjs
```

The category files explain their own format at the top of `tools/bank/01-nature.txt`. The build
writes `tools/report.txt`, a readable listing of every category, for review.

Puzzle codes are tied to the bank. After changing it, raise `BANK_VERSION` in `tools/build.mjs`:
old codes are then refused with a clear message instead of quietly opening a different puzzle.
The daily for each date changes with the bank too: results already in the calendar stay, but
their finished boards can no longer be shown.

## Known limits

- Rhymes and homophones follow General American pronunciation. Sets that depend on accent
  (BATH/MATH, MERRY/MARRY) are left out, but a few may still feel off elsewhere.
- "Exactly one solution" is relative to what the bank knows. A tile with a meaning the bank has
  not been told about could look at home in another group.
- Categories marked as US-specific (states, presidents, baseball) are only dealt when that option
  is on.

## AI Disclaimer

- **The code is machine-written.** The puzzle generator, the link codes, the colour search, the
  interface, the styling and the build tools were all written by a large language model. So was
  this README.
- **So are the puzzles.** The category lists in `tools/bank/` were written by the model, and it
  decided what to keep from the groups it mined. The word data underneath is not AI-made (see
  [Word data](#word-data)), but no person chose or proofread what the game deals.
- **So is the look.** The icon, the group shapes, the palette and the layout come from AI-written
  code. No image generators were involved.
- **The human part was direction.** I chose what to build and set the constraints. I did not
  write this code or these word lists.
- **The checking was done by AI too.** The test script, and the claims in this README about what
  it proves, were written by the same kind of model that wrote the game.

If you don't want AI-generated software, this repo isn't for you.

## Dead Dove: Do Not Eat

The label on the bag is accurate. If you open it anyway and find exactly what it says, I don't
know what you expected.

- **It looks more finished than it is.** Themes, a tidy interface, an offline mode: the polish is
  the most convincing thing here, and it says nothing about whether the puzzles underneath hold
  up.
- **Nobody has proofread the word bank.** About 930 categories and 7,000 tiles were written or
  mined by machine. Expect some that are wrong, strained or dated, and a lean towards American
  English. There is a filter for offensive words; do not assume it caught everything.
- **"Exactly one solution" only goes as far as the word bank.** The generator and the test both
  judge a board by what the bank knows about each word, and the test only samples. A meaning the
  bank was never told about is invisible to both, and nobody has measured how often that happens.
- **The difficulty labels are a recipe, not a measurement.** They set which kinds of group are
  mixed and how many overlaps are planted. Nobody has checked them against people solving.
- **Nobody has read every line.** It was tested in one desktop Chromium browser, with phones and
  touch only emulated. The daily calendar and "My puzzles" came later and have only been run
  against the stand-in browser of the page tests, which cannot see how anything looks. Expect bugs in the corners: Safari, Firefox, real touch screens, the
  service worker, the clock.
- **Codes and statistics can break.** A change to the word bank invalidates old puzzle codes, and
  nothing here promises to keep them, a saved game, your statistics or your calendar working.
- **"My puzzles" lives in one browser.** It is kept in that browser's storage and nowhere else:
  clear the site's data, or move to another device, and it is gone. The link to a finished puzzle
  is the copy that travels, and it opens in the editor again.
- **The source is all you get.** No support, no roadmap, no promise of fixes.

## Word data

Used to build the bank; only the resulting word groups are shipped.

- ENABLE word list (public domain)
- CMU Pronouncing Dictionary (BSD licence)
- WordNet 3.0, Princeton University (WordNet licence)
- Word and phrase counts from Peter Norvig's "Natural Language Corpus Data"
- OpenSubtitles word frequencies compiled by Hermit Dave (CC BY-SA 4.0), used for ranking
- A public profanity list (LDNOOBW, CC BY 4.0), used as a filter

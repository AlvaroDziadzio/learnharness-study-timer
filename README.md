# Study Timer

A LearnHarness community plugin that records how long you actively study, per
teaching or practice session and for flashcard review, and shows the history on
its own page.

## What it counts

Time on a session page (`/chat/<id>`) or on the Flashcards plugin's pages counts
while the window is focused and you are typing, clicking, scrolling with the
wheel or moving the mouse. A session counts only once it has started (it has at
least one user or assistant message). After the idle limit (default 5 minutes)
without input, the timer closes at your last input.

Open **Study time** in the sidebar for:

- Today, this week and total time.
- Time per session (and "Flashcard review") for this week, this month, the last
  7 or 30 days, or all time.
- A time-of-day histogram and a 52-week contribution grid.

The idle limit and the first day of the week are in the plugin's settings.

## Install

Requires LearnHarness 0.9.2 or later.

```sh
git clone https://github.com/AlvaroDziadzio/learnharness-study-timer.git "<plugins-directory>/study-timer"
cd "<plugins-directory>/study-timer"
npm run sdk     # needs a LearnHarness checkout at ../learnharness; or copy the authoring skill's types/ into .sdk/
npm ci
npm run build
```

The folder name must be `study-timer`. Then refresh **Settings → Community
plugins** and enable Study Timer. Restart LearnHarness after rebuilding.

## Data

Stored in the plugin's `data/` folder:

- `intervals.jsonl` — one finished interval per line:
  `{"v":1,"chatId":"…","start":"…","end":"…","endReason":"stop"|"idle"|"shutdown"}`,
  or `"source":"review"` instead of `chatId` for flashcard review.
- `open.json` — timers that are still running.
- `settings.json` — idle limit and week start.

To bring over history from the earlier built-in study time, copy its file in
before first use (or append it to an existing file):

```sh
cp "<learning data>/study/intervals.jsonl" "<plugins-directory>/study-timer/data/intervals.jsonl"
```

## Known limitations

Plugins cannot see some activity the earlier built-in version could:

- **Interactive demos.** Input inside an interactive demo is not seen. The
  window still counts as focused, but with no input the timer stops after the
  idle limit, so long stretches spent only inside a demo are undercounted.
- **Dictation.** Dictated speech does not count as input, so dictating without
  typing, clicking or moving the mouse also stops the timer after the idle limit.
- **Quitting and reloading.** The page sends a stop when it closes, but plugin
  requests often do not survive a closing or reloading page. The timer then
  closes at your last recorded activity, so up to about 30 seconds before a
  quit, reload or full page load can be lost. Moving between pages inside the
  app is not affected.
- **Flashcards pages** count as review even while the Flashcards plugin is
  disabled and the page only says so.

## Development

```sh
npm test         # node:test suites
npm run typecheck
npm run build    # writes dist/
```

## License

AGPL-3.0-only.

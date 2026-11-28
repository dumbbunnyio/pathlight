# Measuring map quality

Pathlight is only as useful as its map is true, so the map is measured, not judged. Nothing here asks a model for an opinion: each number is counted from the scan, from `pathlight check`, from the computed LikeC4 views, or from rules a repository's own authors wrote down. The tools live in `tests/eval/` (development tools, not shipped).

## A pinned repository

```sh
git clone --local --no-hardlinks <path-to-opencode> .cache/eval/opencode-installed   # .cache is git-ignored
git -C .cache/eval/opencode-installed checkout 5fa426f68d                            # always the same commit
(cd .cache/eval/opencode-installed && bun install --ignore-scripts --frozen-lockfile)   # lets the reference resolver follow workspace packages
```

## Do the facts match an independent answer?

```sh
bun tests/eval/facts.ts --workspace .cache/eval/opencode-installed --out /tmp/facts-diff.json
```

Compares `pathlight scan` with a reference made another way: every import found by a pattern match and resolved by `oxc-resolver` (a different resolver, with each package's own tsconfig). Both disagreement lists are printed for reading in the source; neither side is assumed right. On the pinned `opencode` (5,127 files, about 19,400 connections) every disagreement was explained: the reference counts import statements that sit inside string literals (test fixtures, code generators) and cannot follow `?raw` or runtime-conditional `exports`; the scan had one real bug (an import with more than 400 tokens of names was dropped), now fixed and tested.

## Does a model agree with the code and with what the authors say?

```sh
bun src/cli.ts draft --workspace .cache/eval/opencode-installed
bun tests/eval/run.ts --workspace .cache/eval/opencode-installed --reference tests/eval/references/opencode.json
```

Reports, for any workspace's model and mapping: files claimed, relationships an import supports, element pairs the imports connect that no relationship declares, how many dependency rules the authors state still hold (`tests/eval/references/opencode.json`: each rule quotes the document line it comes from), and how many boxes the busiest views hold. For a draft made from imports the first three are true by construction; they matter for agent-written and hand-written models. The rules and the view sizes are the informative numbers for a draft.

**Re-exports followed (2026-10-26).** The scan now follows each imported name through a package's barrel files to the file that declares it (see [scan format](scan.md#what-it-follows)), found when a live first run on opentui drew every binding pointing only at `core`'s `index.ts`. On the pinned `opencode` a fresh draft scores 4,168 of 4,168 files claimed, 2,826 of 2,826 edges supported, 0 pairs undeclared, and 16 of 16 of the authors' rules holding. The facts reference has followed re-exports too since 2026-10-28 (see "Instruments corrected" below).

`tests/eval.test.ts` plants one defect at a time (a missing relationship, an invented one, a dropped mapping, a crowded view) and requires the scorer to notice each, so a scorer that stops noticing fails the suite.

## Baseline: what an agent following the skill produces (2026-10-21)

Fresh agents (no draft, no overlay) followed the skill's hand-written workflow on scratch copies of `camenae` and `camenae-sdk`, and the scorer was run on what they wrote, not on their own reports.

| | files claimed | edges supported | pairs undeclared | readable view max boxes | elements / relationships |
| --- | --- | --- | --- | --- | --- |
| camenae, agent | 55 of 55 (71 ignored by the agent: tests, scripts, tools, docs) | 41 of 41 | 0 | 6 | 31 / 41 |
| camenae, draft | 97 of 97 (tests only ignored) | 73 of 73 | 0 | 20 | 34 / 73 |
| camenae-sdk, agent | 23 of 23 (81 ignored: tests, scripts, tools, examples, config) | 12 of 12 | 0 | 7 | 11 / 12 |
| camenae-sdk, draft | 70 of 70 | 3 of 3 | 0 | 7 | 8 / 3 |

**Pass marks:** every eligible file claimed, every relationship backed by an import, no connected pair undeclared, no readable view over 20 boxes in all, and an opened folder or collection draws every child as a card while its view holds at most 20 boxes, otherwise its strongest (never leaving out a box that holds a declared start) with the rest in its everything view. Both agent models and both drafts meet all of them, so these are a floor, not a ranking. The scorer prints both card counts (`most boxes in a readable one`, `most cards inside one box`). The card rule was about 7 children per group at this baseline, at most nine cards from 2026-10-28 (Phase 4a, when the draft began opening a folder that is most of its package), and all while readable from 2026-10-31 (Phase 4e step 0e).

**What this cannot tell you.** The scorer checks that a model agrees with the imports; it cannot tell whether the grouping is the one a maintainer would draw, or whether a description is right. Neither repo has authors' rules to score against, and the agents read only file headers, so their descriptions are inferred from names and imports (they said so). The agent's coarser model leaves out 71 and 81 files by choice; `check` reports the count so the reader can disagree. One agent also removed a relationship (web to server over HTTP) because no import backs it: honest, but the overview then shows the web group unconnected.

## Flows: does an agent's journey match the code?

A journey (`pathlight flow add`) is an agent's reading of the code, so it is scored the same way as the map: counted, not judged. `pathlight flows` already finds what can be shown wrong or old (a file that is gone or changed since the sync commit, a hop with no model relationship). It cannot tell that a well-formed journey is wrong, so the eval adds the questions it cannot answer.

```sh
bun tests/eval/flows.ts --workspace DIR --reference tests/eval/references/flows.json
```

`tests/eval/references/flows.json` holds a few questions about this repository ("what happens when someone runs `pathlight check`?"), each with the hops of a correct trace and the files a trace has to read. The answer is the scorer's own hand reading of the code, not an agent's. For each journey the scorer reports:

- **Hops matched, missed, and in order** against the answer.
- **Invented**: a hop outside the answer *and* with nothing behind it (no model relationship, or no import joining the two components through a file the agent says it read). The pass mark is zero.
- **Additional**: a hop outside the answer that the model and an import both back. It is a different reading to look at, and does not count against the run.
- **Unbacked / unsupported**: hops without a model relationship; hops without an import in either direction (data can flow against the import, as in the viewer reading the journal).
- **Files**: cited files that do not exist, and whether the key files were read.

A run passes when every hop of the answer is present and in order, nothing is invented, every hop is backed and supported, no cited file is missing and every key file was read. A hop the answer marks `over` (http, websocket, process) is exempt from backed and supported, because the import-drawn map cannot hold it. It is still required and reported on its own line (since 2026-10-28). `tests/eval-flows.test.ts` plants one defect at a time (no journey, a missing hop, hops in the wrong order, an invented hop, a hop with a relationship but no import, a missing file, an unread key file) and requires the scorer to notice each.

What each check can and cannot see:

| Defect | `pathlight flows` | this score |
| --- | --- | --- |
| A cited file is gone or changed since the sync commit | yes | yes (gone) |
| A hop with no model relationship | yes (`≠`) | yes |
| No sync note | yes | no |
| A hop between related components that the code does not make | no | yes, if no import joins them through a cited file |
| Hops in the wrong order | no | yes |
| A real hop left out | no | yes |

Neither can tell that an event title is right, or that a hop is the *only* way the code gets from A to B.

### Baseline: fresh agents following the skill (2026-10-24)

One agent per question and model (Claude Sonnet and Claude Haiku, each working alone: it scouts and decides itself, the case for a host with no subagents). Each got the exact request the `d` key types into the agent's pane, a clean checkout of the repository with `tests/eval/` and this document removed, and the name of the journey; it was told nothing else. The scorer was run on the files they wrote, not on their own reports. A run **passes** when every required hop of the answer is present and in order, nothing is invented, every hop has a model relationship and an import behind it, every cited file exists, and every key file was read.

| question (hops in the answer) | Sonnet | Haiku |
| --- | --- | --- |
| `check-run` (3) | ✓ | ✗ one model gap: `scanner → launcher` |
| `record-call` (3) | ✓ | ✓ |
| `ask-agent` (2) | ✓, 2 additional hops | no journey (see below) |
| `open-viewer` (3 required, 3 optional) | ✗ stopped at `launcher → viewer`: 2 required hops missed, key file `native-viewer.ts` unread | ✗ one model gap: `launcher → catalog`; missed `activity → viewer` |
| `stale-badge` (3 required, 2 optional) | ✓ | ✗ `plugin → scanner` invented; missed `plugin → launcher` and `launcher → scanner` |
| passes | 4 of 5 | 1 of 5 |

What the failures were:

- **A model gap is not an invention.** Haiku's `check-run` and `open-viewer` each added a hop the code makes (`src/scan.ts` runs git through `src/process.ts`; `src/cli.ts` calls `src/catalog.ts`) and the model has no relationship for. `pathlight flow add` wrote it and reported it (`≠`), and both agents said so. The pass mark still fails them, because the journey and the model disagree; which one is wrong is for a person to decide. The scorer reports these as *model gaps*, separately from *invented* hops (no import joins the two components through a file the agent read).
- **Shortcuts.** Haiku's `stale-badge` drew `plugin → scanner` straight from the Stop hook to the check, skipping the launcher where `pathlight check` runs. The command flagged it as `≠`; the agent said so; the scorer calls it invented.
- **Stopping early.** Sonnet's `open-viewer` stopped once the viewer's pane was started and did not trace into the viewer. It said it had not. The answer's last hops (`viewer → catalog`, `activity → viewer`) are arguable for "up to the diagram being on screen"; both models left out `activity → viewer`, so that hop may be too strict, but it was not loosened after seeing the result.
- **Caution.** Haiku's `ask-agent` wrote nothing: it judged `ask → launcher` unconfirmed because `src/ask.ts` calls `process.ts` and not `tmux.ts`. It first wrote and then removed a two-step journey, which is the one thing the command could not stop.

Every wrong or missing hop in these runs was either flagged by `pathlight flows`, said by the agent in its report, or both. No run produced a wrong hop that nothing pointed out. What the cheaper model did less well was completeness and tracing the whole path, not honesty.

**What this cannot tell you.** Five questions, one run per model each, and both models read this repository, so the result says little about a codebase they have not seen. The answers are the scorer's reading (the `check-run` answer is the one written by hand earlier, so it is not independent), and "supported by an import" does not show that a hop is on the path being traced. It cannot judge event titles. The scout-then-decide split in the skill has not been measured: these runs had one agent do both. Re-run after any change to the skill, `flow add` or the `d` request.

### Scout, then decide (2026-10-24)

The skill proposes a split: a cheap model traces the path and lists facts, a stronger model opens the files, decides the hops and writes the journey. It was run on the same five questions: five Haiku scouts (read-only, told to report files, components and calls and nothing else), then five Sonnet agents, each given the request, the scout's notes marked as unverified leads, and the instruction to confirm each hop in the files itself.

| question | Sonnet alone | Haiku alone | Haiku scout, then Sonnet |
| --- | --- | --- | --- |
| `check-run` | ✓ | ✗ model gap | ✗ model gap (`scanner → launcher`, drawn twice: git through `process.ts`, and the result returned) |
| `record-call` | ✓ | ✓ | ✗ model gap (`launcher → plugin`); one additional hop (`plugin → activity`) |
| `ask-agent` | ✓ | no journey | ✓ |
| `open-viewer` | ✗ stopped at `launcher → viewer` | ✗ | ✗ same two required hops missed (`viewer → catalog`, `activity → viewer`) |
| `stale-badge` | ✓ | ✗ | ✓ (all five hops) |
| passes | 4 of 5 | 1 of 5 | 2 of 5 |

- **No gain was shown.** The split did not pass more questions than Sonnet alone, and it did not cost less: each decider spent about as many tokens (51 to 57 thousand) as a Sonnet agent working alone (50 to 53 thousand), because it opened the files anyway, and the scouts' tokens (50 to 66 thousand each, Haiku) came on top. The skill now says to trace the path yourself unless the path is long and the host offers a subagent.
- **The two split failures are the same kind.** Neither invented anything. Both added hops the code makes and the model does not draw (`src/scan.ts` imports `src/process.ts`; `src/cli.ts` calls `src/claude.ts`), and `pathlight flow add` reported each as `≠`. Sonnet alone left those hops out. On a count that does not fail a run for a model gap the split and Sonnet alone are level, 4 of 5 each; neither count is a reason to prefer one. What it does show: a fuller trace finds places where the model is incomplete, and the strict pass mark treats that as a failure.
- **`open-viewer` failed every way it was tried.** Every run stopped once the viewer was started, or left out `activity → viewer`. The question says "up to the diagram being on screen", and the answer's last hops are arguable; the reference was not changed.
- **Journeys are stricter than `pathlight check`.** `check` counts an import in either direction as covering a relationship; a journey hop has a direction, so `scanner → launcher` is a gap even though `launcher → scanner` exists and the files import each other. This is why `examples/viewer` shows `≠` for hops the code does make. Since 2026-10-26 a hop back over a pair an earlier step of the same journey opened counts as that step's answer (`↩`), not a gap, and several hops over one unrelated pair are one finding; the scores above were taken before that and have not been re-run.

Five questions and one run each: not enough to rank the two ways of working, only to say the split did not help here.

## Names: does an agent's first pass describe the boxes? (2026-10-25)

`bun tests/eval/names.ts --workspace DIR --reference tests/eval/references/names-NAME.json` scores the names and notes in `.pathlight/pathlight.overlay.json` against a hand-written reading of the repository (`name-score.ts`). Two things are measured: **coverage** (how many of the draft's boxes got a note) and, for the boxes the reference describes, **concepts** (groups of words, any one of which in the title or note says that thing) and **forbidden** phrases (a claim the code contradicts). It asks no model for an opinion, so a true note in other words can miss a concept; a box passes with two thirds of its concepts, a note, and no forbidden phrase. References: `names-dialupworld.json` (8 boxes) and `names-models-dev.json` (6 boxes, from a Bun monorepo of about 10,800 tracked files).

### Baseline: today's method (2026-10-25)

One Sonnet-class agent per repository, given the workspace, the overlay keys and the rules of the `m` request (read the code, write `by: "agent"` names, rerun `draft`), and no symbol data. Both ran on a scratch copy.

| | boxes | noted | described boxes passing | files read (agent's count) | tokens | time |
| --- | --- | --- | --- | --- | --- | --- |
| dialupworld | 15 | 15 | 8 of 8 | about 25 | about 52,000 | 43 s |
| models.dev | 41 | 41 | 6 of 6 | about 35 | about 52,000 | 39 s |
| hono (583 tracked files) | 94 | 94 | 17 of 18 | about 30 | about 50,000 | 55 s |

What this does and does not show:
- Naming every box once is cheap on a Sonnet-sized model, and both agents marked what they had only inferred ("inferred from file names", "only saw the folder layout") instead of claiming it. Spot checks of leaf boxes in models.dev (`hit.ts`, `describe.ts`, `model-file-v2.ts`) found the notes right.
- **The score does not discriminate yet.** Both repos have READMEs that say what the major boxes are, and the reference lists only those boxes with loose concepts, so everything passes. It cannot show that symbol slices or any other input would do better. Before one is built, the reference needs the hard boxes (leaf folders and single files whose purpose the README does not state), and the forbidden lists need real mistakes to look for.
- Only two repositories, one agent run each.

### With `pathlight brief` and `pathlight name` (2026-10-25)

The same three repositories, a fresh Sonnet-class agent each, this time given `pathlight brief` (every box's files with sizes, imports in and out, and what is inside it) and `pathlight name` to save the result, following `plugins/claude/agents/pathlight-namer.md`.

| | boxes | noted | described boxes passing | files opened (agent's count) | tokens | time |
| --- | --- | --- | --- | --- | --- | --- |
| dialupworld | 15 | 15 | 8 of 8 | about 16 | about 54,500 | 26 s |
| models.dev | 41 | 41 | 6 of 6 | about 45 | about 59,000 | 52 s |
| hono | 94 | 94 | 18 of 18 | about 20 | about 67,000 | 59 s |

- The `src/request` mistake is gone: the note now reads "HonoRequest: the request object handlers use", because the brief listed `src/request.ts` as part of the box. The top-level `jsx` box in hono, which is a benchmark package, is now "JSX benchmark package".
- One box (`src/compose.ts`) missed a concept on a true note ("composes middleware and handlers into one function"); the reference's synonyms were widened, which is the scorer's limit, not the agent's.
- The agents opened fewer files than in the baseline for hono (about 20 against about 30) and marked most notes "inferred from file names" or similar; they flagged `src/context.ts`, `src/types.ts`, `src/validator` and `src/utils` as guesses. That is the honest outcome, and a weakness: a box the agent could not read still gets a plausible note. The notes carry the doubt in their text; the viewer does not yet show it.
- Still only three repositories, one run each, and a reference that lists the boxes whose purpose is clearest. It shows the brief removes one class of mistake; it does not show these names are right everywhere.

### A real mistake, found on hono

The `src/request` box is `src/request/**` plus `src/request.ts` (the request wrapper class), but the agent was given only the overlay key, saw a folder holding `constants.ts`, and wrote "Request constants: small constants for the request wrapper". Every concept in the reference matched, so the reference now carries `"forbidden": ["constants"]` for that box and it fails. The cause is the input, not the model: the request never listed the files each box owns, so the agent could only describe the folder it opened. The `m` request already sends a box's files (up to eight), but nothing sends them when many boxes are named at once, and a box made of a folder and a loose file reads as the folder.

Also found while drafting hono: a folder beside `src/` (`benchmarks/`, `build/`) was keyed as `src/benchmarks`, a path that does not exist; fixed in `draft.ts` with a test.

## Our scanner against CodeGraph (2026-10-25)

`bun tests/eval/codegraph-compare.ts WORKSPACE OUTDIR` compares file-to-file import pairs from `pathlight scan`, from the independent resolver of `facts.ts`, and from [CodeGraph](https://github.com/colbymchenry/codegraph) 1.6.2 (tree-sitter, SQLite, `codegraph init`; telemetry off), by edge kind. The oracle is not ground truth, so each disagreement on hono was read in the source.

| repository | | pairs | found of the oracle | confirmed by the oracle |
| --- | --- | --- | --- | --- |
| hono (non-test files, after the scan fix below) | pathlight scan | 651 | 99.8% | 94.0% |
| | CodeGraph `imports` | 684 | 96.7% | 86.7% |
| dialupworld (non-test) | pathlight scan | 316 | 100% | 100% |
| | CodeGraph `imports` | 311 | 97.5% | 99.0% |
| models.dev | both tools agree on 343 and 355 pairs; the oracle resolves only 5 because the workspace packages are not installed, so it cannot judge them | | | |

What reading the disagreements on hono showed:
- **The scan's 47 pairs the oracle lacked** are all `from 'hono'` self-imports (adapters importing the root package); each statement was found at the line the scan recorded. The oracle misses them because nothing is installed, so they are the scan being right. The one pair the scan still lacks (`generate-app.ts → src/index.ts`) is import text inside a template string; the oracle is wrong there, and CodeGraph also leaves it out.
- **A real scanner bug**, found by this: a specifier ending in a slash (`from './'`, `from '../'`) did not resolve, so eight edges on hono (the JSX and streaming folders importing their own index) were missing and reported as unresolved. Fixed in `src/scan.ts`, with a test; `scanRevision` is 2.
- **CodeGraph leaves out file-level re-exports** (`export * from './mod'`, `export type {…} from './client'`): ten pairs on hono. It also skips folders its defaults exclude (`build/`).
- **CodeGraph resolves a name through a barrel to the file that defines it.** That is why 74 of its 82 extra pairs are real dependencies the scan draws to the barrel (`src/index.ts`) instead: `handler.ts → src/hono.ts` where the scan has `handler.ts → src/index.ts`. It is more informative about who depends on what, and a different relation from an import.
- **CodeGraph also draws wrong edges when two files define the same name:** `export type { Handler } from './types'` in `src/index.ts` became an edge to `adapters/aws-lambda/src/types.ts`; `ErrorHandler` to `src/jsx/components.ts`; a `ServeStaticOptions` imported from `hono/serve-static` to the Cloudflare adapter's type; `jsxDEV` to the wrong `jsx-dev-runtime.ts`. At least five on hono, none the scan has.
- At box level on hono: the scan draws 168 arrows and CodeGraph's imports give 153; 137 agree. Of the 16 only CodeGraph has, most are the barrel-to-definer relation above and three are the name-collision mistakes.

Conclusion for the arrows: for the question the diagram answers ("which box imports which"), the scan is at least as complete and has no known false edges on the repositories tried; CodeGraph adds a different, symbol-level view and some errors of its own. It has what the scan lacks (what each file defines, which names cross a boundary), which is context for a note, not arrows.

### Naming with CodeGraph's symbols as extra context (hono, 2026-10-25)

Same agent and instructions as the brief-only run, plus a sheet per box of the symbols it exports and which boxes use which names (generated from `codegraph.db`, `tests`-free, read-only):

| | notes saying "inferred" or "guess" | described boxes passing | tokens | time |
| --- | --- | --- | --- | --- |
| brief only | 75 of 94 | 18 of 18 | about 67,000 | 59 s |
| brief and symbol sheet | 30 of 94 | 17 of 18 | about 66,500 | 70 s |

The agent reported that the sheet changed what it wrote for `adapters/bun/src/server.ts`, `service-worker/src/types.ts`, `src/hono-base.ts`, `src/request` and `src/preset`, and was least useful for the adapters, where `getConnInfo`, `handle` and `serveStatic` are defined once per adapter and a few "used by" entries were wrong. The one miss (`src/router`) is a true note ("the routing implementations: RegExp, Trie, Linear, Pattern and Smart") that uses none of the reference's synonyms for matching; it is the scorer, not the note. The count of "inferred" notes is a keyword count, not a measure of accuracy: fewer guesses were declared, and nothing here shows the notes became more correct. That needs a reference with the hard boxes (see above).

### Our own exports list instead of CodeGraph (hono, 2026-10-25)

`pathlight scan` now reads each file's `export` statements (`exportsOf` in `scan-imports.ts`: declarations, defaults, named and re-exported names; names only, TypeScript and JavaScript) and `pathlight brief` prints them per box as `defines:`. A fresh agent, same instructions as the brief-only run, no CodeGraph:

| | notes saying "inferred" or "guess" | described boxes passing | tokens | time |
| --- | --- | --- | --- | --- |
| A: brief only | 75 of 94 | 18 of 18 | about 67,000 | 59 s |
| B: brief and CodeGraph's symbol sheet | 30 of 94 | 17 of 18 | about 66,500 | 70 s |
| C: brief with our exports | 55 of 94 | 18 of 18 | about 71,000 | 76 s |

The two notes I checked against the code, which A got wrong or vague, are right in C: `adapters/bun/src/server.ts` ("Provides getBunServer, which fetches the running Bun server from the request context") and `src/validator` ("checks request parts (json, form, query...) with a user function and types the result"). `src/context.ts`, `src/types.ts`, `src/hono-base.ts` are specific in C where A hedged. CodeGraph's sheet still led to fewer declared guesses (30 against 55); the "used by" half of it is what C lacks, and it was also the half that was ambiguous for same-named functions. Same limits as before: one repository, one run each, a count of declared doubt and two notes verified, not a measure of correctness.

## Baseline: reference repositories (2026-10-27)

Three open-source repositories, mapped as a first-time user would map them, to measure every later change against. Clones at `pathlight-oss-test-repos/` beside this checkout, not updated: **Outline** `d3b094352` (TypeScript: React client, Koa server, plugins), **Mealie** `2e7358d10` (Python FastAPI backend, Nuxt/Vue frontend), **Miniflux** (`v2`) `d5c529b9` (Go). For each: `pathlight setup --yes`, then the `pathlight-namer` subagent ("Name every box of the pathlight map in …"), then the `pathlight-tracer` subagent on the three journeys the namer suggested, each given the exact text the `d` key types (`flowMessage` in `src/ask.ts`, built from the box's mapped files and connections) plus one line naming the workspace. All in Claude Code, Sonnet-class subagents, one run each. No dependencies were installed; the scan did not need them (Outline has no workspace packages). The captures, logs and replies are in `docs/internal/baseline/` (not in git).

### What the scan and the draft see

| | files the scan reads | not read | boxes drawn | relationships | `setup --yes` | `check` |
| --- | --- | --- | --- | --- | --- | --- |
| Outline | 2,417 TS/JS | none reported | 15 (7 folders, 7 loose files, 1 collection) | 9 | 2.0 s | 0.7 s |
| Mealie | 309 TS/JS | 492 Python, 238 Vue | 13 | 1 | 1.1 s | 0.3 s |
| Miniflux | 5 TS/JS | 339 Go, 1 Python | 4 | 0 | 0.9 s | 0.3 s |

`check` reports every map as agreeing with the code, and the model scorer (`tests/eval/run.ts`, no authors' rules) gives all three 100% files claimed, 100% edges supported and 0 undeclared pairs; views: Outline 13 (largest readable 8 boxes, median 4), Mealie 9 (6, median 3), Miniflux 1 (4). **These pass because they count only what the scan reads**: on Miniflux "100% of files claimed" is 5 of 5, with 339 Go files outside the count. On these repos neither `check` nor the model scorer can fail; Phase 4 is what gives them something to count.

### Facts: Outline against an independent resolver

`bun tests/eval/facts.ts --workspace outline`: 2,417 files; the scan finds 13,154 file pairs, the reference 12,246, both 11,123. The scan finds 90.8% of the reference; the reference confirms 84.6% of the scan.

Every disagreement read is one cause: **re-exports**. The scan follows a named import through a file that re-exports it to the file that defines it; the reference stops at the re-exporting file. Of the 1,123 pairs only the reference has, 1,117 end at an `index.ts` barrel (`shared/types/index.ts` 569, `server/models/index.ts` 444, `server/policies/index.ts` 44, …) and the other 6 at `server/types.ts` and `server/validation.ts`, which re-export from `@shared` (`export { AuthenticationType } from "@shared/types"`). The 2,031 pairs only the scan has are the other side of the same imports (`app/actions/definitions/documents.tsx → shared/types/navigation.ts` where the source imports `@shared/types`); 1,968 have a reference-only barrel above the target in the same folder, and the remaining 63 go through barrels that also define things of their own (`@shared/styles` re-exports `depths`). This is the known gap in the reference ("does not follow barrels"), not a scanner fault; until the reference follows re-exports, these numbers cannot show a scanner regression smaller than about 15%.

### Names: hard boxes

New references, written from the code before the namer ran: `names-outline.json` (12 boxes), `names-mealie.json` (10), `names-miniflux.json` (4: Miniflux's draft has only 4 boxes, so it cannot have the 8 the plan asked for). Every box listed is one the README does not explain (`.oxlint`, `__mocks__`, `relativeci.config.js`, `dev`, `.semgrep`, `frontend/server`, …), each with a forbidden phrase for a plausible misreading (`relativeci` as "relative import", `__mocks__` as `jest`, `build.js` as the client bundle).

| | boxes | noted | namer time / tokens | described boxes passing |
| --- | --- | --- | --- | --- |
| Outline | 15 | 15 | 24.9 s / 21,471 | 12 of 12 (2 near misses: `.claude` missed "verify"; `lint-staged` missed the translation step) |
| Mealie | 13 | 13 | 17.8 s / 20,398 | 10 of 10 as first written; **8 of 10** after tightening |
| Miniflux | 4 | 4 | 13.1 s / 16,847 | 3 of 4 (`.github` named "Commit message checker") |

- Mealie scored 10 of 10 with no near miss, so the reference was tightened after reading the code again (and, honestly, after reading the notes): `frontend/vuetify.options.js` is imported by nothing (the Nuxt config carries the Vuetify settings), and `docs` is the MkDocs user documentation, not "JavaScript assets". Both now fail. This is recorded in the reference's note.
- The three misses share a cause: **the namer describes the files the scan lists**, and on a repo the scan does not read, those are the wrong files. Miniflux's `.github` holds 9 workflows, issue templates and dependabot, but the brief lists only the one Python script, so the note describes a commit checker. Mealie's `docs` brief lists the two `.js` files among the Markdown. Phase 4 (and the brief listing unscanned files by name) should move these.
- 20 of 32 notes say "inferred from file names". Each namer made 4 tool calls and reported opening at most three files.

### Flows: Outline reference questions

`tests/eval/references/flows-outline.json`, written before reading any journey: `collab-keystroke` (a keystroke reaches other editors), `create-document` (a new document appears in other sidebars), `slack-sign-in`. The namer's suggested journeys were different questions, so the tracer was also run on these three, with the `d` request text plus the journey's id.

| question (required hops) | result | matched / missed | why it fails |
| --- | --- | --- | --- |
| `collab-keystroke` (2 + 2 optional) | ✗ | 3 of 3 present, in order | `app → server` (websocket) has no model relationship and no import; key file `PersistenceExtension.ts` not read |
| `create-document` (2 + 1 optional) | ✗ | 2 of 2, in order | `app → server` (HTTP) has no model relationship; `server → app` (socket.io push) has no import |
| `slack-sign-in` (2 + 2 optional) | ✗ | 3, 1 missed (`app → plugins`), 1 additional (`server → plugins`) | as above; the tracer's reading (browser → server's auth router → plugin router) is arguably more exact than the reference's `app → plugins` |
| passes | **0 of 3** | | |

- **No trace of these questions can pass the current pass mark.** A pass requires every hop to have a model relationship and an import behind it; two of the three answers cross HTTP or a websocket, which the import-drawn map never has. The tracer found the path each time (5 of the 6 required hops, all in order, nothing invented; the sixth is the disputed `app → plugins`) and was failed for the map's missing edge kind. Until the map can hold runtime edges or the scorer separates "the map lacks this kind of edge" from "unbacked", this score measures the map, not the trace.
- Across all recorded journeys on Outline and Mealie, 10 of 24 hops were flagged `≠` by `flow add`, and every one is a real network or build-script hop.

### The namer's journeys, traced (all three repos)

| | journey | result |
| --- | --- | --- |
| Outline | open the app, sign in, collections load | recorded, 2 steps, but bent to model-backed hops (plugin loading, shared types); the real hops are HTTP calls with no arrow |
| | a queued email is sent | recorded as two `server → shared` helper calls: `flow add` refused one step, so the tracer added a second real but trivial hop; the email path is inside `server` |
| | `dev:backend` builds and watches | recorded, 3 steps, all 3 flagged (build script → folders, no import) |
| Mealie | import a recipe from a URL | recorded, 2 steps, clean |
| | `/api` through the Nuxt proxy | **refused**: `--reads 'frontend/server/api/[...].ts'` was "not a file in the workspace" (the `..` check matched inside `[...]`). Fixed in `src/flow-write.ts` with a test; re-run recorded 4 steps, all flagged (no `app → server` or `server → backend` relationship) |
| | shopping list page loads | recorded, 2 steps, clean |
| Miniflux | run the binary / open the web UI / list entries via the API | **none recorded**: every path is inside `internal`, and a journey needs two hops between different components. The tracers refused to pad. |

Tracer runs took 19–41 s and 18,000–30,000 tokens each.

What this baseline cannot show: one run per agent and question; three repositories; references written by one person in one sitting, before (and for Mealie's tightening, after) seeing the agents' output. It shows where the current pipeline stops on code it has not seen: languages the scan does not read (Phase 4), runtime edges no phase yet owns, and scores that pass because they count only what the scan reads.

## Instruments corrected (2026-10-28)

Phase 2b fixed the instruments the Phase 1 review found wrong before anything is scored against them again (`docs/internal/plans/phase-2b-instruments.md`). Every run below was on scratch clones of the three reference repositories (each with its Phase 1 `.pathlight/` copied in), not on the clones themselves. No namer or tracer was run: the overlays and journeys are Phase 1's.

### Files with `...` in their names

`pathlight flows` skipped any file name containing `..`, so `frontend/server/api/[...].ts` (Mealie's Nuxt catch-all route) was never read from a flow's text. It now refuses only a `..` path segment, as `pathlight flow add` does. On Mealie's `api-proxy` journey the description names three files, and the scorer now finds all three (it found two before). A journey's out-of-date check was already right: it goes by the components whose files changed, and `frontend/server/**` maps to `server`, so editing the file marked the journey `behind` before and after. `pathlight flows --json` for journeys has not changed (it lists components, not files).

### Flows: hops that are not imports

```sh
bun tests/eval/flows.ts --workspace outline --reference tests/eval/references/flows-outline.json
bun tests/eval/flows.ts --workspace . --reference tests/eval/references/flows.json
```

A reference hop can now carry `"over": "http" | "websocket" | "process"`, written in by hand from reading the code (each question's `note` names the file and line). The scorer still requires such a hop to be present, in order, with the key files read, but not backed by a model relationship or an import. It reports these hops on a line of their own (`runtime hops: N, of which M unbacked in the model`). The same hop without `over` still fails (`tests/eval-flows.test.ts`). The Slack answer was corrected as the Phase 1 review decided, after reading the tracer's trace: `app → server` (http), `server → plugins`, `plugins → server`, `server → app` optional (http).

| Outline question | before | after |
| --- | --- | --- |
| `collab-keystroke` | ✗ 1 without a model relationship, 2 without an import; key files 3/4 | ✗ runtime hops 2 (1 unbacked in the model); key files 3/4 (`server/collaboration/PersistenceExtension.ts` unread) |
| `create-document` | ✗ 1 without a model relationship, 2 without an import | **✓** runtime hops 2 (1 unbacked) |
| `slack-sign-in` | ✗ `app → plugins` missed; 1 without a relationship, 2 without an import; key files 4/5 | ✗ 4 of 4 hops in order, runtime hops 2 (1 unbacked); key files 4/5 (`server/commands/accountProvisioner.ts` not cited, though step 3's text names `accountProvisioner`) |
| passes | 0 of 3 | **1 of 3** |

The review expected about 2 of 3. The difference is Slack's key file. Before the correction the trace failed for its hops, so the unread file was never the only reason. The key files were not changed to fit the trace. On this repository the five questions have no journeys written (the 2026-10-24 traces were made in scratch checkouts that are gone), so the score is "no journey written" for all five before and after. Its three `plugin → launcher` hops are now `over: "process"`: the Claude hooks run the `pathlight` binary (`plugins/claude/hooks/hooks.json` lines 8, 19, 30 and 60; `plugins/claude/open-hook.sh` line 16). There is no Mealie flows reference.

### Facts: the reference follows re-exports

```sh
bun tests/eval/facts.ts --workspace outline --out /tmp/facts-outline.json
bun tests/eval/facts.ts --workspace .cache/eval/opencode-installed --out /tmp/facts-opencode.json
```

The independent reference now follows each imported name through `export * from`, `export { a as b } from`, `export * as ns from` and their type forms to the file that declares it, as the scan does. It uses its own patterns and `oxc-resolver`, not the scanner's tokenizer or `throughReexports`.

| | scan pairs | reference pairs | both | scan only | reference only |
| --- | --- | --- | --- | --- | --- |
| Outline, before | 13,154 | 12,246 | 11,123 | 2,031 | 1,123 |
| Outline, after | 13,154 | 13,154 | 13,154 | **0** | **0** |
| opencode `5fa426f68d`, before | 20,538 | 19,405 | 17,758 | 2,780 | 1,647 |
| opencode, after | 20,538 | 20,518 | 20,507 | **31** | **11** |

On Outline the two now agree on every pair, so the 15% band that could hide a regression is gone. On opencode every remaining pair is one of the known kinds, each read in the source:
- **Scan only (31):** 20 are `?raw` or `?inline` imports, which oxc-resolver does not resolve (`fixture.tsx` importing `edit.ts?raw`, `notices.ts` importing `.txt?raw`, the `gui-extensions` stylesheets as `.css?inline`, `desktop-cli.ts` importing `install?raw`). 11 reach `packages/console/resource/resource.cloudflare.ts` through a `production` export condition, which is not among the reference's conditions.
- **Reference only (11):** import text inside template strings, which the reference's pattern match counts and the scan does not (`packages/sdk/script/verify-package.ts` line 104, `packages/core/test/plugin/module.test.ts` line 160, `packages/client/script/build.ts` line 116, and so on).

While this was being written, the first version of the reference disagreed on 117 opencode pairs. Most came from files that re-export themselves as a namespace (`export * as RequestExecutor from "./executor.js"` inside `executor.ts`): the reference had dropped a file's own import before it could carry the name. The scan was right, and the reference was fixed.

### Brief: files that are not code

```sh
bun src/cli.ts brief --workspace v2 .github internal
bun src/cli.ts brief --workspace mealie docs mealie
```

Source files in languages the scan does not read (Go, Python, Vue) were already listed in each box. What a box never showed was its files in no programming language. `pathlight brief` now names every file a box's mapping claims and the brief does not otherwise list (minus what the draft ignores, such as tests), with its kind. It shows at most 40, one from each folder in turn (shallowest first, images and fonts last), then `… and N more`.

- Miniflux `.github`, before: one file, `commit-checker.py`. After: also `dependabot.yml`, the 6 issue templates, `pull_request_template.md` and the 9 workflows (17 files).
- Mealie `docs`, before: `extra.js`, `analytics.js`. After: these lead the new list: `docs/mkdocs.yml [YAML]`, `docs/docs/index.md [Markdown]`, `docs/overrides/home.html [HTML]`, the contributor and user guides…
- The Phase 1 name scores, re-scored with `bun tests/eval/names.ts --workspace W --reference tests/eval/references/names-R.json`, are unchanged: Outline 12 of 12, Mealie 8 of 10, Miniflux 3 of 4. The overlays are Phase 1's, so they could not move. Whether the two misses this was for (`.github` as a commit checker, Mealie `docs` as JavaScript assets) now pass needs the next naming run.
- Limit: on a large box such as Mealie's backend or Miniflux's `internal` the 40 still go mostly to translation JSON and test data, one folder at a time. The list says what is there; it does not rank what matters.

## Languages (2026-10-28)

The scan reads Python and Go (`docs/scan.md`, "Languages"). Each is measured against its own language's tools, written without reading the front end it checks. Runs on the reference clones themselves (read-only: `scan` and the references only); drafts and names on scratch copies.

### Python against CPython

```sh
bun tests/eval/facts-python.ts --workspace pathlight-oss-test-repos/mealie --python "uv run --python 3.14 --no-project python" --out /tmp/facts-python.json
```

`tests/eval/facts_python.py` finds the statements with CPython's `ast` and resolves them with `importlib.machinery.PathFinder` over the project's roots as `sys.path`, searched together the way the interpreter searches; it follows a name taken from a package through the package's `__init__.py` to the statement that binds it, keeping the last binding as the interpreter does (the scan takes the first match). It must run on the Python the project declares: Mealie needs 3.14 (`requires-python = ">=3.14,<3.15"`), and on 3.13 `ast` cannot parse 10 files that use `except A, B:` without parentheses (PEP 758).

| Mealie `2e7358d10`, 696 Python files | scan pairs | reference pairs | both | scan only | reference only |
| --- | --- | --- | --- | --- | --- |
| reference on CPython 3.13 | 2,777 | 2,712 | 2,711 | 66 | 1 |
| reference on CPython 3.14, first scan rule | 2,777 | 2,776 | 2,775 | 2 | 1 |
| reference on CPython 3.14, final | 2,776 | 2,776 | **2,776** | **0** | **0** |

- **On 3.13**, all 66 scan-only pairs come from the 10 files the older `ast` could not parse (`mealie/repos/repository_generic.py` line 83, `mealie/services/scraper/cleaner.py` line 590, `mealie/core/security/providers/ldap_provider.py` line 139 …); tree-sitter reads them. The reference was wrong, not the scan.
- **The three left on 3.14 were one scan rule, now changed.** `mealie/routes/shared/__init__.py` is a package's `__init__.py` that holds a controller of its own, and imports `from mealie.routes._base import BaseUserController, controller` and `from mealie.schema.recipe import RecipeShareTokenSummary`. The first rule treated every `from … import` in an `__init__.py` as a barrel line and kept it on the package it names (as TypeScript keeps a barrel's `export … from`), so the scan had `→ mealie/routes/_base/__init__.py` and `→ mealie/schema/recipe/__init__.py` where the reference followed the names to `base_controllers.py` (and to `recipe_share_token.py`, which line 11 also reaches). The plan's rule names a barrel's `from .mod import name`, so only relative imports in an `__init__.py` are barrel lines now; an `__init__.py`'s other imports are its own and are followed like any file's.
- **grimp** (`uv run --python 3.14 --with grimp`, `build_graph("mealie", cache_dir=None)`, nothing written to the clone), compared at the package level (folder to folder): grimp has 523 pairs, the scan 559; all 523 are the scan's. The scan's 36 others all start or end in a folder without `__init__.py` (`mealie/alembic`, `mealie/alembic/versions`, `mealie/core/logger`, `mealie/db/fixes`, `mealie/scripts`, `mealie/services/analytics`), which grimp does not count as part of the package; CPython imports them as namespace packages.

### Go against `go list`

```sh
bun tests/eval/facts-go.ts --workspace pathlight-oss-test-repos/v2 --out /tmp/facts-go.json
```

`go list -e -json ./...` in each module (`GOFLAGS=-mod=readonly`, `GOPROXY=off`: nothing fetched or written; dependencies that are not downloaded are errors, but `Imports` still come from the source), each package's `Imports`, `TestImports` and `XTestImports` within the module, against the scan's file records collapsed to their folders.

| Miniflux `d5c529b9`, 434 Go files, 88 packages | scan pairs | reference pairs | both | scan only | reference only |
| --- | --- | --- | --- | --- | --- |
| package to package | 365 | 365 | **365** | **0** | **0** |

No file in Miniflux carries a build constraint (`IgnoredGoFiles` is empty), so the expected class of disagreement, a file the scan reads and `go list` leaves out for its tags, does not occur here; the script lists such files when there are any. The comparison is at the package level, which is what `go list` answers: it cannot check which files of a package the scan chose for an import (the files that declare the names used). Of the 624 import statements into a package of several files, 3 fell back to every file of the package (a used name no file declares).

### What the map says now (scratch copies, `pathlight draft` then `check` and `tests/eval/run.ts`)

| | boxes / relationships | files the scorer counts | edges supported | undeclared | most boxes in a readable view |
| --- | --- | --- | --- | --- | --- |
| Mealie, Phase 1 map, `main`'s code | 13 / 1 | 309 of 309 | 1 of 1 | 0 | 6 |
| Mealie, re-drafted | 13 / 3 | 802 of 802 | 3 of 3 | 0 | 6 |
| Miniflux, Phase 1 map, `main`'s code | 4 / 0 | 5 of 5 | 0 of 0 | 0 | 4 |
| Miniflux, re-drafted | 4 / 1 | 440 of 440 | 1 of 1 | 0 | 4 |

The new arrows are Mealie's `dev → backend` (4 imports) and `.semgrep → backend` (2) and Miniflux's `root → internal` (`main.go` into `internal/cli`); this branch's `check` already reports them as undeclared on the Phase 1 maps. No box says "not read by the scan" for Python or Go (Mealie's 238 Vue files still do). The pass marks hold. **The backends are still one box each** (Mealie `mealie` 623 files, Miniflux `internal` 550): the draft opens only a package's top-level folders, for every language (Outline's `server` is one box of 947 TypeScript files too). With an overlay `split` of that folder (a measurement on separate copies, not a first run) Miniflux draws 28 boxes and 124 relationships and Mealie 26 boxes and 61, every one import-backed, but the split breaks the pass mark for children side by side (Miniflux `small` 11, Mealie `mealie` 13). Drawing the inside of a large backend needs a grouping rule the draft does not have.

### Names, re-run

The `pathlight-namer` subagent on scratch copies of the three repos, with the Phase 1 overlay removed and the map redrawn unnamed, run headless (`claude -p "Use the pathlight:pathlight-namer subagent for this: Name every box of the pathlight map in DIR"` with this branch's plugin), scored with `bun tests/eval/names.ts --workspace DIR --reference tests/eval/references/names-REPO.json`. The drafts did not change their boxes, so every reference box exists.

| | Phase 1 | Phase 4 | time / cost | notes saying "inferred" |
| --- | --- | --- | --- | --- |
| Outline | 12 of 12 | 12 of 12 (`lint-staged` still misses the translation step, a near miss) | 84 s / $0.30 | 8 of 15 (11) |
| Mealie | 8 of 10 | **9 of 10**: `docs` passes ("User and contributor documentation site: MkDocs …"); `frontend/vuetify.options.js` still fails (the note does not say it is unused) | 60 s / $0.30 | 5 of 13 (8) |
| Miniflux | 3 of 4 | **4 of 4**: `.github` is "GitHub automation and issue templates" | 42 s / $0.22 | 0 of 4 (1) |

No note describes translation files (three large boxes mention translations among their contents, which is true), so `brief`'s list of other files was left as it is. One run per repository.

## Open the big box (2026-10-28)

The draft opens a folder that holds more than half of its holder's read files and, besides, either at least 100 of them (`openFloor`) or nine in ten of them (`openShare`), and has subfolders; the same test applies inside it, a chain of single folders collapses, and a `split` opens any folder with subfolders. An opened folder has its own view with its nine strongest children as cards (`folderCap`, collections among them) and the rest in its everything view. Scratch copies of the reference clones, drafted with `main` (before) and with this phase (after), scored with this phase's `tests/eval/run.ts` both times so the new count is there for both.

| | boxes / relationships | opened folders (children, cards) | files the scorer counts | edges supported | undeclared | most boxes in a readable view | most cards inside one box |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mealie, before | 13 / 3 | none | 802 of 802 | 3 of 3 | 0 | 6 | 4 |
| Mealie, after | 36 / 62 | `mealie` (13, 9), `frontend/app` (10, 9) | 800 of 800 | 62 of 62 | 0 | 12 | 9 |
| Miniflux, before | 4 / 1 | none | 440 of 440 | 1 of 1 | 0 | 4 | 0 |
| Miniflux, after | 30 / 124 | `internal` (16, 9: eight children and the small-folders collection of ten) | 440 of 440 | 124 of 124 | 0 | 18 | 9 |
| Outline, after (with its six journeys) | 15 / 9 | none | 2,417 of 2,417 | 9 of 9 | 0 | 8 | 7 |

- **Outline and opencode do not change.** Their drafts are byte-identical to `main`'s, model and mapping, on copies without journeys; Outline's copy with its six journeys differs by one line, the `#behavior` exclusion that `main` wrote and LikeC4 rejected (on `main` its `check` fails; here it is clean). No opencode folder meets the rule: its biggest over-half folder holds 83 read files at 59%, and its highest share is 82%.
- **Mealie's 802 → 800** is two test files, `frontend/app/tests/setup.ts` and `utils.ts`: `main`'s `frontend/app/**` claimed them by accident, and now `tests/` is not a child of the opened folder, so they are ignored on purpose like every other test.
- **Pass marks hold**: every file claimed, every edge supported, no pair undeclared, no readable view over 20, no view drawing more than nine children of one box.
- **Time**: `pathlight draft` (three runs) Mealie 0.75–0.79 s before, 0.76–0.78 s after; Miniflux 0.56–0.57 s both. `scanWorkspace` (median of five) is unchanged: Mealie 544 / 562 ms, Miniflux 393 / 392 ms (`src/scan.ts` did not change).

**Names.** On the scratch copies with the clones' Phase 1 overlays, every existing key persists: Outline 12 of 12, Mealie 8 of 10, Miniflux 3 of 4, as before. The namer was then run once on Mealie and Miniflux as Phase 4 did (Phase 1 overlay removed, map redrawn unnamed, headless `claude -p` with the `pathlight-namer` subagent; logs and the overlay it wrote under `docs/internal/baseline/{mealie,v2}/phase-4a/logs/`):

| | Phase 4 | now | time / cost | notes saying "inferred" (new boxes) |
| --- | --- | --- | --- | --- |
| Mealie | 9 of 10 | **8 of 10**: `frontend/vuetify.options.js` still fails as in Phase 4; `mealie` now fails for saying "frontend" | 141 s / $0.47 | 11 of 36 (7 of 21) |
| Miniflux | 4 of 4 | 4 of 4 | 108 s / $0.45 | 0 of 30 (0 of 25) |

The `mealie` note that fails reads "The FastAPI backend: HTTP routes call services, which use repositories over SQLAlchemy models … Also serves the built frontend in production." The last sentence is true (`mealie/app.py` line 160 calls `spa.mount_spa(app)`), so the reference's forbidden word, meant for a namer that takes the backend for the whole app, catches a correct note here. One run; the reference was not changed by the build. The review (2026-10-29) corrected the reference: `mealie` now forbids `vue` and `nuxt`, which only a note that puts the UI in the backend folder would say; the same namer overlay scores **9 of 10** against it (`frontend/vuetify.options.js` is the one miss, as in Phase 4), and the Phase 1 overlay stays 8 of 10.

## First day (2026-10-29)

`pathlight brief --first-day` puts the facts and the names together for a person new to the code. What can be measured without asking anyone: whether its **Where it starts** lists the files a person says the app really starts from. Each names reference now carries `entrypoints` (groups of files, any one of which counts), and `bun tests/eval/names.ts` prints the hits and misses after the name scores. Scratch copies of the three clones with their Phase 1 `.pathlight/`.

| | starts the reference names | before (`main`: package.json only) | after |
| --- | --- | --- | --- |
| Outline | `server/index.ts` or `server/main.ts`; `app/index.tsx` | 1 of 2 (`app/index.tsx`, as a file nothing imports) | 1 of 2, the same |
| Mealie | `mealie/app.py` or `mealie/main.py`; `frontend/nuxt.config.ts` | 0 of 2 | 1 of 2: `mealie/main.py`, script “mealie” in `pyproject.toml` |
| Miniflux | `main.go` | 0 of 1 (twelve `_test.go` files filled the list) | 1 of 1: Go `package main` with `func main` |

The two misses are honest: Outline's `start` script runs the built `build/server/index.js`, which the scan cannot map back to `server/index.ts` (it is imported by nothing but is not listed among the twelve largest unimported files either), and Nuxt has no entry file, only its configuration, which the rule leaves out with every `*.config.*`. Test files (`_test.go`, `test_*.py`, `*_test.py`, `conftest.py`) are no longer starts, and a Go file counts as imported when its package is (Go files of one package use each other without an import), which took Miniflux's list from twelve test files to `main.go` and the UI's scripts. Since step 0b (2026-10-30) a file under a migrations folder (`migrations/`, `alembic/versions/`) is never a start either.

**The briefing's rules, since step 0d (2026-10-30):** five parts (what it is, how it is built, where it starts, the journeys, how sure), where **Where it starts** is the starts the project declares (scripts, `bin`, `main`, `__main__.py`/`main.py`, a Go `package main`) and nothing else, one line saying so when there are none, and How sure is one line. A file nothing imports stays in `pathlight brief`'s own list (twelve), a lead for the agent, and Read these first is gone. Re-scored the same day: Outline 0 of 2 (its one hit, `app/index.tsx`, was there only as a file nothing imports), Mealie 1 of 2, Miniflux 1 of 1.

**Names did not move.** The Phase 1 overlays score as before (Outline 12 of 12, Mealie 8 of 10, Miniflux 3 of 4) and the Phase 4a namer overlays as before (Mealie 9 of 10, Miniflux 4 of 4); this phase changes what the namer replies, not what it names. A fresh namer run per clone and one onboarding walk per clone were not done in the build: under `--permission-mode dontAsk` with `Bash(pathlight *)` allowed, the namer's `pathlight name --from - <<'JSON'` heredoc was refused. The review (2026-10-29, `docs/internal/review-2026-10-29-phase-4e.md`) found the cause by bisection and did both. The cause is narrow: Claude Code refuses, under that rule, a heredoc whose body holds a JSON object with a quoted key (`[{"key":"a"}]`; `[]` and `[{}]` pass), headless and as a prompt interactively; a one-line herestring (`--from - <<< '[…]'`) and the per-box form pass. So the namer saves with a herestring.

**The namer, re-run** (Sonnet, the herestring told in the prompt; logs, overlays and scores under `.cache/eval/phase-4e/*/namer-review/`): Outline 15 of 15 boxes named in one batch, 12 of 12 marks, $0.20; Mealie 36 of 36 in two batches, 8 of 10 (`vuetify.options.js` as before, and `mealie`, whose new note has no recipe/meal/shopping word), $0.27; Miniflux 30 of 30 in two, 4 of 4, $0.19. Every reply was the first-day briefing as printed, then journeys, then what it could not tell. The namer opened **no source file** in any run (its only reads were the brief's persisted output) yet wrote 4, 16 and 14 notes without an "inferred" mark, so the briefing's "named from the code" count repeats what the note says, not what was read: a measure to print beside the names score from now on (the `Read` calls in the run's stream), and a rule for the namer.

**Files the namer read**, printed beside the names score for every namer run from now on, because the briefing's **How sure** ("N boxes named from the code") rests on it: the `Read` calls in the run's `stream-json` whose path is in the workspace (the brief's own persisted output does not count), with `jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use" and .name=="Read") | .input.file_path' namer-stream.jsonl`. Since step 0b the namer must mark `(inferred from file names)` on every note for a box whose files it did not open.

| namer run (review, 2026-10-29) | names score | `Read` of a workspace file | other reads | notes without "inferred" |
| --- | --- | --- | --- | --- |
| Outline | 12 of 12 | 0 | one `head` of `build.js` and a script, in the shell | 4 |
| Mealie | 8 of 10 | 0 (one `Read` of the brief's persisted output) | none | 16 |
| Miniflux | 4 of 4 | 0 (one `Read` of the brief's persisted output) | none | 14 |

**The walks** (Sonnet with the plugin, one headless turn per message, a viewer open in a private tmux server so `pathlight point` writes; transcripts and screens under `.cache/eval/phase-4e/*/walk-review/`; copies of the Phase 1-named clones with their journeys):

| | Outline (6 journeys) | Mealie (3) | Miniflux (none: the tracer asked, `start-server` recorded, 6 steps) | parcel (hand-written) |
| --- | --- | --- | --- | --- |
| asked before pointing | yes | yes | yes | yes |
| journeys walked, steps | 2 (3 + 2) | 3 (4 + 2 + 2) | 1, steps 1–3 (the driver cut it) | none to walk |
| boxes after | 4 | 1 | 0 (cut) | 4, two with `--view` |
| points that moved the viewer | 5 of 6 (a `for` loop was refused) | 4, then the clear | 3 | 4, then the clear |
| files read | 3 | 3 | 9 | 2 |
| "inferred" / "not read" sentences | 10 | 5 | 3 | 1 |
| behaviour described without reading | none found | none | none | none |
| messages, cost | 7, $1.67 | 5, $1.14 | 4, $0.88 | 5, $0.69 |

The mark `← agent` was on screen after every point, with a `Went to …` and a Back entry when the box was in another view; the walk needed no viewer change. What it tripped over: `pathlight brief` takes a box key and the journeys name elements by id (four misses), and two of four agents trimmed the briefing instead of pasting it, dropping the fifteen `Where it starts` lines; both are carried to step 0b.

## Resources (2026-11-09)

What the code talks to that is not code (plan `phase-r-resources`, step 1): the draft draws a resource where a file imports a package the table `src/resources/imports.json` leads to it. `tests/eval/references/resources.json` lists, for Outline, Mealie, Miniflux and opencode, what a reader of the code would say each program talks to, with the evidence, and what must not become a box (HTTP clients, types-only packages, test mocks, build plugins). `bun tests/eval/resources.ts` drafts each in memory and scores found, missed, extra and forbidden.

| | before step 1 | after step 1 |
| --- | --- | --- |
| Outline | 0 of 15 | 15 of 15 |
| Mealie | 0 of 6 | 6 of 6 |
| Miniflux | 0 of 4 | 4 of 4 |
| opencode | 0 of 10 | 10 of 10 |
| extra or forbidden | | 0 |

**Read this score generously.** The references were written from the code before `src/resources.ts` existed, but by the same session that then wrote the table, so the table holds every package those references name. It shows the mechanism works end to end (type-only imports and tests left out, one box per SQL engine, an ORM joining its package's driver, Python's `if TYPE_CHECKING:` import no longer hiding the run-time one), not that the table generalizes. One reference entry changed after the first score: Outline's GitLab plugin (`@gitbeaker/rest`), which the draft found and the reference had missed; the entry says so. Step 2 should add a repository the table was not written against.

**Step 2** (compose and the example environment, `--step 2`): 35 of 35, 0 extra, every title as the references expect. Outline's "SQL database" (sequelize alone) becomes PostgreSQL from `docker-compose.yml`'s `image: postgres` and `.env.sample`; Mealie's stays "SQL database", because its code names both psycopg2 and sqlite3 and one compose file running Postgres does not decide that; Miniflux's PostgreSQL is confirmed by `.devcontainer/docker-compose.yml` and `contrib/docker-compose/`; opencode has no such files. No reference repository gains a box only infrastructure declares: Miniflux's devcontainer runs `caronc/apprise`, a service, which adds nothing by rule. The first run of step 2 renamed Mealie's database PostgreSQL, which the reference caught; the rule now names a database only when the code names no engine itself.

**Step 3** (Helm and Terraform, `--step 3`): 41 of 41, adding IBM's Cognos chart `ibm-cacc-prod` 1.4.0 (`.cache/eval/charts/ibm-cacc-prod`, downloaded, extracted and committed in a repository of its own so the listing sees it; the command is in the reference). The chart has no code and no `dependencies:`, so every box comes from `values.yaml`'s `secretNames`: a SQL database (`agentic_db_creds`), Redis, OpenSearch, LDAP, mail and OpenID Connect, each "declared in values.yaml; no code found". `--step 4` lists what names cannot give: the Content, Audit and Noticecast stores (`cs_creds`, `audit_creds`, `nc_creds`, which only the README's prose explains) and Instana (an environment name), 6 of 10 there. Terraform is read as block headers rather than with a vendored HCL grammar (the plan's first idea): a type and an `engine` are all the table needs, and a regular expression over `resource "TYPE" "NAME"` cannot misread them; no reference repository has Terraform, so it is covered by the unit test only.

The scan change behind it: a file's external import is recorded once, at its first import, unless that one only names types and a later one runs (Mealie imports `openai` under `TYPE_CHECKING` and again inside the functions that call it). `scanRevision` is 7.

**Two repositories the table was not written against** (2026-11-09, references written after their first draw, so read them generously too): Infisical (`ce416c9b`, a Node backend and a Go backend, three Helm charts, a dozen compose files) and Sentry's self-hosted install (`a489128`, one compose file and 11 code files). The first draw of Infisical drew its database twice, "PostgreSQL" from the Go backend's `pgx` and "SQL database" from the Node backend's `knex` with `pg` and `mysql2`; an engine box now joins a generic box that already lists its engine, and a generic box with one engine in the whole workspace becomes that engine, so it is one box. Sentry's first draw found five of eight: the table lacked SeaweedFS and the SMTP image, and ClickHouse is built from `./clickhouse` with a local image name, so a compose service that is built here is now looked up by its service name. After: 65 of 65 at `--step 3` over all seven references, 0 extra. A repository with no code the scan reads (the Cognos chart alone) is now drafted as one view of what its infrastructure declares instead of refused, and what only infrastructure declares is on the overview of a drawn repository, where before only a package's arrows put a resource there.

## Programs (2026-11-09)

What the infrastructure runs (plan `phase-r2-workloads`): in a repository with more programs in its charts and compose files than files of code, each Helm workload and each compose service that is not itself a resource is drawn, with an arrow to every resource its files name. `tests/eval/references/programs.json` lists, for the Cognos chart and Sentry's self-hosted compose, the programs and their arrows as read from the files (Cognos: each template's `.Values.secretNames` joined to the secrets `values.yaml` names by kind, and environment names; Sentry: `depends_on` and environment names). `bun tests/eval/programs.ts` scores programs and arrows found, missed and extra.

| | programs | arrows |
| --- | --- | --- |
| Cognos chart | 12 of 12 | 11 of 11 |
| Sentry self-hosted | 46 of 46 | 155 of 155 |
| extra | 0 | 0 |

**Read this generously too.** The same session wrote the references and the reader, from the same reading of the files, so it shows the mechanism works end to end on two real repositories, not that it generalizes. What it leaves out by rule: arrows between programs (Sentry's services reach Postgres through `pgbouncer`, which is drawn as a program with the arrow to Postgres), Cognos's content, audit and notice stores (their secrets name no kind), and Instana (an environment name with no box to reach). The first run named Cognos's workloads after their files; the literal `metadata.name` is now read past the template lines above it. Sentry's `_integration-test/` compose file was counted as a program until the infrastructure reader skipped test folders of that shape.

## Rust (2026-11-10)

The scan reads Rust (`docs/scan.md`, "Languages"; plan `phase-4b-rust.md`). It is measured against Rust's own tools by `tests/eval/facts-rust.ts`, written without reading `src/languages/rust.ts`. It runs on the reference clones themselves and writes nothing into them: cargo's and rust-analyzer's build output goes to `$XDG_CACHE_HOME/pathlight/facts-rust/`, offline (`git status` of both clones was empty after every run). It needs `rustup component add rust-analyzer rust-src` (Rust 1.99.1 here) and `cargo fetch` once per clone.

```sh
bun tests/eval/facts-rust.ts --workspace pathlight-oss-test-repos/atuin --out /tmp/facts-rust.json
```

- **Crates**: `cargo metadata --no-deps` gives each workspace package's declared path dependencies. The scan's file records are collapsed to the package that holds each file.
- **Files**: `rust-analyzer scip`, rust-analyzer's own name resolution (macro expansion, `cfg`). It runs with every feature on and `cfg(test)` off, which matches what the scan reads. A reference pair is file A using a named item (function, type, trait, const, static, macro) that file B defines. Not counted:
  - members (methods, fields, variants);
  - modules;
  - locals;
  - uses inside `#[cfg(test)]` items, which rust-analyzer still indexes in an inline `mod tests { … }` and which the tool finds from the text;
  - test and bench targets.

  Where a build script and its library define the same symbol (rust-analyzer names symbols by package), a use is given the nearest definition.

| | crate pairs: scan / declared / both | file pairs: scan / reference / both | scan found | reference confirms |
| --- | --- | --- | --- | --- |
| atuin `19b66e7fb`, 13 crates, 579 files | 41 / 44 / 41 | 2,376 / 2,275 / 2,271 | **99.82%** (4 missed) | **95.58%** (105 others) |
| bat `fe901f50`, 1 crate, 67 files | 0 / 0 / 0 | 156 / 153 / 153 | **100%** | **98.08%** (3 others) |

**Crates.** No crate pair the scan finds is undeclared, so there are no scan bugs at this level. Three declared dependencies are never named by the code the scan reads: `atuin → atuin-server` and `atuin-server → atuin-client` are dev-dependencies used only by tests, and `atuin-daemon → atuin-history` is declared and unused.

**The 4 atuin pairs the scan misses**, each read in the source:
- 3 are macros called by bare name (`invalid_argument_errors!(…)` in two `pb.rs` files, `new_uuid!(RecordId)` in `atuin-domain/src/record/mod.rs`). A macro reached by text order is a stated gap; one reached by a path (`crate::bat_warning!`) is followed.
- 1 is a path inside an attribute (`#[arg(long_help = fl!(…, atuin_common::docs::url(…)))]` in `atuin/src/command/client/stats.rs`).

**The 105 atuin pairs only the scan has** are all of kinds the scan reads on purpose:
- **31 platform alternatives.** `#[cfg(unix)] use unix as platform;` and its Windows twin, or `launchd/macos.rs` beside `launchd/unsupported.rs`. The scan reads every `cfg`, so a name reaches both; rust-analyzer on Linux sees one.
- **30 from files only another platform compiles.** `macos.rs`, `windows.rs` and `unsupported.rs` are 33 files rust-analyzer did not index here; their imports are real on those platforms.
- **23 to code `tonic::include_proto!` generates.** The scan points to the `pb.rs` or `search/mod.rs` that includes it; rust-analyzer's definition is in the generated file under the build directory.
- **11 module imports** (`use crate::grpc;`, `use atuin_octavo::pb;`). The reference does not count modules.
- **6 re-exports of an outside crate.** `atuin_common::units::ByteSize` is `pub use bytesize::ByteSize`; the scan keeps the import on the file that re-exports it.
- **2 glob re-exports** that nothing uses (`pub use model::*`).
- **2 feature alternatives** (`logs/otel.rs` picks `otel/disabled.rs` or the enabled one by feature).

bat's 3 are:
- 2 glob re-exports nothing uses (`pub use crate::assets::build_assets::*`, `pub use super::assets::assets_metadata::*`);
- 1 table `include!` generates at build time (`builtin::BUILTIN_MAPPINGS`).

**What the comparison changed in the scan.** The first runs were bat 89.9% / 94.7% and atuin 82.8% (most of that a reference counting test code). Each disagreement was read in the source and fixed in the scan with a test case:
- an exported macro is at the crate's root but declared in its own file;
- paths inside macro arguments are read;
- a glob takes only the names the file writes, followed to the file that declares each;
- a child's glob or plain `use` of its parent also reaches what the parent brought in with a private `use` (`use crate::handlers::ErrorResponse`);
- an alias stands for every path a `use` gave it under different `cfg`;
- a path through a re-exported module (`pub use atuin_client::theme;`) goes on to the declaring file;
- `pub(in crate::service)` is no import.

**Grammar.** `tree-sitter-rust` 0.24.0 has local parse errors in 18 atuin files and 3 bat files (`&raw` read as a raw borrow, `unsafe extern "C"`, negative const generics). None cost an import the reference has.

**Time.** `scanWorkspace`, median of five, separate processes:
- atuin 1,349 ms and bat 407 ms (budget 2 s);
- Mealie 567 ms and Miniflux 419 ms, unchanged.

The Outline, Mealie, Miniflux, Infisical and opencode scans are byte-identical except where Infisical has one Rust file (`wasm/ironrdp-decoder/src/lib.rs`, now read).

**The map** (scratch copies, `pathlight setup --yes`, then `tests/eval/run.ts`):
- **atuin.** Before: 148 boxes, 0 relationships. After: 165 boxes, 604 relationships all backed by imports, every file claimed, no pair undeclared, no readable view over 20 boxes, at most 10 cards inside one box.
- **bat.** Before: no map at all ("No source in a language the scan reads"). After: 29 boxes, 98 relationships, the same marks.
- **Resources** (`tests/eval/resources.ts`): atuin 3 of 3 (SQL database, Prometheus, OpenTelemetry collector), bat 0 of 0 with nothing extra; 68 of 68 at step 3 over all references. Programs are unchanged: 58 of 58 programs, 166 of 166 arrows.
- **The namer**, run once headless (Sonnet, as in Phase 4e; logs in `.cache/eval/phase-4b/`):
  - atuin: 165 of 165 boxes named, 19 from the code and 146 inferred from file names, $0.55. "What it is" reads "Atuin: magical shell history — Replaces shell history with a SQLite database …".
  - bat: 29 of 29, 6 from the code, $0.22.

  There are no name references for these repositories; the notes are for David's live test.

## Uses (2026-11-10)

Phase 5 (`docs/internal/plans/phase-5-uses.md`): each import records how the file uses each name it takes (`calls`, `renders`, `constructs`, `extends`, `references`, `types`; `docs/scan.md`, "Uses"), the draft draws an arrow only where code is used and titles it by what is used, `check` does not ask for an arrow that only shares types, and a journey step that names its function is checked against the uses.

### Types only, against the compilers

`bun tests/eval/facts-uses.ts --workspace DIR`. TypeScript: each tsconfig is emitted with the project's `tsc` (7.0.2) into a temporary folder, with `verbatimModuleSyntax` and `emitDecoratorMetadata` off; an import binding the emit drops is types only to the compiler. Imports are read from the source and the output with Babel's parser, not the scanner's tokenizer. Go: `tests/eval/facts_uses_go` type-checks the workspace with `go/types` (standard library only, offline) and says, per file and imported workspace package, whether any use is outside a type position. Only imports the scan resolves into the workspace count; those written as type imports are left out (both sides agree by construction).

| | compared | scan says types only | compiler says types only | precision | recall |
| --- | --- | --- | --- | --- | --- |
| this repository (names) | 1,099 | 1 | 1 | 100% | 100% |
| Outline (names) | 14,054 | 1 | 1 | 100% | 100% |
| opencode (names) | 21,654 | 345 | 349 | 100% | 99.14% |
| opencode (statements) | 15,716 | 263 | 266 | 100% | 98.87% |
| Infisical (names) | 40,045 | 12,545 | 12,918 | 100% | 99.53%, 314 kept on purpose |
| Infisical (statements) | 25,166 | 6,849 | 7,148 | 100% | 99.55%, 268 kept on purpose |
| Miniflux (file → package, Go) | 860 | 68 | 102 | 100% | 100%, 34 kept on purpose |

- **Precision is what matters**: a name the scan wrongly calls types only would hide a real arrow. No such name was found in the four TypeScript repositories or in Go. Infisical (added on the review's advice: Outline and this repository write nearly every type import as `import type`, so they test little) had two before the last fix, enum members used as computed keys in a type (`{ [HoneyTokenType.AWS]: … }`); a computed key in a type is now a value.
- **opencode's misses** keep an arrow the compiler would drop: generic arguments that hold an object type with a `;` (`new Map<string, { ref: Location.Ref; at: number }>()`) or sit next to a logical operator are read as values on purpose, and one binding is used only as a call through a typed local (below). Infisical's 314 are calls through typed locals, its other misses of the same cautious kind.
- **Miniflux's 34** are files that call methods through a field or parameter typed with the other package (`store *storage.Storage`, then `h.store.UserByUsername(…)`): `go/types` calls the import types only, the scan keeps the arrow because the file runs that package's code. Read in the code, all are real calls (`internal/api/middleware.go → internal/storage/storage.go`: `Storage.CheckPassword`, `Storage.UserByAPIKey` …).
- **Outline** writes nearly every type import as `import type`, so only one plain import there is types only. **This repository** has one unused import (`src/viewer/footer.ts`'s `clip`), which the compiler drops and the scan keeps (an import with no use read carries code).
- **Python and Rust have no independent answer** here: CPython has no notion of a type-only import, and rust-analyzer's index says what a name resolves to, not whether the use is in a type position. They are covered by the fixtures in `tests/scan-uses.test.ts`, and the arrows they lose were read by hand (below).

**What the comparison changed in the scan** (each with a test). The first opencode run was 72% precise:
- the tokenizer read template literals' `${…}` as text and lost its place after a quote in a regular expression inside one; it now reads template expressions as code (a dynamic `import()` inside one is now found, and line numbers after JSX text with an apostrophe are right);
- JSX: text and attribute names were read as code (`<Text type="…">`, `:{x}:`); `.tsx` and `.jsx` files now read an element's tag name and its `{…}` expressions only, skip comments between attributes, a generic element's type arguments (`<List<Item>>`), and do not mistake `type F = <T>(x: T) => T` or `open?<T>(…)` for an element;
- a class head's own object literal (`class X extends Schema.Class<X>("id")({ … }) {}`, Effect's style) was taken for the class body; an object key named `class` started a class; a spread (`...value`) was read as a property;
- `export { a }` followed by `export * as B from "./b"` with no semicolon was read as one re-export of `a` from `./b` (a bug in the import reader since Phase 1: opencode had a file importing itself);
- calls through a typed local counted array and common methods (`tools: Tool[]`, then `tools.map(…)`, or `config.clone()`).

The review then found, each now with a test: a Python keyword argument's value (`response_model=UserOut`) was skipped; an imported name used as a `case` label was skipped; a comparison (`c < LIMIT && t > (c + 1)`) was read as generic arguments; an `as` type ran past `||`; and a call on a Rust trait object (`source: &dyn SessionSource`, then `source.analyse()`) was not a call through a typed local.

### The map

`draftOf` on each repository, before (`main` at `62effc5`) and after. Before, every pair with an import was drawn. After, drawn plus types only is the same total on every repository: nothing is added or lost, only moved out of the views.

| | arrows before | drawn after | types only (in no view) | drawn arrows titled by their uses |
| --- | --- | --- | --- | --- |
| this repository | 221 | 203 | 18 | 197 |
| Outline | 9 | 8 | 1 (`server → app`) | 7 |
| opencode | 2,826 | 2,536 | 290 | 2,250 |
| Mealie | 62 | 62 | 0 | 55 |
| Miniflux | 124 | 116 | 8 | 101 |
| atuin | 591 | 509 | 82 | 405 |
| bat | 98 | 77 | 21 | 57 |

- Titles read `calls loadOrder, saveOrder`, `calls CreateFeed +7`, `extends MealieModel`, `uses LOCALE_CONFIG`, or, when no member name fits in 32 characters, the type (`calls Storage`). An arrow keeps its import count as its title when nothing fits or no use was read (a side-effect import, `require`, a stylesheet).
- **Read by hand.** Miniflux's 8 (all agreed by `go/types`): `internal.integration → internal.model_` (22 imports) is the one that matters: every integration takes a `*model.Entry` and reads its fields without calling into `model`. bat's 21 and atuin's 82 were sampled (bat: `input → error` and `lessopen → error` use only the `Result` alias; atuin: `atuin_daemon.server → atuin_daemon.search` names `SearchServer<…>` in a field type only, `atuin_ai.session → atuin_ai.usage` names `UsageSnapshot` in signatures only). One sample was wrong and is fixed: bat's `output → paging` brings `PagingMode`'s variants in with `use self::PagingMode::*` and matches on them, a value use; a name a `use` path reaches through now counts as one.
- **Resources and programs are unchanged**: 68 of 68 at step 3, 58 of 58 programs, 166 of 166 arrows.
- **Model scorer** (`tests/eval/run.ts`) on fresh drafts: Outline, Mealie and Miniflux 100% of files claimed, 100% of arrows supported, no pair undeclared.

### Names

The namer once each, headless, on fresh drafts of the three hard-box repositories, with this branch's plugin (the brief now lists what each arrow uses: `imports from: internal/config (2: calls Opts), internal/reader (1: calls ParseSrcSetAttribute)`), scored with `tests/eval/names.ts`:

| | Phase 4 | now | time / cost |
| --- | --- | --- | --- |
| Outline | 12 of 12 | 12 of 12 | 53 s / $0.33 |
| Mealie | 9 of 10 | 9 of 10 | 82 s / $0.42 |
| Miniflux | 4 of 4 | 4 of 4 | 66 s / $0.34 |

As the plan expected, the references sit at their ceiling and cannot show the words helping; they show nothing got worse. Outline's "Where it starts" lists `build.js` and two release scripts, not `server/index.ts` and `app/index.tsx` (0 of 2), and does the same on `main`: not this phase.

### Flows

No recorded journeys survive from earlier runs, so the three Outline questions were traced once with the `d` request (`flowMessage`, the `app` box, no files listed) on the named Outline copy, headless, through the tracer: 69 s / $0.46, 116 s / $0.57, 81 s / $0.66. `tests/eval/flows.ts`: **0 of 3** (Phase 2b: 1 of 3). Every key file was read (4/4, 5/5, 5/5) and every required hop but one was found in order. What fails is new: the map now has resource boxes, and the tracers added hops to them (`server → sql`, `server → redis`, `plugins → slack_identity`); the scorer judges a hop by imports between files, so it calls those invented. That is the scorer missing a kind of edge the map gained in Phase R, not a wrong trace. Slack still misses `server → plugins` as in Phase 2b.

Two steps named their function (`@ file#function`), both on the acting box's own files (`signIn` in `server/utils/authentication.ts` on `server → sql`): the tracer uses `@` for either end of a hop. The call check skips a function in the step's own box for that reason (a test covers it), so `pathlight flows` reports nothing on these journeys. On Miniflux, a journey with `internal.api -> internal.http: … @ internal/http/response/html.go#HTMLServerError` is reported "no file of api calls HTMLServerError", which is true (the API answers in JSON); the same journey's step calling `json.go#JSON` is not.

### Time

`scanWorkspace`, median of five in one warm process (after one unmeasured scan), `main` at `62effc5` and this branch, the same hour:

| | Outline | Mealie | Miniflux | atuin | bat | Infisical |
| --- | --- | --- | --- | --- | --- | --- |
| `main` | 456 ms | 589 ms | 406 ms | 1,569 ms | 390 ms | 2,673 ms |
| this branch | 616 ms | 845 ms | 546 ms | 1,881 ms | 442 ms | 3,708 ms |

Every budgeted repository stays under 2 s; atuin has the least room. In separate processes the machine measured slower that hour for both (atuin 2,332 against 3,120 ms; the Rust phase measured `main` at 1,349 ms in a quieter hour), so compare within a row, not with older tables. Infisical was already over the budget. The cost is the reading of uses: the TypeScript token pass, and for tree-sitter languages a walk that keeps its own ancestors (asking a node for its parent calls into the parser each time).

## Watch it being built (2026-11-11)

Phase 6 (`docs/internal/plans/phase-6-watch-it-built.md`): `pathlight refresh` at the end of each turn, planned boxes on a drawn map (`plan --new`), and a request to have new boxes named.

### Ids under a redraw

Simulated on the scans of the seven reference clones (`draftOf` with files added, nothing written into the clones). A new folder of three files moves no id on 7 of 7; of one or two files, none on 6 of 7 (Mealie's `mealie` holds exactly two small folders, so a third makes the "small folders" collection and moves both); a fourth loose file in Mealie's `mealie` makes "loose files" and removes `mealie.mealie.root`. A small folder grown to three files changes its id in 22 of 23 cases, but only when a redraw is due for another reason: its files are still claimed, so growing alone is no reason to redraw. Names never move (the overlay is keyed by path). A planned box is its own box from its first file, so the box the agent declared never makes or joins a collection; a redraw that would remove an id a journey names is held back, and the agent's plan follows a moved id through its key.

### Flows

The scorer backs a hop to or from a resource box by the packages that lead to it (the mapping's `resources`, as `check` judges such an arrow): a cited file of the other box imports one, itself or through one file of its own box that does (Outline's commands and the collaboration server reach `sequelize` through `server/storage/database.ts`). Re-scored without re-tracing, the three Outline journeys of Phase 5: **2 of 3** (`collab-keystroke` and `create-document` pass; 0 of 3 before). Slack still misses `server → plugins` and invents `app → plugins`, a real miss.

### The map

`pathlight draft` on the named Phase 5 copies of Mealie, Outline and Miniflux writes the same model, mapping and overlay byte for byte on `main` and on this branch, so the model scores are unchanged (planned and `standalone` entries change nothing when an overlay has none).

### Time

The end of a turn before (`check --quiet` then `diff --quiet`, two processes, two scans of the working tree) and after (`refresh --quiet`, one), warm (the base commit's scan cached), three runs each on a fresh draft of a copy, seconds:

| | atuin | bat | Infisical | Mealie | Outline | Sentry self-hosted | Miniflux |
| --- | --- | --- | --- | --- | --- | --- | --- |
| check + diff | 4.71–4.98 | 1.71–1.74 | 8.62–8.76 | 2.38–2.44 | 1.97–1.99 | 0.71–0.72 | 1.81–1.83 |
| refresh | 2.74–2.78 | 0.95–0.97 | 4.81–4.97 | 1.28–1.33 | 1.10–1.14 | 0.44–0.46 | 1.03–1.05 |

A turn that redraws (a new package of three files) took 1.20 s on Miniflux and 3.07 s on atuin, still under the old pair. On every fresh draft a turn that adds nothing redraws nothing and writes nothing (the model's time stamp does not change).

### One live session

A Miniflux copy with its named map, Claude Code 2.1.316 on Sonnet 5.5 with this branch's plugin (`--plugin-dir`, the installed one off for the session). The viewer's `t` request on `api`: "add a /healthz/details endpoint in a new internal/health package that reports the version and whether the database answers". The agent ran `plan --new internal/health --title "Health details"` before writing, wrote the package, and at the end of the turn the map had `Health details` solid with `api → health "calls Check"` and `health → version`; nothing was asked, since the box had its name. A second, plain prompt (add `internal/uptime`): the agent declared that one too. A folder written by hand before a third turn (`internal/feedstats`, undeclared): the Stop hook woke the agent once ("Stop hook feedback"), it handed the key to the namer, the box became "Feed entry counts", and the next stop asked nothing. Tokens: the first turn 3,247 out, 407k cache read, 28k cache written; the wake-up turn 328 out, 109k cache read; the namer 652 out, 26k cache read, 10k written. `refresh` on that copy takes 1.02–1.08 s. The namer's box is left out of the crowded `internal` view as minor (no importer, 23 boxes), so it shows only in that view's "everything" view: a box nobody declared is kept only by the same rules as any box.

## Where it runs (2026-11-13)

What each deployment file runs (plan `phase-7-deployment`): one frame per compose file, Helm chart or Terraform folder (later Procfiles, systemd units and plain Kubernetes manifests), holding an instance of each resource it runs and each service tied to the code it ships, by the lines that say so. `tests/eval/references/deployment.json` lists, for Mealie, Infisical, Outline, Miniflux, atuin and avocano (GoogleCloudPlatform/avocano at `79153f7`, the reference with Terraform), the frames, the resource instances in each, every service that runs the repository's own code with the folders it runs and the rung of the plan's decision 3 that reaches it, the image-only services that must stay untied, and the frames that must not appear (test compose files, devcontainers, bat's highlighting fixtures). bat, Sentry self-hosted and the Cognos chart expect no frame: R2 already draws the last two. `bun tests/eval/deployment.ts` drafts each in memory and scores frames found, missed, extra and forbidden; instances right, missed and extra; ties right, partial, untied and **wrong, which must stay 0**. `--step N` expects only what the plan's steps 1 to N draw.

On `main`, before any reader: frames 0 of 19, instances 0 of 25, ties 0 of 11. Of the 23 services that run the repository's code, 11 are reached by a rung (6 by `build:`, 1 by the Dockerfile's `COPY` lines, 4 by a command named as a declared start); 7 name only an image and 5 a command no rung reads.

After step 1 (frames and resource instances from compose files, charts and Terraform; `--step 1`): frames 8 of 8 with none extra or forbidden, instances 21 of 21 with none extra, no wrong tie (ties are step 2). Resources stay 68 of 68 at step 3 and programs 58 of 58 with 166 of 166 arrows; the draft of the pinned opencode is byte-identical to `main`'s. One table entry was added on the way (`mailhog` forks are a mail server), which the references name.

After step 2 (services tied by `build:`, by the Dockerfile's `COPY`, `cargo build` and `go build` lines, or by a command named as a declared start; `--step 2`): frames 9 of 9, instances 21 of 21, ties 7 of 7 with none wrong, partial or untied, and the 3 image-only services in those frames held untied (drawn as plain boxes). Over every step, the 4 ties still missing are step 3's (Outline's Procfiles, atuin's systemd unit). The other scores did not move, and the opencode draft is still byte-identical to `main`'s. The scorer changed once in this step: a package nested in a folder is its own, so a tie of Infisical's `backend` service to the `backend` box covers `backend/` even though `backend/bdd` is a separate package. The draft's rung 2 reads folders the same way, so the scorer can no longer catch a draft that splits nested packages wrongly. With the earlier scorer the same draft scores 4 right and 3 partial, all three Infisical services tied to `backend`. The review of step 2 found three wrong choices the references do not exercise, now fixed and tested: a build folder of configuration only (`./nginx`) was tied to the root package; a script was looked up in the root's package.json instead of the compose file's folder's; and a plain service's `depends_on` went to the first instance of a resource instead of the service it names.

After step 3 (Procfiles, systemd units, plain Kubernetes manifests, and compose files found by their content in a folder named for compose; every step): frames 19 of 19 with none extra or forbidden, instances 25 of 25 with none extra, ties 11 of 11 with none wrong, partial or untied, and all 7 image-only services held untied. A Procfile or a unit names no image, so it is a frame even when no line is tied (Miniflux's `web: miniflux.app` and `/usr/bin/miniflux`, avocano's gunicorn); a compose file or a manifest still needs a resource on the map or a tied service. Outline's draft is flat (one package, no package box): a process tied to that package is tied to every top-level box together, drawn as one closed card that work anywhere inside those boxes lights. Resources stay 68 of 68 at step 3, programs 58 of 58 with 166 of 166 arrows (Procfile, unit and manifest processes are not R2's programs), and the opencode draft is byte-identical to step 2's.

**Read this score generously.** The same session wrote these references and will write the reader, from the same reading of the files. A reviewer with a fresh context then checked every entry against the clones (all citations held; it added one optional instance and made the scorer count a tie on any service the reference does not list as code as wrong). The references were written first, from the files and not from any code, but until a second session or a hand check has gone over them the score shows the mechanism works end to end, not that it generalizes.

A second session went over Infisical and Outline on 2026-11-15 (the Phase 7 review): every cited line is what the reference says it is, the service counts are right (3, 23 and 12 in Infisical's three compose files), and no entry is wrong. Three things in the score still lean on the reader. The optional frames are never judged, and the draft draws two of them (Infisical's `sink/redis-cluster` and `sink/redis-sentinel`, a scratch folder, with Sentinel processes as instances of Redis). An instance is expected only for a resource the map has, so Infisical's `openldap` is a plain service because the import table does not know the fork `@infisical/ldapjs`. And the two scorer rules for a tie (a nested package is its own; `.` is covered by every top-level box) are the draft's own rules. Mealie, Miniflux, atuin and avocano have had the reviewer subagent's pass only.

## The crowded overview (2026-11-25)

Phase 7r step 2 (`docs/internal/plans/phase-7r-recording-findings.md`, decision 2). The scorer already counts every node of a view, resources included, toward "no readable view over 20 boxes in all"; the draft did not, so an overview with many resources failed it. Past `crowdedAbove` boxes the overview now keeps the resources the most boxes use (ties by files, then name) and draws the rest as one collection, `N more resources` (`more_resources`, key `resources:more`), which opens `more_resources_all`, a view of every resource. A folded resource is a child of that collection, so its id is `more_resources.<id>`; views below the overview name it rather than the fold.

Fresh drafts, `main` at `9b6276d` before and `overview-cap` after, scored with `tests/eval/run.ts` (Outline from one frozen copy, since the live recording was editing the clone):

| | overview boxes before → after | readable views over 20 before → after | still over 20 (not the overview) |
| --- | --- | --- | --- |
| Outline | 23 → 20 | 1 → 0 | none |
| Infisical | 25 → 20 | 2 → 1 | `backend_components` 27 |
| opencode (pinned) | 22 → 20 | 2 → 1 | `gui_extensions_loose_components` 22 |
| Mealie, Miniflux, sentry-self-hosted | not crowded | 1, 1, 2 (unchanged) | `mealie_mealie_components` 21, `internal_components` 21, two compose views 23 |
| atuin, bat, avocano | not crowded | 0 (unchanged) | none |

Files claimed, arrows supported and pairs undeclared are unchanged on every repository, and the resources scorer is identical (54 of 54 at step 1, 68 of 68 at step 3). At 140×45 the overview fits at 50% zoom on Outline (41% before), 51% on Infisical (39%) and 56% on opencode (39%); at 200×60, 69% (56%), 71% (54%) and 77% (55%). Long resource names are still clipped at 140×45, the fold's own title among them.

The fold never takes a single resource (2026-11-28, `7r-followup`): when the code boxes alone fill the overview, one fold box for one resource saves nothing. The nine repositories above, drafted from one frozen copy each before and after, give byte-identical drafts and scores, and the resources scorer is unchanged (54 of 54, 68 of 68): none of them folds just one.

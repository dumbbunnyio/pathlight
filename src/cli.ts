#!/usr/bin/env bun
import { scannedLanguages } from "./languages";
import { parseArgs } from "node:util";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { listViews, overviewId, selectView } from "./catalog";
import { Config, Effect, Schema } from "effect";
import { io, json, failure } from "./effects";
import { writeReady } from "./ready";
import { atShellPrompt, showView } from "./tmux";
import { ActivityBinding, readActivityConfig, writeActivity } from "./activity";
import { homeOf, mappingPath, modelFile } from "./layout";
import { claudeActivity, claudeJournals, claudeSession } from "./claude";
import { initGlobal, initWorkspace } from "./init";
import { scanWorkspace } from "./scan";
import { draftWorkspace, generatedMarker, journeyIds } from "./draft";
import { checkAndRecord } from "./stale";
import { planDrop, planNew, setPlan } from "./plan";
import { formatRefresh, readRefreshed, readSettings, refreshWorkspace, saveRedraw } from "./refresh";
import { diffReading, formatDiff, recordDiff } from "./diff";
import { formatCheck, hasFindings } from "./check";
import { checkFlows, formatFlows, hasFlowFindings } from "./flows";
import { setPoint } from "./point";
import { briefOf, changedBoxes, contextOf, entryPointsOf, firstDayOf, formatBrief, formatContext, formatEntryPoints, formatFirstDay, formatNamed, nameBoxes, select, type NameEntry } from "./brief";
import { readKeys } from "./edit";
import { addFlow, formatAdded, removeFlow } from "./flow-write";
import { doctor, formatDoctor, hasFailures } from "./doctor";
import { contract, updateHint } from "./contract";
import { setup } from "./setup";
import { seeView } from "./see";
import { paneView } from "./pane";
import { saveBrowser, saveClaude, savedBrowser, savedClaude, type Where, wheres } from "./theme";

const help = `pathlight list [--workspace PATH]
pathlight scan [--workspace PATH] [--out FILE]
pathlight check [--workspace PATH] [--json] [--strict] [--quiet]
pathlight diff [--workspace PATH] [--base REV] [--json] [--quiet]
pathlight refresh [--workspace PATH] [--quiet] [--no-ask] [--hook claude]
pathlight flows [--workspace PATH] [--json] [--strict] [--quiet]
pathlight flow add ID --title TEXT --reads FILE,FILE --step "FROM -> TO [over http|websocket|process]: EVENT [@ FILE#FUNCTION]" ... [--workspace PATH] [--project NAME] [--force]
pathlight flow remove ID [--workspace PATH]
pathlight brief [KEY ... | --changed | --first-day] [--workspace PATH] [--json]
pathlight name KEY --title TEXT --note TEXT [--workspace PATH]
pathlight name --from FILE|- [--workspace PATH]
pathlight plan [ELEMENT ...] [--workspace PATH]
pathlight plan --new FOLDER --title TEXT [--note TEXT] [ELEMENT ...] [--workspace PATH]
pathlight plan --drop FOLDER [--workspace PATH]
pathlight point [ELEMENT [--view VIEW] [--journey ID --step N]] [--workspace PATH]
pathlight draft [--workspace PATH] [--out DIR] [--force]
pathlight init [--workspace PATH] [--no-claude-hooks]
pathlight init --global
pathlight show VIEW [--workspace PATH] [--project NAME] [--pane %ID] [--socket PATH]
pathlight view VIEW [--workspace PATH] [--project NAME] [--select ELEMENT]
pathlight see VIEW [--workspace PATH] [--project NAME] [--cols N] [--rows N] [--select ELEMENT] [--keys KEY,KEY] [--ansi] [--follow] [--agent] [--zoom]
pathlight open [VIEW] [--workspace PATH] [--project NAME] [--here | --split] [--pane %ID] [--socket PATH]
pathlight pane [VIEW] [--workspace PATH] [--project NAME] --cols N --rows N [--session ID --source claude] [--select ELEMENT] [--socket PATH]
pathlight web [VIEW] [--workspace PATH] [--project NAME] [--select ELEMENT] [--session ID --source claude] [--open | --port N] [--rune]
pathlight record --workspace PATH < claude-hook.json
pathlight doctor [--workspace PATH]
pathlight needs N
pathlight config get claude|browser | pathlight config set claude pane|tmux|web | pathlight config set browser COMMAND
pathlight config get redraw [--workspace PATH] | pathlight config set redraw on|off [--workspace PATH]
pathlight setup [--workspace PATH] [--yes]

scan reads the source statically and prints files, imports and what it could not read as JSON.
check compares the LikeC4 model and .pathlight/pathlight.activity.json with that scan: unmatched globs, unmapped files,
relationships with no import behind them and imports with no relationship. --strict exits 1 if anything is found. --quiet prints nothing (the Stop hook uses it); every check records its counts for the viewer's out-of-date badge.
diff compares the relationships the imports support now with those at a git commit (default HEAD): which the working tree added or lost, and new imports with no relationship. The viewer draws them; static evidence only.
refresh is what the end of an agent's turn runs (the Claude Stop hook, OpenCode's plugin): one scan, the check's counts, then on a map pathlight draft drew a redraw when files landed where no box claims them, a planned box has files, a box's files are gone, or a file that runs things added or dropped a service, then the diff's counts. A .c4 file of your own in .pathlight/ beside the drawn model makes the map yours: it is checked, never redrawn, and refresh and check say so. A redraw keeps every name, writes nothing when nothing changes, and is not written when it would remove a box a journey uses (check then says so). A model a person wrote is never redrawn; config set redraw off stops it for one workspace. New boxes nobody has named are asked about at most six a run and each once; --no-ask says nobody will be asked after this run, so they keep waiting for the next run that asks; only --json carries the request, so a refresh without it asks nobody either.
flows checks the state diagrams an agent wrote (*.behavior.c4) against the files they name and the commit they were synced at: files that are gone or changed since, arrows with no event, decisions with one answer, states nothing reaches, states that name no file. A flow is the agent's reading, so this finds what is wrong or old, never that it is right. --strict exits 1 if anything is found.
flow add writes a journey you worked out from the code: a LikeC4 dynamic view of hops between components, as ID.behavior.c4, stamped with the commit and the files you read. It checks every component against the model and takes the file back out if the model would stop compiling; it decides nothing about what happens. A step can name the function it calls with a trailing @ FILE#FUNCTION: the file must be one you read and must export that name, and its declaration is copied as written (pathlight flows says when it changes). A hop the code makes over HTTP, a websocket or a spawned process, which no import backs, is written FROM -> TO over http: EVENT, and flows does not report it as missing from the model; use it only when you read both the request and the code that answers it. flow remove deletes only a file flow add wrote.
brief lists, for each box of the draft (or only the boxes under the keys you give, a box's key or an element id from the model, children first), the files it owns with their sizes, what it imports from and what imports it, what is inside it and any name it has: what an agent needs to say what each box is for. With no keys it opens with what the project says about itself (its package description and the start of its README). brief --changed lists only the boxes that are new or whose files changed since pathlight name recorded them, so a later run names just those. brief --first-day prints the briefing for a person new to the code: what it is, how it is built, where the project declares it starts, the journeys to follow (F in the viewer) and how sure the names are, derived each time from the scan, the names and the recorded journeys and stored nowhere. name saves the names and notes the agent worked out (one box with --title and --note, or many from a JSON file of {"key","title","note"} entries, a dash for standard input) as the agent's reading (by "agent"), redraws once, never replaces a name a person wrote, and refuses a key that is not a box.
plan says which elements you are about to work on (ids from the model); the viewer outlines them and marks activity outside them. No ids clears the plan.
plan --new declares a folder you are about to create, on a map pathlight draft drew: the map gets a dashed box with your --title where the folder will sit, and the plan is that box and any ELEMENT given. When its files exist the next redraw makes it solid and keeps the name. On a map a person wrote it changes nothing: add the element to the model instead. plan --drop takes back a plan --new whose folder has no files: the dashed box leaves the map and the plan.
point asks an open viewer to select one element (an id from the model, or a box's key from brief) once (in --view if given, else in a view that draws it) and mark it as the agent's pointing until a key is pressed; it never makes the viewer follow. Ids and a time only. With --journey and --step (a journey's id from pathlight flows and a step's number) the viewer reads that journey at that step, as F would, until esc or the next pointer. With no viewer open on the workspace it does nothing and says so; with no element it clears the pointer.
draft writes a first architecture picture made from the code alone (packages, folders and the imports between them), with no model
in the loop. It never rewrites a LikeC4 model you wrote: use --out DIR, or --force to replace one.
needs is what the plugins ask before anything that writes: it prints nothing and exits 0 when this binary can do what contract N asks, and says to update it otherwise. A binary older than this command fails it too, so the plugins catch every pathlight older than they need.
setup is the first run: it checks the machine and the workspace, says what it would write, and with --yes draws a first model from the code when there is none. It never rewrites a model you wrote and leaves hooks and recording to init.
init wires Claude Code hooks, the pathlight skills and the OpenCode plugin into a workspace. init --global registers the OpenCode plugin for every project instead (in OpenCode's own opencode.json); it records only in projects with a mapping.
show opens or updates an owned tmux pane; outside tmux it opens the map in a browser window instead (pathlight web --open). view runs in the current terminal; --select opens it with that element selected.
see prints what the viewer would show as text, from a private tmux server at --cols by --rows (default 120 by 36), after sending --keys (tmux key names, comma separated). It never touches your panes. --agent puts a pane running cat in that private server as the agent's pane, so t, m and d can be drawn and sent; nothing leaves it. Beside it they open a modal, as they do beside your agent; --zoom puts the viewer in a split beside that pane and zooms it, the full screen where the conversation is hidden, so they open the talk column. For agents and tests.
web serves the map to a browser on 127.0.0.1 and prints its address, which carries a token for this run only; Ctrl-C stops it. The page is the terminal viewer drawn by the browser: the same header, diagram, inspector and footer, the same words and keys, in the theme the terminal would use. VIEW is the view it opens on, the overview if none. --open opens it in a window of its own instead (the first Chromium-family browser found, in Pathlight's own profile, or the one pathlight config set browser names) and returns: one window per workspace, and its server stops when the window closes; B in the viewer does the same. --rune serves the experimental Rune page instead (WebGPU; built only with sh scripts/build-web.sh).
pane draws the viewer for a host that shows it in its own window (the Claude Code plugin's pane beside the conversation): frames on standard output, keys over a Unix socket, the talk's requests handed back to the host to send as your prompt. It is bound to the session named (the plugin always names its own), never follows, and ends when its output closes.
open follows the most recent session and shows VIEW if given, else the view named index, else the first view.
Typed at a shell prompt in tmux it turns that pane into the viewer; run by an agent it splits a pane beside it. Outside tmux, typed in a terminal it draws there, and run by an agent or a plugin it opens the map in a browser window.
--here always uses the current terminal and --split always splits.
Use --pane explicitly when launching from a background agent service.
Add --follow to watch the most recently active recorded session, or
--session ID --source opencode|claude to bind to one session.
`;

const abort = new AbortController();
process.on("SIGTERM", () => abort.abort());
process.on("SIGINT", () => abort.abort());
process.on("SIGHUP", () => abort.abort());

const readStdin = io("CLI.stdin", async () => {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of Bun.stdin.stream()) {
    bytes += chunk.byteLength;
    if (bytes > 1_048_576) throw new Error("Hook input exceeds 1 MiB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
});

let readyPath: string | undefined, paneCommand = false, webCommand = false;
try {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2), allowPositionals: true,
    options: {
      workspace: { type: "string", default: "." }, new: { type: "string" }, drop: { type: "string" }, hook: { type: "string" }, project: { type: "string" },
      pane: { type: "string" }, socket: { type: "string" },
      ready: { type: "string" }, help: { type: "boolean" },
      session: { type: "string" }, source: { type: "string", default: "opencode" },
      follow: { type: "boolean" }, out: { type: "string" }, json: { type: "boolean" }, changed: { type: "boolean" }, "first-day": { type: "boolean" }, strict: { type: "boolean" }, quiet: { type: "boolean" }, "no-ask": { type: "boolean" }, base: { type: "string" }, parent: { type: "string" }, "no-claude-hooks": { type: "boolean" }, global: { type: "boolean" }, force: { type: "boolean" }, yes: { type: "boolean" }, title: { type: "string" }, note: { type: "string" }, from: { type: "string" }, reads: { type: "string", multiple: true }, step: { type: "string", multiple: true }, here: { type: "boolean" }, split: { type: "boolean" }, select: { type: "string" }, cols: { type: "string" }, rows: { type: "string" }, keys: { type: "string" }, ansi: { type: "boolean" }, agent: { type: "boolean" }, zoom: { type: "boolean" }, view: { type: "string" }, journey: { type: "string" }, port: { type: "string" }, rune: { type: "boolean" }, open: { type: "boolean" }, "until-closed": { type: "boolean" },
    },
  });
  const [command, id, ...extra] = positionals;
  readyPath = values.ready; paneCommand = command === "pane"; webCommand = command === "web";
  await Effect.runPromise(Effect.gen(function* () {
    const activity = values.session ? yield* Schema.decodeUnknownEffect(ActivityBinding)({ source: values.source, session: values.session }) : undefined;
    const follow = values.follow === true;
    const invalid = (message: string) => Effect.fail(failure("CLI.arguments", message));
    if (values.help || !command) return void process.stdout.write(help);
    if (extra.length && command !== "plan" && command !== "brief" && !(command === "flow" && extra.length === 1) && !(command === "config" && extra.length <= 2)) return yield* invalid("Too many arguments. Use --help.");
    if (follow && activity) return yield* invalid("Use either --follow or --session, not both.");

    if (command === "list") {
      if (id) return yield* invalid("list takes no view ID. Use --workspace PATH.");
      process.stdout.write(`${JSON.stringify(yield* listViews(values.workspace), null, 2)}\n`);
    } else if (command === "scan") {
      if (id) return yield* invalid("scan takes no argument. Use --workspace PATH.");
      const text = `${JSON.stringify(yield* scanWorkspace(values.workspace), null, 2)}\n`;
      if (values.out) yield* io("CLI.writeScan", () => writeFile(values.out!, text));
      else process.stdout.write(text);
    } else if (command === "draft") {
      if (id) return yield* invalid("draft takes no argument. Use --workspace PATH.");
      const made = yield* draftWorkspace(values.workspace, { out: values.out, force: values.force });
      process.stdout.write((made.elements || !made.programs ? (made.elements ? `Drew ${made.elements} elements (${made.packages ? `${made.packages} packages, ` : ""}${made.components} components${made.folders ? `, ${made.folders} folders` : ""}${made.collections ? `, ${made.collections} collections` : ""}) and ${made.relationships} relationships from the imports${made.resources ? `, and ${made.resources} ${made.resources === 1 ? "resource" : "resources"} the code talks to (databases, services)` : ""}.${made.typesOnly ? ` ${made.typesOnly} ${made.typesOnly === 1 ? "pair shares" : "pairs share"} only types: in the model, not drawn.` : ""}\n`
        + `${made.mappings} file mappings; ${made.ignored} test files left out.\n` : `No code the scan reads (${scannedLanguages}); drew the ${made.resources} ${made.resources === 1 ? "resource" : "resources"} the infrastructure files declare.\n`) : made.resources ? `No code the scan reads; ${made.resources} ${made.resources === 1 ? "resource" : "resources"} the infrastructure declares.\n` : "")
        + (made.programs ? `Drew ${made.programs} ${made.programs === 1 ? "program" : "programs"} the infrastructure runs (Helm workloads, compose services), each with arrows to what its files name.\n` : "")
        + `Wrote pathlight.model.c4, pathlight.activity.json and likec4.config.json in ${made.target}.\n`
        + (made.unread ? `Not read: ${made.unread}. Their boxes are drawn; no arrow to or from them is.\n` : "")
        + (made.overlay ? `Applied ${made.overlay} names or notes from .pathlight/pathlight.overlay.json.\n` : "")
        + made.problems.map(text => `Overlay skipped: ${text}\n`).join("")
        + made.pins.map(text => `Check: ${text}\n`).join("")
        + (made.unknown.length ? `Overlay keys that match nothing in the code now (remove or fix them): ${made.unknown.join(", ")}\n` : ""));
    } else if (command === "check") {
      if (id) return yield* invalid("check takes no argument. Use --workspace PATH.");
      const check = yield* checkAndRecord(values.workspace);
      // A redraw the end of the last turn held back, because it would have broken a journey.
      // Only while it is still true: the journey still names the box, and the model is the one the held-back redraw would have replaced.
      const refreshed = yield* readRefreshed(values.workspace), held = refreshed?.blocked;
      const journey = held ? yield* io("CLI.journey", () => readFile(join(homeOf(resolve(values.workspace)), `${held.journey}.behavior.c4`), "utf8")).pipe(Effect.option) : undefined;
      const modelTime = held ? yield* io("CLI.modelTime", () => stat(join(homeOf(resolve(values.workspace)), modelFile))).pipe(Effect.map(found => found.mtimeMs), Effect.option) : undefined;
      const behind = held && journey?._tag === "Some" && journeyIds(journey.value).has(held.element) && modelTime?._tag === "Some" && modelTime.value <= refreshed!.time ? held : undefined;
      const behindText = behind ? `The map is behind: a redraw would remove ${behind.element}, which journey ${behind.journey} uses (${relative(resolve(values.workspace), join(homeOf(resolve(values.workspace)), `${behind.journey}.behavior.c4`))}). Rerun or remove that journey; the next turn then redraws.\n` : "";
      if (!values.quiet) process.stdout.write(values.json ? `${JSON.stringify(behind ? { ...check, behind } : check, null, 2)}\n` : `${formatCheck(check)}${behindText}`);
      if (values.strict && hasFindings(check)) process.exitCode = 1;
    } else if (command === "flows") {
      if (id) return yield* invalid("flows takes no argument. Use --workspace PATH.");
      const flows = yield* checkFlows(values.workspace);
      if (!values.quiet) process.stdout.write(values.json ? `${JSON.stringify(flows, null, 2)}\n` : formatFlows(flows));
      if (values.strict && hasFlowFindings(flows)) process.exitCode = 1;
    } else if (command === "flow") {
      const name = extra[0];
      if (id === "add") {
        const steps = values.step ?? [];
        const added = yield* addFlow(values.workspace, { id: name, title: values.title, reads: values.reads ?? [], steps, project: values.project, force: values.force });
        process.stdout.write(formatAdded(added, steps.length));
      } else if (id === "remove") process.stdout.write(`Removed ${yield* removeFlow(values.workspace, name)}.\n`);
      else return yield* invalid("Use pathlight flow add ID ... or pathlight flow remove ID. pathlight flows lists and checks them.");
    } else if (command === "brief" && values["first-day"]) {
      if (id || extra.length || values.changed) return yield* invalid("--first-day takes no keys and no --changed: it is about the whole map.");
      const day = yield* firstDayOf(values.workspace);
      process.stdout.write(values.json ? `${JSON.stringify(day, null, 2)}\n` : formatFirstDay(day));
    } else if (command === "brief") {
      const all = yield* briefOf(values.workspace);
      const chosen = values.changed ? { missing: [] as string[], boxes: [] as typeof all } : select(all, [...(id ? [id] : []), ...extra], yield* readKeys(values.workspace));
      if (values.changed) {
        if (id || extra.length) return yield* invalid("--changed takes no keys: it lists every box whose files changed since it was named.");
        const changed = yield* changedBoxes(values.workspace, all);
        chosen.boxes = changed.boxes;
        if (!values.json) process.stdout.write(changed.tracked ? (changed.boxes.length ? `${changed.boxes.length} of ${all.length} boxes are new or have changed files since they were named.\n\n` : "Every box is named and its files are unchanged since.\n") : "Nothing records when these boxes were named, so every box a person did not name is listed. Naming them once starts the record.\n\n");
      }
      if (chosen.missing.length) return yield* invalid(`No box has the key or element id ${chosen.missing.join(", ")}. Run pathlight brief with no keys to see them.`);
      process.stdout.write(values.json ? `${JSON.stringify(chosen.boxes, null, 2)}\n` : `${id || extra.length ? "" : `${formatContext(yield* contextOf(values.workspace))}${formatEntryPoints(yield* entryPointsOf(values.workspace, all))}`}${formatBrief(chosen.boxes, all)}`);
    } else if (command === "name") {
      const entries: NameEntry[] = [];
      if (values.from) {
        const text = values.from === "-" ? yield* readStdin : yield* io("CLI.names", () => Bun.file(resolve(values.from!)).text());
        const parsed = yield* json(text);
        if (!Array.isArray(parsed)) return yield* invalid("--from takes a JSON array of {\"key\", \"title\", \"note\"} entries.");
        for (const item of parsed) {
          if (!item || typeof item !== "object" || typeof (item as { key?: unknown }).key !== "string") return yield* invalid("Every entry needs a \"key\" (see pathlight brief).");
          const { key, title, note } = item as { key: string; title?: unknown; note?: unknown };
          entries.push({ key, ...(typeof title === "string" ? { title } : {}), ...(typeof note === "string" ? { note } : {}) });
        }
      } else if (id) entries.push({ key: id, ...(values.title ? { title: values.title } : {}), ...(values.note ? { note: values.note } : {}) });
      else return yield* invalid("Use pathlight name KEY --title TEXT --note TEXT, or pathlight name --from FILE.");
      if (id && values.from) return yield* invalid("Give a KEY or --from, not both.");
      process.stdout.write(formatNamed(yield* nameBoxes(values.workspace, entries)));
    } else if (command === "plan" && values.drop !== undefined) {
      if (values.new !== undefined || id || extra.length) return yield* invalid("plan --drop FOLDER takes nothing else.");
      const dropped = yield* planDrop(values.workspace, values.drop);
      process.stdout.write(`Dropped the planned box for ${values.drop}.\n${dropped.plan ? `Plan: ${dropped.plan.elements.join(", ")}` : "No plan."}\n`);
    } else if (command === "plan" && values.new !== undefined) {
      if (!values.title) return yield* invalid("plan --new FOLDER needs --title TEXT: the name the box will have.");
      const made = yield* planNew(values.workspace, { path: values.new, title: values.title, note: values.note }, [...(id ? [id] : []), ...extra]);
      process.stdout.write(`Planned ${made.id} for ${values.new}: a dashed box on the map until its files exist.\nPlan: ${made.plan!.elements.join(", ")}\n`);
    } else if (command === "plan") {
      const made = yield* setPlan(values.workspace, [...(id ? [id] : []), ...extra]);
      process.stdout.write(made ? `Plan: ${made.elements.join(", ")}\n` : "Plan cleared.\n");
    } else if (command === "point") {
      const step = values.step?.at(-1);
      if ((values.journey === undefined) !== (step === undefined)) return yield* invalid("--journey and --step go together: the journey's id (pathlight flows) and the step's number.");
      if (step !== undefined && !/^[1-9]\d{0,3}$/.test(step)) return yield* invalid("--step is a step's number, from 1.");
      const pointed = yield* setPoint(values.workspace, id, values.view, values.journey ? { id: values.journey, step: Number(step) } : undefined);
      process.stdout.write("cleared" in pointed ? "Pointer cleared.\n" : pointed.written ? `Pointed the viewer at ${pointed.point.element}${pointed.point.view ? ` in ${pointed.point.view}` : ""}${pointed.point.journey ? `, step ${pointed.point.step} of ${pointed.point.journey}` : ""}.\n` : "No viewer is open on this workspace, so nothing was pointed at. Open one with pathlight show or /pathlight:open.\n");
    } else if (command === "diff") {
      if (id) return yield* invalid("diff takes no argument. Use --base REV and --workspace PATH.");
      const { diff, reversed } = yield* diffReading(values.workspace, values.base);
      yield* recordDiff(values.workspace, diff);
      if (!values.quiet) process.stdout.write(values.json ? `${JSON.stringify(diff, null, 2)}\n` : formatDiff(diff, reversed));
    } else if (command === "needs") {
      // The plugins' question before anything that writes: can this binary do what contract N asks? Silent when it can.
      const wanted = Number(id);
      if (!id || !Number.isInteger(wanted) || wanted < 1) return yield* invalid("Use pathlight needs N, with N a whole number.");
      if (wanted > contract) {
        process.stderr.write(`This pathlight is older than the plugin needs (it has contract ${contract}, the plugin needs ${wanted}). ${updateHint}\n`);
        process.exitCode = 1;
      }
    } else if (command === "doctor") {
      if (id) return yield* invalid("doctor takes no argument. Use --workspace PATH.");
      const findings = yield* doctor(values.workspace);
      process.stdout.write(formatDoctor(findings));
      if (hasFailures(findings)) process.exitCode = 1;
    } else if (command === "refresh" && values.hook !== undefined) {
      // Claude Code's Stop hook (`asyncRewake`): the hook's input on standard input, and exit 2 with one line on standard error wakes the agent with it.
      // Only the first stop of a turn asks (the woken turn's own stop leaves new boxes waiting for the next); anything that goes wrong asks nothing and exits 0, since a hook's failure must never reach the person.
      if (values.hook !== "claude") return yield* invalid("--hook takes claude.");
      const input = yield* readStdin.pipe(Effect.flatMap(json), Effect.option);
      const again = input._tag === "Some" && !!input.value && typeof input.value === "object" && (input.value as { stop_hook_active?: unknown }).stop_hook_active === true;
      const done = yield* refreshWorkspace(values.workspace, { ask: !again }).pipe(Effect.option);
      if (done._tag === "Some" && done.value.request) { process.stderr.write(`${done.value.request}\n`); process.exitCode = 2; }
    } else if (command === "refresh") {
      if (id) return yield* invalid("refresh takes no argument. Use --workspace PATH.");
      // Only --json carries the request; text and --quiet show none, so they ask nobody and leave new boxes waiting.
      const done = yield* refreshWorkspace(values.workspace, { ask: !!values.json && !values["no-ask"] });
      if (!values.quiet) process.stdout.write(values.json ? `${JSON.stringify(done, null, 2)}\n` : formatRefresh(done));
    } else if (command === "config" && extra[0] === "redraw") {
      // Per workspace, in its ignored state: whether a map Pathlight drew is redrawn at the end of each turn (unset is on).
      const value = extra[1];
      if ((id === "get" && value !== undefined) || (id === "set" && value !== "on" && value !== "off") || (id !== "get" && id !== "set")) return yield* invalid("Use pathlight config get redraw, or pathlight config set redraw on|off.");
      if (id === "get") {
        // Unset is what the end of a turn does: on for a map pathlight drew, off for a model a person wrote.
        const saved = (yield* readSettings(values.workspace)).redraw;
        const drawn = saved ? undefined : yield* Effect.tryPromise(() => readFile(join(homeOf(resolve(values.workspace)), modelFile), "utf8")).pipe(Effect.map(text => text.startsWith(generatedMarker)), Effect.orElseSucceed(() => false));
        process.stdout.write(`${saved ?? (drawn ? "on" : "off")}\n`);
      }
      else { yield* saveRedraw(values.workspace, value as "on" | "off"); process.stdout.write(value === "on" ? "This map will be kept current at the end of each turn.\n" : "This map is redrawn only when you ask (pathlight draft).\n"); }
    } else if (command === "config") {
      // Pathlight's own settings (src/theme.ts): `claude` is where the Claude Code plugin's /pathlight:open draws the viewer, `browser` the command
      // pathlight web --open and B use. `get` prints nothing when unset (the tmux pane, the first browser found).
      const [key, value] = extra;
      const usage = "Use pathlight config get claude|browser, pathlight config set claude pane|tmux|web, or pathlight config set browser COMMAND.";
      if ((key !== "claude" && key !== "browser") || (id === "get" && value !== undefined) || (id === "set" && value === undefined) || (id !== "get" && id !== "set")) return yield* invalid(usage);
      if (key === "claude" && id === "set" && !wheres.includes(value as Where)) return yield* invalid(usage);
      if (id === "get") { const choice = key === "claude" ? yield* savedClaude() : yield* savedBrowser(); if (choice) process.stdout.write(`${choice}\n`); }
      else if (key === "browser") {
        yield* saveBrowser(value!);
        const { findBrowser } = yield* io("CLI.launch", () => import("./web/launch"));
        const found = value!.trim() ? yield* findBrowser(value!) : undefined;
        process.stdout.write(!value!.trim() ? "pathlight web --open now uses the first browser it finds\n" : found ? `pathlight web --open now uses ${found.command.join(" ")}${found.app ? ", in a window of its own" : ", in a tab (a Chromium-family browser gives it a window of its own)"}\n` : `Saved, but ${value} was not found; pathlight web --open will say so until it is installed\n`);
      }
      else { yield* saveClaude(value as Where); process.stdout.write(`/pathlight:open now opens ${value === "pane" ? "the experimental pane inside Claude Code where it can place one (at most 45% of the terminal)" : value === "web" ? "the map in a browser window of its own" : "the tmux pane, the default"}\n`); }
    } else if (command === "setup") {
      if (id) return yield* invalid("setup takes no argument. Use --workspace PATH and --yes.");
      process.stdout.write(yield* setup(values.workspace, { yes: values.yes === true }));
    } else if (command === "init") {
      if (id) return yield* invalid("init takes no argument. Use --workspace PATH, or --global.");
      const notes = values.global ? yield* initGlobal() : yield* initWorkspace(values.workspace, { claudeHooks: !values["no-claude-hooks"] });
      process.stdout.write(`${notes.join("\n")}\n`);
    } else if (command === "record") {
      yield* readActivityConfig(values.workspace);
      const input = yield* json(yield* readStdin);
      // The session pointer first (every hook names the conversation file), then the journal for the hooks it records.
      yield* claudeSession(resolve(values.workspace), input);
      if (claudeJournals(input)) yield* writeActivity(values.workspace, yield* claudeActivity(resolve(values.workspace), input));
    } else if (command === "see") {
      if (!id) return yield* invalid("Missing view ID. Use pathlight list.");
      const size = (name: string, text: string | undefined, fallback: number) => {
        const value = text === undefined ? fallback : Number(text);
        return Number.isInteger(value) && value >= 20 && value <= 500 ? Effect.succeed(value) : invalid(`--${name} must be a whole number from 20 to 500.`);
      };
      const mappedProject = values.project ?? (yield* readActivityConfig(values.workspace).pipe(Effect.map(mapping => mapping.project), Effect.catch(() => Effect.succeed(undefined))));
      const view = yield* selectView(values.workspace, id, mappedProject && (yield* listViews(values.workspace)).views.some(entry => entry.id === id && entry.project === mappedProject) ? mappedProject : values.project);
      const screen = yield* seeView({ view, cols: yield* size("cols", values.cols, 120), rows: yield* size("rows", values.rows, 36), select: values.select, keys: values.keys?.split(",").map(key => key.trim()).filter(Boolean), ansi: values.ansi, follow: values.follow, agent: values.agent || values.zoom, zoom: values.zoom });
      process.stdout.write(screen);
    } else if (command === "pane") {
      const size = (name: string, text: string | undefined, low: number, high: number) => {
        const value = Number(text);
        return text !== undefined && Number.isInteger(value) && value >= low && value <= high ? Effect.succeed(value) : invalid(`--${name} must be a whole number from ${low} to ${high}.`);
      };
      const cols = yield* size("cols", values.cols, 20, 512), rows = yield* size("rows", values.rows, 8, 256);
      const mappedProject = values.project ? undefined : yield* readActivityConfig(values.workspace).pipe(Effect.map(mapping => mapping.project), Effect.catch(() => Effect.succeed(undefined)));
      const project = values.project ?? (mappedProject && (!id || (yield* listViews(values.workspace)).views.some(entry => entry.id === id && entry.project === mappedProject)) ? mappedProject : undefined);
      const view = yield* selectView(values.workspace, id ?? (yield* overviewId(values.workspace, project)), project);
      yield* paneView({ view, activity, cols, rows, select: values.select, socket: values.socket, signal: abort.signal });
    } else if (command === "web") {
      const port = values.port === undefined ? 0 : Number(values.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) return yield* invalid("--port is a port number, 1 to 65535 (0 or none takes a free one).");
      const mappedProject = values.project ? undefined : yield* readActivityConfig(values.workspace).pipe(Effect.map(mapping => mapping.project), Effect.catch(() => Effect.succeed(undefined)));
      const project = values.project ?? (mappedProject && (!id || (yield* listViews(values.workspace)).views.some(entry => entry.id === id && entry.project === mappedProject)) ? mappedProject : undefined);
      const view = yield* selectView(values.workspace, id ?? (yield* overviewId(values.workspace, project)), project);
      if (values.open) {
        if (values.rune || values.port !== undefined) return yield* invalid("--open chooses its own port and serves the default page; leave out --port and --rune.");
        const { launchWeb } = yield* io("CLI.launch", () => import("./web/launch"));
        process.stdout.write(`${yield* launchWeb({ workspace: view.workspace, view: view.id, title: view.title, project: view.project, select: values.select, activity })}\n`);
        return;
      }
      const { serveWeb } = yield* io("CLI.web", () => import("./web/server"));
      yield* serveWeb(view, { port, select: values.select, kind: values.rune ? "rune" : "page", signal: abort.signal, print: line => process.stdout.write(line), untilClosed: values["until-closed"] === true, activity });
    } else if (command === "show" || command === "view" || command === "open") {
      if (!id && command !== "open") return yield* invalid("Missing view ID. Use pathlight list.");
      const pane = values.pane ?? (yield* Config.String("TMUX_PANE").pipe(Config.withDefault("")));
      if (command === "open" && values.here && values.split) return yield* invalid("Use either --here or --split, not both.");
      // Outside tmux there is no pane to split. A person who typed `open` at a terminal gets the viewer in that terminal; any other caller (a
      // plugin's hook, the agent's own call, `show`) gets the browser window, which needs no terminal of its own. `--split` asks for tmux by name.
      const noPane = !pane && !values.split && !values.here;
      const inPlace = command === "open" && noPane && process.stdin.isTTY === true && process.stdout.isTTY === true;
      const here = command === "view" || inPlace || (command === "open" && !values.split && (values.here === true || (yield* atShellPrompt(pane, values.socket))));
      const inBrowser = noPane && !here;
      if (!here && !pane && !inBrowser) {
        return yield* invalid("There is no tmux pane to open the viewer beside. Run your agent inside tmux for that; without tmux, pathlight open and /pathlight:open show the map in a browser window.");
      }
      if (here && process.stdout.isTTY) process.stdout.write("\x1b[2m  pathlight · loading the architecture…\x1b[0m\n");
      // `open` follows the agent when the workspace maps files to components; without a mapping there is nothing to follow.
      const mapped = command !== "open" || (yield* io("CLI.mapping", () => Bun.file(mappingPath(resolve(values.workspace))).exists()));
      if (!mapped) process.stderr.write("No .pathlight/pathlight.activity.json here, so the viewer will not follow an agent. Ask the agent to map the model (/pathlight).\n");
      const following = follow || (command === "open" && !activity && mapped);
      // The mapping names the project the agent's files belong to, so a workspace with several LikeC4 projects needs no --project: it is
      // taken from .pathlight/pathlight.activity.json, unless the named view exists only in another project.
      const mappedProject = values.project ? undefined : yield* readActivityConfig(values.workspace).pipe(Effect.map(mapping => mapping.project), Effect.catch(() => Effect.succeed(undefined)));
      const project = values.project ?? (mappedProject && (!id || (yield* listViews(values.workspace)).views.some(entry => entry.id === id && entry.project === mappedProject)) ? mappedProject : undefined);
      const overview = command === "open" && !id ? yield* overviewId(values.workspace, project) : id;
      const view = yield* selectView(values.workspace, overview!, project);
      if (inBrowser) {
        const { launchWeb } = yield* io("CLI.launch", () => import("./web/launch"));
        process.stdout.write(`${yield* launchWeb({ workspace: view.workspace, view: view.id, title: view.title, project: view.project, select: values.select, activity })}\n`);
      } else if (!here) {
        const result = yield* showView({ view, pane, socket: values.socket, activity, follow: following });
        process.stdout.write(`${JSON.stringify(result)}\n`);
      } else {
        const { viewNative } = yield* io("CLI.viewer", () => import("./native-viewer"));
        yield* viewNative({ view, activity, follow: following, parent: values.parent, ready: values.ready, select: values.select });
      }
    } else return yield* invalid(`Unknown command '${command}'. Use --help.`);
  }), { signal: abort.signal });
} catch (error) {
  // The pane ends when its host stops it, and the web server when the person stops it: a signal there is the normal end, not an error to report.
  if (abort.signal.aborted && (paneCommand || webCommand)) process.exit(0);
  if (readyPath) await Effect.runPromise(writeReady(readyPath, { error: error instanceof Error ? error.message : String(error) }).pipe(Effect.ignore));
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

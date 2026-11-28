import { BoxRenderable, TextRenderable, StyledText, fg, RGBA, createCliRenderer, type CliRenderer, type CliRendererConfig, type TextChunk } from "@opentui/core";
import { Effect, FiberSet, Schedule } from "effect";
import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { View } from "./catalog";
import { type ActivityBinding, type ActivityEvent, latestBinding, readActivity, readReplay, type Replay } from "./activity";
import { type Diff, diffWorkspace, recordDiff } from "./diff";
import { draftWorkspace } from "./draft";
import { type Decisions, decide, pending, reviewItems, reviewMessage, type Verdict } from "./review";
import type { Plan } from "./plan";
import { readPoint, type Point } from "./point";
import type { Stale } from "./stale";
import { nodeFiles } from "./node-files";
import { firstChange, openEditor } from "./editor";
import { relevantFiles, sendToPane } from "./ask";
import { run } from "./process";
import { type Scan, scanWorkspace } from "./scan";
import pkg from "../package.json" with { type: "json" };
import { borderHints, palette, setPalette } from "./ui";
import { type Mode, loadThemes, paletteOf, savedTheme, themeFromEnvironment } from "./theme";
import { cellAt, rasterize, routeEdges, type Route } from "./routes";
import { toneColor } from "./ui";
import { checkFlows } from "./flows";
import { badgeText as stepBadge, badgesOf, cardsFor, flowMaps, flowsThrough, gapHops, pathEdges, type FlowMap } from "./flow-view";
import { attempt, failure, io } from "./effects";
import { writeReady } from "./ready";
import { createConversationReader, type Message } from "./conversation";
import { readSession, type SessionPointer } from "./sessions";
import { declarationsFor } from "./languages";
import { eventsLighting, isActive, lights, nowCard, operationState, sessionSummary, ticker } from "./viewer/activity-view";
import { createCamera } from "./viewer/camera";
import { boundsOf } from "./viewer/compact";
import { shapeView } from "./viewer/shape";
import { cardLook } from "./viewer/card-view";
import { connectsCard, filesCard, flowsCard, stepsCard, typesLinks } from "./viewer/cards";
import { crumbActivity, followNews, footerContent, modeHints, reloadNews, workOffer } from "./viewer/footer";
import { badgeContent as headerBadge, boxesText, edgeMarks, journeyHeading, viewHeading } from "./viewer/header";
import { helpCap, helpContent } from "./viewer/help";
import { allotSections, appNoteOf, headContent, isWaiting, nodeListContent, opensOf, pinnedLines, sectionHeader } from "./viewer/inspector-view";
import { type Action, hints, keyAction, type Tier, tierOf } from "./viewer/keys";
import { createGotoPicker, pickCandidates } from "./viewer/pickers";
import { createThemePicker } from "./viewer/theme-picker";
import { createAskDialog } from "./viewer/ask-dialog";
import type { TalkState } from "./viewer/talk-view";
import { reviewSection } from "./viewer/review-view";
import { choose, createState, firstNode, forgetGone, remember, type Visit } from "./viewer/state";
import { createFlowMode, flowView, stepElement } from "./viewer/flow-mode";
import { createWidgets, numberedCards, type SectionKey, sectionOrder } from "./viewer/widgets";
import { loadWorld, readChecks, type Words } from "./viewer/world";
import { describe, easeOut, fade } from "./viewer/text";
import { type Direction, elementsOf, frameRules, neighborIn, newElsewhere, newestWork as newestIn, nodeForElement as nodeIn, nodeOrAncestor, nothingThere, refOf, viewHaving as viewIn } from "./viewer/where";

/**
 * Who draws the viewer when it is not the terminal's own process: `pathlight pane` hands it a headless renderer and takes the frames, says when the
 * first one is out, and sends the talk's requests as the person's prompt through its host instead of typing into a tmux pane.
 */
export interface ViewerHost {
  renderer: (config: CliRendererConfig) => Promise<CliRenderer>;
  ready?: (renderer: CliRenderer) => void;
  /** Resolves to what the talk says instead of its usual line (the request was queued, say), or nothing; fails with the host's refusal. */
  send: (text: string) => Effect.Effect<string | undefined, Error>;
}

export const viewNative = Effect.fn("Native.view")(function* (options: { view: View; activity?: ActivityBinding; follow?: boolean; parent?: string; ready?: string; select?: string; host?: ViewerHost }) {
const view = options.view;
let binding = options.activity;
const following = options.follow === true;
const world = yield* loadWorld(view, { watching: Boolean(binding || following), reload: false });
// The viewer's copy of the mapping also maps each frame's own file to the frame (an edit to a compose file is work on its frame where it runs), so
// lighting, the news line, Work and follow all read it. The file on disk is not changed.
const withFrames = (given: typeof world.config, held: typeof world.frames): typeof world.config => given && { ...given, mappings: [...given.mappings, ...frameRules(held, new Set((given.runs ?? []).map(item => item.target)))] };
let { files, fileError, diagrams, typesOnly, deployed, frames } = world;
let config = withFrames(world.config, frames);
// The mapping as it is on disk: what the Files card lists, as at load.
let mapped = world.config;
// Compact fit: each view is drawn from a copy with Pathlight's spacing and card sizes and LikeC4's arrangement (viewer/compact.ts), made once per view.
// A cell is taken to be half as wide as it is tall, as the camera does when the terminal does not say.
type Layout = NonNullable<ReturnType<typeof diagrams.get>>;
const watching = Boolean(binding || following);
const shaped = new WeakMap<Layout, Layout>();
// Whether a view's cards spend their first row on a word (`[36]`), a planned element's status or the activity counts: decided once per view, so it is
// on every card or none; and the words themselves, by node.
const wordRows = new WeakMap<Layout, { words: ReadonlyMap<string, string>; row: boolean }>();
const shape = (raw: Layout): Layout => {
  const known = shaped.get(raw);
  if (known) return known;
  const fitted = shapeView(raw, { all: diagrams.values(), planned: config?.planned ?? [], files, watching });
  const next = { ...raw, nodes: fitted.nodes, bounds: fitted.bounds } as Layout;
  shaped.set(raw, next);
  wordRows.set(next, { words: fitted.words, row: fitted.row });
  return next;
};
const getDiagram = (id: string) => {
  const next = diagrams.get(id);
  if (!next) throw new Error(`Unknown linked view '${id}'.`);
  if (!next.nodes.length) throw new Error(`View '${id}' has no boxes.`);
  return shape(next);
};
let diagram = yield* attempt("Native.scene", () => getDiagram(view.id));
let rules = config?.mappings.map(rule => ({ ...rule, match: new Bun.Glob(rule.glob) })) ?? [];
// The theme is chosen before anything is drawn: PATHLIGHT_THEME, then the saved choice, then the built-in look. A theme that does not resolve falls back to it.
const themes = yield* loadThemes(view.workspace);
const environment = yield* themeFromEnvironment();
const themeOrder = (a: string, b: string) => a === "pathlight" ? -1 : b === "pathlight" ? 1 : a === "system" ? -1 : b === "system" ? 1 : a.localeCompare(b);
const themeNames = [...themes.keys()].sort(themeOrder);
const wantedTheme = environment.name || (yield* savedTheme().pipe(Effect.catch(() => Effect.succeed(undefined)))) || "pathlight";
let themeName = [wantedTheme, "pathlight"].find(name => themes.has(name))!;
let themeMode: Mode = environment.mode ?? "dark";
try { setPalette(paletteOf(themes.get(themeName)!, themeMode)); } catch { themeName = "pathlight"; setPalette(paletteOf(themes.get("pathlight")!, themeMode)); }
const host = options.host;
// Where a request to the agent goes: up to the host that draws the viewer, else typed into the agent's tmux pane (`--parent`), else nowhere.
const sendToAgent = host ? (text: string) => host.send(text) : options.parent ? (text: string) => sendToPane(options.parent!, text, true).pipe(Effect.as(undefined)) : undefined;
if (!host && (!process.stdin.isTTY || !process.stdout.isTTY)) return yield* Effect.fail(failure("Native.terminal", "The native viewer needs a terminal. Use pathlight show to open a tmux pane."));
const rendererConfig: CliRendererConfig = { exitOnCtrlC: false, exitSignals: [], consoleMode: "disabled", targetFps: 30, backgroundColor: palette.background };
const renderer = yield* Effect.acquireRelease(io("Native.renderer", () => host ? host.renderer(rendererConfig) : createCliRenderer(rendererConfig)),
  renderer => io("Native.close", async () => { renderer.destroy(); await renderer.closed; }).pipe(Effect.orDie));
const stopped = Promise.withResolvers<void>();
const stop = () => stopped.resolve();
const displayed = Promise.withResolvers<void>();
let painted = false, closing = false;
let renderError: unknown;
let drawing: Promise<void> | undefined;
let refreshing = false;
const resources: { dispose(): void }[] = [];
yield* Effect.addFinalizer(() => io("Native.graphics.close", async () => {
  closing = true; renderer.pause(); await drawing?.catch(() => {});
  for (const resource of resources) resource.dispose();
}).pipe(Effect.orDie));
const runTask = yield* FiberSet.makeRuntime<never>();
  const { headingText, badgeText, heading, breadcrumb, crumbHint, searchInput, searchPrompt, searchRow, body, viewport, canvas, inspector, inspectorScroll, inspectorTitle, inspectorHead, inspectorId, relations, filesText, activityText, stepsText, flowsText, sections, inspectorActions, inspectorAsk, talk, statusLeft, statusRight, footer, help, summary, naming, goto, picker, nameInput, namePrompt, nameRow, nameColumns, nameBounds, fitName, nodeList, nodeListText } = createWidgets(renderer);
  if (!binding && !following) { sections.activity.box.visible = false; sections.activity.box.height = 0; }
  let connectionItems: string[] = [];
  let fileLines: number[] = [];
  const hot = RGBA.fromHex(palette.hot), rowBackground = hot;
  const contentRows: Record<SectionKey, number> = { connections: 4, files: 4, activity: 4, steps: 4, flows: 2 };
  resources.push({ dispose() { if (!inspector.parent) inspector.destroyRecursively(); } });
  const camera = createCamera(renderer, viewport, diagram.bounds);
  // `--select ELEMENT` opens with that element selected, so a screen (or a bug report) can name exactly what it shows.
  const asked = options.select === undefined ? undefined : diagram.nodes.find(node => String(node.modelRef) === options.select);
  if (options.select !== undefined && !asked) return yield* Effect.fail(failure("Native.select", `The view '${view.id}' has no element '${options.select}'. Pathlight list names the views; the element ids are in the model.`));
  type Scene = ReturnType<typeof getDiagram>;
  type Node = Scene["nodes"][number];
  const state = createState<Node, Scene, { diagrams: typeof diagrams; config: typeof config; files: typeof files; fileError: string; typesOnly: typeof typesOnly; deployed: typeof deployed; frames: typeof frames; notice: string }>(asked ?? firstNode(diagram));
  let dirty = true;
  let redrawAfterResize = false;
  let fileMode = false, editorActive = false;
  let fileQuery = "";
  const waiting = (ref: string) => isWaiting(config?.planned ?? [], files, ref);
  const selectedPaths = () => {
    const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
    const paths = [...files.get(String(state.selected?.modelRef ?? "")) ?? []].sort((a, b) => dirOf(a).localeCompare(dirOf(b)) || a.localeCompare(b));
    return fileMode ? paths.filter(path => path.toLowerCase().includes(fileQuery.trim().toLowerCase())) : paths;
  };
  let inspectorPreference: "auto" | "open" | "closed" = "auto";
  let layoutKey = "";
  let mounted: "none" | "docked" | "below" | "overlay" = "docked", overlayGeometry = "";
  // Under 80 columns the diagram does not fit: a plain list of nodes replaces it.
  let listMode = false;
  let events: ActivityEvent[] = [];
  // Calls made by subagents carry a label and are shown with it; `s` hides them to leave only the conversation's own calls.
  let showSubagents = true, allEvents: ActivityEvent[] = [];
  const visibleEvents = (list: ActivityEvent[]) => showSubagents ? list : list.filter(event => !event.agent);
  // Work is edits and commands: a read is kept in the journal, `c` and replay, and shown nowhere live (the Work card, the card tags and counts, the
  // news line, follow and the `w` offer), so nothing sends the person to a box that shows nothing. Replay shows the session as it was, reads too.
  const working = () => replay ? events : events.filter(event => event.operation !== "read");
  // Replay: the retained calls of the bound session, walked one step at a time. While it is on, `events` is the calls up to the current step and the live poll stands aside.
  let replay: { data: Replay; index: number; playing: boolean; speed: number; next: number } | undefined;
  let byElement = new Map<string, ActivityEvent[]>();
  let byPath = new Map<string, ActivityEvent>();
  let followCamera = false, followPaused = false, followSelecting = false, focusedCall = "", followSince = 0, lastSignature = "", lastPaint = 0;
  // Anything the user does to the selection or camera while follow is on pauses it, so the viewer never fights them.
  const pauseFollow = () => { if (followCamera && !followPaused && !followSelecting) { followPaused = true; message = "Follow paused · a to resume"; } };
  // Which key family moves the selection; the other family pans. `v` swaps them.
  let vimTraverses = true;
  // The highest tier of keys pressed this session: `?` puts its accent there (everyone starts by understanding the codebase).
  let tier: Tier = 1;
  const showHelp = () => {
    const guide = helpContent({ tier, vim: vimTraverses, screenWidth: renderer.width, version: pkg.version, diff: diff !== undefined });
    help.content.content = guide.content; help.meta.content = guide.meta;
    help.foot.content = new StyledText(borderHints(hints.help));
    if (help.visible) help.place(guide.width, guide.height, helpCap); else help.open(guide.width, guide.height, helpCap);
  };
  const appNote = () => appNoteOf([...diagrams.values()].flatMap(scene => scene.nodes), (diagram as { viewOf?: unknown }).viewOf, words);
  // A call seen for the first time flashes: its node's border and its activity row take the accent for a moment.
  const nodeFlashes = new Map<string, number>(), rowFlashes = new Map<string, number>(), seenCalls = new Set<string>();
  let calmLoaded = false, wasFlashing = false;
  const flashes = nodeFlashes;
  /**
   * What lights a node (`lights`): an instance in a deployment view stands for its element and all inside it; a service card drawn closed (the
   * process of a whole one-package repository) for the elements of its instances; anything else, a closed frame too, for its own element.
   */
  const standing = (node: Node | undefined): { element: string | readonly string[]; instance: boolean } => {
    if (!node) return { element: "", instance: false };
    if (String(node.kind) === "instance") return { element: String(node.modelRef), instance: true };
    const inside = node.children.length === 0 && String(node.kind) === "service" && node.deploymentRef ? deployed.get(String(node.deploymentRef)) : undefined;
    if (inside?.length) return { element: inside, instance: true };
    // A frame is lit by its own file's work (`frameRules`), never by what it holds.
    return { element: node.modelRef == null && String(node.kind) === "target" ? refOf(node) : String(node.modelRef ?? ""), instance: false };
  };
  const noteCalls = () => {
    const stamp = Date.now() + 600;
    for (const event of working()) {
      if (seenCalls.has(event.call)) continue;
      seenCalls.add(event.call);
      if (!calmLoaded) continue;
      rowFlashes.set(event.call, stamp);
      for (const rule of rules) if (event.paths.some(path => rule.match.match(path))) nodeFlashes.set(rule.element, stamp);
    }
    calmLoaded = true;
  };
  const anyFlash = () => { const now = Date.now(); return [...nodeFlashes.values(), ...rowFlashes.values()].some(until => until > now); };
  const indexEvents = () => {
    byElement = new Map();
    byPath = new Map();
    const live = working();
    for (const event of live) for (const path of event.paths) if (!byPath.has(path) || event.time > (byPath.get(path)?.time ?? 0)) byPath.set(path, event);
    for (const event of live) {
      for (const element of new Set(rules.filter(rule => event.paths.some(path => rule.match.match(path))).map(rule => rule.element))) {
        byElement.set(element, [...byElement.get(element) ?? [], event]);
      }
    }
  };
  const liveLabel = () => binding ? `${binding.source}:${binding.session.slice(0, 8)}` : "waiting for a session";
  // The agent's pointer (`pathlight point`): the element it last asked the viewer to show, marked beside the view's name while it is the selection
  // and until the next key. `pointSeen` is the newest pointer acted on; one older than the viewer is never acted on.
  let pointMark: string | undefined, pointSeen = Date.now();
  // Flow mode the pointer turned on (`pathlight point … --journey ID --step N`): the next pointer leaves it, as `esc` does. A pointer naming a journey
  // the viewer has not read yet waits for the next reading of the flows.
  let pointFlow = false, pointWaiting: Point | undefined;
  const pointed = () => pointMark !== undefined && String(state.selected?.modelRef ?? "") === pointMark;
  const headingContent = () => {
    const active = flowMode.active, element = active ? stepElement(active, flowMode.step) : undefined;
    return viewHeading(diagram.title ?? String(diagram.id),
      active ? journeyHeading({ title: active.title, step: flowMode.step, steps: active.steps.length, box: element ? elementTitle(element) : undefined, pointed: pointFlow && pointMark !== undefined })
        : pointed() ? [fg(palette.purple)(`  ← agent: ${state.selected?.title ?? pointMark}`)] : []);
  };
  // Right-hand: the live session when there is one (a spinner replaces the dot while a tool runs), otherwise nothing.
  // The last `pathlight check` (the Stop hook runs one at the end of each turn): shown only when the model and the code disagree, with how old that check is.
  let stale: Stale | undefined;
  // What the last `pathlight diff` found against a git commit: connectors whose imports were added or lost are marked, and pairs that import each other with no relationship are counted.
  let diff: Diff | undefined;
  // The review (`c`): the person's verdicts on the new dependencies `diff` lists. `drafted` is whether the map is a draft (its arrows are the imports,
  // so it is redrawn rather than edited), and `redrawnFor` the diff it was last redrawn for, so a redraw that changes nothing is not repeated.
  let decisions: Decisions = { version: 1, decisions: [] }, reviewCursor = 0, drafted = false, redrawnFor = -1;
  // The elements the agent said it is about to work on (`pathlight plan`): outlined, and activity on anything else is marked off-plan.
  let plan: Plan | undefined;
  // Who wrote each element's name and note (a drafted map's overlay), so the inspector can say the agent's words are the agent's.
  let words = new Map<string, Words>();
  // Flows: readings of the code (a journey is a LikeC4 dynamic view, a state diagram is what an agent wrote). They are loaded in the background after the first frame
  // and again when the model or a check changes, so a view never waits for them. In flow mode one is drawn on the diagram and read step by step in the inspector.
  const flowMode = createFlowMode<Node>({ view: () => diagram, selected: () => String(state.selected?.modelRef ?? ""), nodeFor: element => nodeOrAncestor(diagram, element),
    // A step selects its card and leaves the camera where it is, moving only when the card is off screen (entering flow mode keeps a fitted view).
    select: node => { selectNode(node, false); camera.ensureVisible(node); },
    title: id => elementTitle(id), say: text => { message = text; }, update: () => update(),
    entering: () => { if (state.focusSection === "connections") state.focusSection = undefined; }, leaving: () => { pointFlow = false; if (state.focusSection === "steps") state.focusSection = undefined; },
    start: (flow, step) => startFlow(flow, step), away: (flow, index, element) => readElsewhere(flow, index, element) });
  let flowPath = new Set<string>();
  let flowItems: ReturnType<typeof flowsThrough> = [];
  const inPlan = (ref: string) => (plan?.elements ?? []).some(id => ref === id || ref.startsWith(`${id}.`) || id.startsWith(`${ref}.`));
  const badgeContent = () => headerBadge({ width: renderer.width, replay: Boolean(replay), live: liveLabel(), bound: Boolean(binding), watching: Boolean(binding || following),
    busy: working().some(isActive), open: pending(reviewItems(diff, decisions)).length, stale, now: Date.now() });
  let activityError = "";
  // The talk's width: two fifths of the terminal between 44 and 64 columns, or, widened with `z`, all but a strip of diagram.
  const talkWidth = () => dialog.wide ? Math.max(44, Math.min(renderer.width - 8, 120)) : Math.min(64, Math.max(44, Math.round(renderer.width * 0.4)));
  const layout = () => {
    if (`${renderer.width}x${renderer.height}` !== sized) { sized = `${renderer.width}x${renderer.height}`; readZoom(); }
    const side = renderer.width >= 120;
    listMode = renderer.width < 80;
    // A narrow, tall screen (the pane beside Claude Code's transcript, a tall tmux split) puts the inspector under the diagram rather than over it.
    const under = !side && !listMode && renderer.height >= 40;
    const talking = dialog.showing;
    const visible = talking || inspectorPreference === "open" || inspectorPreference === "auto" && (side || under);
    // Wide terminals dock the inspector beside the diagram, narrow tall ones below it; narrower or shorter ones show it as an overlay on the right,
    // toggled with `i`. Under 80 columns the talk takes the whole body, as the node list does.
    const mount: typeof mounted = !visible ? "none" : side ? "docked" : under ? "below" : "overlay";
    if (mount === "overlay") {
      const width = talking ? listMode ? renderer.width : Math.min(renderer.width - 2, talkWidth()) : Math.min(renderer.width - 2, Math.max(38, Math.floor(renderer.width * 0.5)));
      const geometry = `${width}/${body.y}/${body.height}`;
      if (geometry !== overlayGeometry) {
        overlayGeometry = geometry; inspector.width = width; inspector.left = renderer.width - width; inspector.top = body.y; inspector.height = Math.max(3, body.height);
        inspector.border = width === renderer.width ? false : ["left"];
      }
    }
    const key = `${side}/${mount}/${talking}/${dialog.wide}${mount === "below" ? `/${renderer.height}` : ""}`;
    if (key === layoutKey) return;
    layoutKey = key;
    body.direction = mount === "below" ? "vertical" : "horizontal";
    for (const key of sectionOrder) if (!touched.has(key) && key !== "files") sections[key].open = true;
    if (mounted === "docked" || mounted === "below") body.remove(inspector);
    else if (mounted === "overlay") renderer.root.remove(inspector);
    mounted = mount;
    inspector.visible = visible;
    if (mount === "docked" || mount === "below") {
      inspector.position = "relative"; inspector.border = false; inspector.left = 0; inspector.top = 0; inspector.height = "auto";
      // Under the diagram it spans the width; beside it, the split sizes it from the width it had (the column's, as the widgets build it).
      inspector.width = mount === "below" ? "100%" : 38;
      body.addPane(inspector);
    } else if (mount === "overlay") {
      inspector.position = "absolute"; inspector.border = ["left"]; inspector.borderColor = palette.border; inspector.zIndex = 15000;
      overlayGeometry = "";
      renderer.root.add(inspector);
    }
    // Below the diagram the inspector takes a little under half the body's rows (at least 12; a widened talk all but six); beside it, a share of the width.
    if (mount === "below") {
      const rows = Math.max(1, renderer.height - 4), panel = talking && dialog.wide ? rows - 6 : Math.max(12, Math.round(rows * 0.45));
      body.minSizes = [6, 12];
      body.sizes = [Math.max(1, rows - panel - 1), panel];
      return;
    }
    const total = renderer.width;
    // A change of width is a resize: the diagram refits while it is fitted.
    const panelSize = talking ? talkWidth() : Math.min(64, Math.max(38, Math.floor(renderer.width * 0.30)));
    body.minSizes = mount === "docked" ? [talking && dialog.wide ? 4 : 36, 28] : [1];
    body.sizes = mount === "docked" ? [Math.max(1, total - panelSize - 1), panelSize] : [total];
  };
  let message = "", lastToast = "";
  // Whether tmux has zoomed the viewer's window (the person made it full screen, hiding the conversation beside it): read on each resize, which a
  // zoom causes, and only beside a parent pane in tmux. Zoomed, `t`, `m` and `d` open the talk column; otherwise the modal.
  let zoomed = false, sized = "";
  const readZoom = () => {
    const pane = process.env.TMUX_PANE;
    if (!options.parent || !process.env.TMUX || !pane) return;
    runTask(run("tmux", ["display-message", "-p", "-t", pane, "#{window_zoomed_flag}"]).pipe(
      Effect.tap(out => Effect.sync(() => { const next = out.trim() === "1"; if (next !== zoomed) { zoomed = next; dialog.reflow(); update(); } })), Effect.ignore));
  };
  // One border per node: a leaf is a rounded outline whose inside is painted in the canvas colour (so grid dots do not show through);
  // a group is an outline with a title and no fill.
  const mountNodes = () => diagram.nodes.map(node => {
    const z = node.level + 1;
    const group = node.children.length > 0;
    const box = new BoxRenderable(renderer, { position: "absolute", left: 0, top: 0, width: 1, height: 1,
      border: true, borderStyle: "rounded", borderColor: group ? palette.rule : palette.cardEdge, shouldFill: !group, backgroundColor: palette.background, zIndex: z,
      justifyContent: group ? "center" : "flex-start", title: group ? node.title : undefined, titleColor: palette.muted, titleAlignment: group ? "left" : "right" });
    const label = new TextRenderable(renderer, { selectable: false, fg: palette.body, wrapMode: "word", content: group ? "" : node.title, marginLeft: 1, marginRight: 1 });
    // The step number sits in the card's top border, on the left (the live tag is on the right); drawn only in flow mode.
    const badge = new TextRenderable(renderer, { position: "absolute", left: 1, top: -1, selectable: false, wrapMode: "none", bg: palette.background, fg: palette.purple, visible: false });
    box.add(label); box.add(badge); viewport.add(box);
    return { node, box, label, badge, rect: { x: 0, y: 0, width: 1, height: 1 } };
  });
  // Orthogonal routes between the same nodes LikeC4 connects, found once per layout (see routes.ts).
  const cell = { x: 16, y: 16 / 0.5 };
  const routeNodes = () => diagram.nodes.map(node => ({ id: String(node.id), x: node.x, y: node.y, width: node.width, height: node.height, children: node.children.map(String) }));
  const computeRoutes = (): Route[] => routeEdges(routeNodes(), diagram.edges.map(edge => ({ source: String(edge.source), target: String(edge.target), points: [] })), cell);
  let gaps: Route[] = [], gapFor = "";
  let nodeObjects = mountNodes();
  let routes = computeRoutes();
  let previousWidth = 0, previousHeight = 0;
  let initialFit = true, stableLayoutFrames = 0;
  // One-time "draw-on" when the first view opens: nodes bloom left to right, connectors extend source to target.
  const revealMs = 600;
  let revealStart: number | undefined;
  const revealProgress = () => initialFit ? 0 : revealStart === undefined ? 1 : Math.min(1, (Date.now() - revealStart) / revealMs);
  // Cards a reload added (the agent's turn drew a box): each draws itself in once, as the first view's cards did, and the news line names them.
  const grown = new Map<string, number>();
  const grownProgress = (id: string) => { const at = grown.get(id); return at === undefined ? 1 : Math.min(1, (Date.now() - at) / revealMs); };
  let reloaded: { chunks: TextChunk[]; until: number } | undefined;
  // Section bodies start at the panel's edge; the panel has one column of padding each side and one for a scrollbar.
  const bodyWidth = () => Math.max(16, inspector.width - 2 - 1);
  // A component's title from this view, else from any view that draws it (the review and the header name components this view may not show), else its id.
  let titles: { of: typeof diagrams; byRef: Map<string, string> } | undefined;
  const elementTitle = (id: string) => {
    const here = diagram.nodes.find(node => refOf(node) === id)?.title;
    if (here) return here;
    if (titles?.of !== diagrams) titles = { of: diagrams, byRef: new Map([...diagrams.values()].flatMap(scene => scene.nodes.map(node => [refOf(node), node.title] as const)).reverse()) };
    return titles.byRef.get(id) ?? id.split(".").at(-1) ?? id;
  };
  // Every open card gets an equal share of the inspector's height; a folded card is a padded header.
  let headRows = 2;
  const bodyRows: Record<SectionKey, number> = { connections: 4, files: 4, activity: 4, steps: 4, flows: 2 };
  const resetInspectorScroll = () => { inspectorScroll.scrollTo(0); for (const key of sectionOrder) sections[key].content.scrollTo(0); };
  // Sections folded automatically because the inspector is too short for every open card (never ones the user touched).
  const autoFolded = new Set<SectionKey>();
  const isOpen = (key: SectionKey) => sections[key].open && !autoFolded.has(key);
  // Files stay out of sight until asked for (`e`, or its number): the actions line says how many there are.
  // "Work" says nothing when there is no session to watch.
  const shownSections = () => sectionOrder.filter(key => key === "files" ? fileMode || state.focusSection === "files" : key === "activity" ? Boolean(binding || following)
    : key === "steps" ? Boolean(flowMode.active) : key === "connections" ? !flowMode.active : !flowMode.active && flowsThrough(flowMode.flows, String(state.selected?.modelRef ?? "")).length > 0);
  const layoutSections = () => {
    const total = inspectorScroll.viewport.height;
    if (total <= 0) return;
    const { cards, autoFolded: folded } = allotSections({ total, headRows, shown: shownSections(), open: key => sections[key].open, contentRows, touched, watching: Boolean(binding || following) });
    autoFolded.clear();
    for (const key of folded) autoFolded.add(key);
    for (const key of sectionOrder) {
      const entry = sections[key], card = cards[key];
      entry.box.visible = card.visible; entry.box.height = card.height; entry.box.marginTop = card.marginTop; entry.content.visible = card.contentVisible;
      bodyRows[key] = card.bodyRows;
    }
  };
  // Keep a line of a card's scrolling body in view.
  const followLine = (key: SectionKey, line: number) => {
    const box = sections[key].content, rows = Math.min(bodyRows[key], box.viewport.height > 0 ? box.viewport.height : bodyRows[key]);
    if (rows <= 0) return;
    if (line < box.scrollTop) box.scrollTo(line); else if (line >= box.scrollTop + rows) box.scrollTo(line - rows + 1);
  };
  // "Work", the session summary and the header's activity line are written in viewer/activity-view.ts from what the journal retained.
  const activityContent = () => {
    const card = nowCard({ error: activityError, bound: Boolean(binding), following, config, events: working(), ...standing(state.selected), width: bodyWidth(), now: Date.now(), flashes: rowFlashes, background: rowBackground });
    contentRows.activity = card.lines;
    return new StyledText(card.chunks);
  };
  // `c`: the review of new dependencies on top (when there are any), then what the session touched.
  const summaryContent = () => {
    const items = reviewItems(diff, decisions), columns = Math.min(96, renderer.width - 10);
    reviewCursor = Math.min(reviewCursor, Math.max(0, items.length - 1));
    const head = reviewSection(items, { base: diff?.base ?? "HEAD", cursor: reviewCursor, width: columns, title: elementTitle, drawnLater: drafted, background: rowBackground });
    const made = sessionSummary({ session: binding ? `${binding.source}:${binding.session.slice(0, 8)}` : undefined, config, events, elementTitle, screenWidth: renderer.width, ruleWidth: bodyWidth(), now: Date.now() });
    summary.place(items.length ? columns : made.size[0], made.size[1] + head.lines);
    summary.title.content = new StyledText([fg(palette.muted)(" "), fg(palette.text)(items.length ? "Review" : "This session"), fg(palette.muted)(" ")]);
    summary.foot.content = new StyledText(borderHints(items.length ? hints.review : hints.close));
    return new StyledText([...head.chunks, ...made.chunks]);
  };
  // A drafted map draws every import, so redrawing it for one accepted dependency would also draw the ones not yet decided. It is redrawn once every
  // new dependency is accepted (none undecided, none rejected and still in the code), and once per diff.
  const settleReview = Effect.gen(function* () {
    const items = reviewItems(diff, decisions);
    if (!drafted || !diff || !items.length || !items.every(item => item.verdict === "accepted") || redrawnFor === diff.time) return;
    redrawnFor = diff.time;
    yield* draftWorkspace(view.workspace);
    const fresh = yield* diffWorkspace(view.workspace);
    yield* recordDiff(view.workspace, fresh);
    diff = fresh;
    message = `The map now draws the ${items.length === 1 ? "dependency" : `${items.length} dependencies`} you accepted`;
  });
  // A verdict on the dependency under the cursor. Rejecting one asks the agent to take it out; accepting one on a model a person wrote asks it to add the
  // relationship. Both are typed into the agent's pane and submitted, as `t` does.
  const decideOn = (verdict: Verdict) => {
    const item = reviewItems(diff, decisions)[reviewCursor];
    if (!item) return;
    const pair = `${elementTitle(item.source)} → ${elementTitle(item.target)}`;
    runTask(Effect.gen(function* () {
      decisions = yield* decide(view.workspace, item, verdict);
      if (verdict === "accepted" && drafted) message = `Accepted ${pair}`;
      else if (sendToAgent) {
        yield* sendToAgent(reviewMessage(item, verdict, elementTitle));
        message = verdict === "accepted" ? `Accepted ${pair}: asked the agent to add it to the model` : `Rejected ${pair}: asked the agent to take it out`;
      } else message = `${verdict === "accepted" ? "Accepted" : "Rejected"} ${pair}; there is no agent pane to tell (open the viewer with pathlight show)`;
      yield* settleReview;
    }).pipe(Effect.catch(error => Effect.sync(() => { message = error.message; })),
      Effect.ensuring(Effect.sync(() => { if (summary.visible) summary.content.content = summaryContent(); if (!editorActive) update(); }))));
  };
  const tickerContent = () => ticker(binding ? config : undefined, working(), elementTitle, Date.now());
  // Whether the bound session's turn is open (its pointer's `ended` is null): only then is the newest work offered as `working in … w go and follow`.
  let turnOpen = false;
  // Where follow last took the selection, named on the news line while follow is on.
  let followedTitle = "";
  // The work the person (or follow) already went to from the offer: it is not offered again after Back. A later call in a different box is, and a
  // new turn starts afresh.
  let wentTo: { call: string; element: string } | undefined;
  const offered = (work: ReturnType<typeof newestWork>) => work && "view" in work && !(wentTo && (work.call === wentTo.call || work.element === wentTo.element)) ? work : undefined;
  // A faint grid fixed to the diagram's coordinates: panning and zooming read as camera motion.
  const paintGrid = () => {
    let step = 32;
    while (step / camera.scale < 7) step *= 2;
    const halfWidth = viewport.width * camera.scale / 2, halfHeight = viewport.height * camera.scale / camera.cellAspect() / 2;
    const dot = RGBA.fromHex(palette.grid), bg = RGBA.fromHex(palette.background);
    for (let wx = Math.floor((camera.centerX - halfWidth) / step) * step; wx <= camera.centerX + halfWidth; wx += step) {
      for (let wy = Math.floor((camera.centerY - halfHeight) / step) * step; wy <= camera.centerY + halfHeight; wy += step) {
        const p = camera.projected(wx, wy), x = Math.floor(p.x), y = Math.floor(p.y);
        if (x >= 0 && y >= 0 && x < viewport.width && y < viewport.height) canvas.frameBuffer.setCell(x, y, "·", dot, bg);
      }
    }
  };
  let listSelected = "";
  const renderNodeList = () => {
    const now = Date.now();
    nodeListText.content = nodeListContent(diagram.nodes, { selected: state.selected?.id, width: Math.max(10, viewport.width - 2), background: hot, state: index => {
      const lit = standing(diagram.nodes[index]), related = eventsLighting(byElement, lit.element, lit.instance);
      return operationState(related.filter(isActive), related.find(event => now - event.time <= 5000));
    } });
    const index = diagram.nodes.findIndex(node => node.id === state.selected?.id), signature = `${diagram.id}/${state.selected?.id}`;
    if (signature !== listSelected && index >= 0) {
      listSelected = signature;
      const top = nodeList.scrollTop, height = nodeList.viewport.height;
      if (index < top) nodeList.scrollTo(index); else if (index >= top + height) nodeList.scrollTo(index - height + 1);
    }
  };
  // The breadcrumb as plain text: the room the activity ticker has beside it depends on its real width.
  let crumbPlain = "";
  const update = () => {
    layout();
    flowMode.sync();
    canvas.visible = !listMode; nodeList.visible = listMode;
    if (listMode) renderNodeList();
    headingText.content = headingContent(); badgeText.content = badgeContent();
    crumbPlain = boxesText({ boxes: diagram.nodes.length, planned: diagram.nodes.filter(node => waiting(String(node.modelRef))).length, back: state.history.length, diff, plan: plan?.elements.length });
    breadcrumb.content = crumbPlain;
    crumbHint.visible = true;
    camera.sync();
    let hidden = 0;
    const now = Date.now();
    const previewed = state.focusSection === "connections" ? connectionItems[state.cursor.connections] : undefined;
    // Flow mode: which cards carry a step number, and which connectors are the path. A card that is not on the path steps back.
    const flowNodes = diagram.nodes.map(node => ({ id: String(node.id), modelRef: String(node.modelRef) }));
    const badges = flowMode.active ? badgesOf(flowMode.active, flowNodes) : new Map<string, number[]>();
    flowPath = flowMode.active ? pathEdges(flowMode.active, flowNodes, diagram.edges.map(edge => ({ source: String(edge.source), target: String(edge.target) }))) : new Set<string>();
    const stepNodeId = flowMode.active ? (() => { const element = stepElement(flowMode.active, flowMode.step); return element ? cardsFor(flowNodes, element)[0]?.id : undefined; })() : undefined;
    // A hop no connector draws gets its gap drawn, dotted in the agent's colour, so the path is continuous; only for the flow being read.
    const gapKey = flowMode.active ? `${diagram.id}/${flowMode.active.type}/${flowMode.active.id}` : "";
    if (gapKey !== gapFor) {
      gapFor = gapKey;
      const hops = flowMode.active ? gapHops(flowMode.active, flowNodes, diagram.edges.map(edge => ({ source: String(edge.source), target: String(edge.target) }))) : [];
      gaps = hops.length ? routeEdges(routeNodes(), hops.map(hop => ({ ...hop, points: [] })), cell).map(route => ({ ...route, gap: true as const })) : [];
      dirty = true;
    }
    // A card's cells come from its top-left and its size, so cards of one size have the same cells wherever they sit; a group's frame rounds its
    // corners, since it must enclose its children. At low zoom a card can land on its group's border row and hide the title: keep it inside the frame.
    const corners = (node: (typeof diagram.nodes)[number]) => {
      const a = camera.projected(node.x, node.y), b = camera.projected(node.x + node.width, node.y + node.height);
      return { left: cellAt(a.x), top: cellAt(a.y), right: cellAt(b.x), bottom: cellAt(b.y) };
    };
    const placed = new Map(nodeObjects.map(entry => {
      const node = entry.node, frame = corners(node);
      if (node.children.length) return [entry, { ...frame, right: Math.max(frame.left + 3, frame.right), bottom: Math.max(frame.top + 3, frame.bottom) }] as const;
      let { left, top } = frame;
      let right = left + Math.max(3, Math.round(node.width / camera.scale)), bottom = top + Math.max(3, Math.round(node.height * camera.cellAspect() / camera.scale));
      const container = diagram.nodes.find(other => other.id === node.parent);
      if (container) {
        const outer = corners(container);
        left = Math.max(left, outer.left + 1); top = Math.max(top, outer.top + 1);
        right = Math.max(left + 3, Math.min(right, outer.right - 1)); bottom = Math.max(top + 3, Math.min(bottom, outer.bottom - 1));
      }
      return [entry, { left, top, right, bottom }] as const;
    }));
    // The first row is on every card or none: when the zoom gives cards fewer rows than the layout did, it goes from all of them, before a title line.
    const rows = wordRows.get(diagram) ?? { words: new Map<string, string>(), row: false };
    const header = rows.row && [...placed].every(([entry, drawn]) => entry.node.children.length > 0 || drawn.bottom - drawn.top >= Math.round(entry.node.height / cell.y));
    for (const entry of nodeObjects) {
      const group = entry.node.children.length > 0, id = String(entry.node.id), ref = String(entry.node.modelRef);
      const lit = standing(entry.node), related = eventsLighting(byElement, lit.element, lit.instance);
      // The plan is judged against what the card stands for (a closed service card has no element of its own), and its work by the element it was in.
      const stands = typeof lit.element === "string" ? [lit.element] : lit.element;
      const isSelected = id === String(state.selected?.id);
      const numbers = badges.get(id);
      const { left, top, right, bottom } = placed.get(entry)!;
      const width = right - left, height = bottom - top;
      const look = cardLook({ title: entry.node.title, word: rows.words.get(String(entry.node.id)) ?? "", header, group, tags: (entry.node as { tags?: readonly string[] }).tags ?? [], related, now,
        selected: isSelected, previewed: previewed === id, flashing: [...flashes].some(([element, until]) => until > now && lights(lit.element, lit.instance)(element)),
        neighbour: diagram.edges.some(edge => (edge.target === state.selected?.id && edge.source === entry.node.id) || (edge.source === state.selected?.id && edge.target === entry.node.id)),
        unbuilt: waiting(ref), planned: Boolean(plan) && stands.some(inPlan), offPlan: !!plan && [...byElement].some(([element, events]) => events.length > 0 && lights(lit.element, lit.instance)(element) && !inPlan(element)), numbers, flow: Boolean(flowMode.active), width, height });
      entry.box.borderColor = look.border;
      entry.box.customBorderChars = look.dashes;
      entry.box.backgroundColor = palette.background;
      entry.box.left = left; entry.box.top = top;
      entry.box.width = width; entry.box.height = height;
      entry.rect = { x: left, y: top, width, height };
      entry.box.title = look.title;
      if (look.label) { entry.box.titleColor = look.titleColor; entry.label.content = look.label; }
      entry.box.visible = !listMode && right > 0 && bottom > 0 && left < viewport.width && top < viewport.height;
      const badge = numbers && !group ? stepBadge(numbers) : "";
      entry.badge.visible = badge !== "" && width >= badge.length + 4;
      if (badge) { entry.badge.content = new StyledText([fg(id === stepNodeId ? palette.accent : palette.purple)(badge)]); }
      const bloom = Math.min(1, Math.max(0, (easeOut(revealProgress()) - (diagram.bounds.width ? (entry.node.x - diagram.bounds.x) / diagram.bounds.width * 0.45 : 0)) / 0.55), easeOut(grownProgress(id)));
      if (bloom < 1) { entry.box.borderColor = fade(entry.box.borderColor, bloom); }
      entry.label.visible = !group && width >= 8 && height >= 3 && bloom >= 0.7;
      if (!group && !entry.label.visible && bloom >= 0.7) hidden++;
    }
    const paths = selectedPaths();
    const selected = state.selected;
    const target = selected?.navigateTo ? diagrams.get(String(selected.navigateTo)) : undefined;
    // A box whose children are drawn here and that opens a view: Enter goes into the children, so the line says what `o` opens.
    const opens = opensOf(selected, diagram, target);
    const head = headContent({ title: selected?.title, technology: selected?.technology, planned: Boolean(selected && waiting(String(selected.modelRef))),
      tags: (selected as { tags?: readonly string[] } | undefined)?.tags ?? [], description: selected?.description, opens, width: Math.max(10, inspector.width - 3),
      by: words.get(String(selected?.modelRef))?.by, note: words.get(String(selected?.modelRef))?.note, mapped: paths.length, app: selected ? undefined : appNote() });
    // A reply that came while the node face showed: one word where the talk's state line stands, and nothing else.
    const titleChunk = head.title.chunks[0]!, titleRoom = Math.max(10, inspector.width - 3);
    inspectorTitle.content = dialog.replied && !dialog.showing ? new StyledText([titleChunk, fg(palette.accent)(`${" ".repeat(Math.max(1, titleRoom - titleChunk.text.length - 7))}replied`)]) : head.title;
    inspectorHead.content = head.what; inspectorHead.visible = head.hasWhat;
    inspectorId.content = head.about; inspectorId.visible = head.hasAbout;
    headRows = head.rows;

    const name = (id: string) => diagram.nodes.find(node => node.id === id)?.title ?? id;
    const incoming = diagram.edges.filter(edge => edge.target === state.selected?.id);
    const outgoing = diagram.edges.filter(edge => edge.source === state.selected?.id);
    // Who calls it first, then what it calls: one row each, the relationship's own words beside the name. Enter walks the graph.
    const links = [...incoming.map(edge => ({ node: String(edge.source), arrow: "←", tone: palette.incoming, label: edge.label })),
      ...outgoing.map(edge => ({ node: String(edge.target), arrow: "→", tone: palette.accent, label: edge.label })),
      ...typesLinks(state.selected ? { id: String(state.selected.id), modelRef: String(state.selected.modelRef) } : undefined,
        diagram.nodes.map(node => ({ id: String(node.id), modelRef: String(node.modelRef) })), diagram.edges.map(edge => ({ source: String(edge.source), target: String(edge.target) })), typesOnly)];
    connectionItems = links.map(item => item.node);
    state.cursor.connections = Math.min(state.cursor.connections, Math.max(0, connectionItems.length - 1));
    const connects = connectsCard(links, name, state.focusSection === "connections" ? state.cursor.connections : undefined, bodyWidth(), rowBackground);
    contentRows.connections = connects.lines;
    if (state.focusSection === "connections") followLine("connections", connects.starts[state.cursor.connections] ?? 0);
    relations.content = new StyledText(connects.chunks);

    // In flows: the flows this component is in, and which steps it plays. Nothing is shown for a component no flow touches.
    flowItems = flowsThrough(flowMode.flows, String(state.selected?.modelRef ?? ""));
    state.cursor.flows = Math.min(state.cursor.flows, Math.max(0, flowItems.length - 1));
    const flowCard = flowsCard(flowItems, state.focusSection === "flows" ? state.cursor.flows : undefined, bodyWidth(), rowBackground);
    contentRows.flows = flowCard.lines;
    flowsText.content = new StyledText(flowCard.chunks);
    if (state.focusSection === "flows") followLine("flows", state.cursor.flows);

    // Steps: the flow being read, with the current step opened up.
    const steps = flowMode.active ? stepsCard(flowMode.active, flowMode.step, byElement, elementTitle, bodyWidth(), Date.now(), rowBackground) : undefined;
    if (steps) followLine("steps", steps.starts[flowMode.step] ?? 0);
    contentRows.steps = steps?.lines ?? 1;
    stepsText.content = new StyledText(steps?.chunks ?? []);

    // Mapped files as a tree; the files the session touched are marked.
    const fileFocus = fileMode || state.focusSection === "files";
    const fileCard = filesCard({ paths, byPath, cursor: fileFocus ? state.fileCursor : undefined, counter: fileMode, width: bodyWidth(), background: rowBackground,
      empty: fileError || (config ? "No files mapped" : "Map files in .pathlight/pathlight.activity.json") });
    fileLines = fileCard.rows;
    contentRows.files = fileCard.lines;
    filesText.content = new StyledText(fileCard.chunks);
    // First click highlights a row; clicking the highlighted row again opens it.
    filesText.onMouseDown = event => {
      event.preventDefault(); event.stopPropagation();
      const index = fileLines[event.y - filesText.y - fileCard.first] ?? -1, path = paths[index];
      if (index < 0 || !path || help.visible || summary.visible) return;
      if (fileMode && clickedFile === index) { openAtChange(path); return; }
      if (!fileMode) beginFiles();
      state.fileCursor = clickedFile = index; message = "Click again or Enter to open"; searchInput.focus(); update();
    };
    if (fileFocus) followLine("files", fileCard.first + Math.max(0, fileLines.indexOf(state.fileCursor)));
    activityText.content = activityContent();
    if (state.focusSection === "activity") followLine("activity", state.cursor.activity);

    const here = standing(state.selected), observedHere = eventsLighting(byElement, here.element, here.instance).length;
    const counts: Record<SectionKey, string> = { steps: flowMode.active ? `${flowMode.step + 1}/${flowMode.active.steps.length}` : "", flows: flowItems.length ? "◇ reading" : "", connections: links.length ? String(links.length) : "",
      files: fileMode ? `${paths.length ? state.fileCursor + 1 : 0}/${paths.length}` : String(paths.length), activity: observedHere ? String(observedHere) : "" };
    layoutSections();
    const numbered = numberedCards(shownSections());
    for (const key of sectionOrder) {
      const entry = sections[key], focused = state.focusSection === key;
      entry.header.content = sectionHeader({ open: isOpen(key), focused, number: numbered.includes(key) ? numbered.indexOf(key) + 1 : undefined, name: entry.name, count: counts[key], width: inspector.width });
      // Only the focused section shows a scrollbar, and only when it has more than fits.
      entry.content.verticalScrollBar.visible = focused && entry.content.scrollHeight > entry.content.viewport.height;
    }
    const pinned = pinnedLines({ width: Math.max(10, inspector.width - (mounted === "overlay" ? 3 : 2)), files: paths.length, session: Boolean(binding), replay: Boolean(binding && events.length),
      title: selected?.title, canAsk: Boolean(sendToAgent), background: hot });
    inspectorActions.content = pinned.actions;
    inspectorAsk.content = pinned.ask;
    // The column's two faces: the node (its head, cards, actions and question line) or the talk.
    const talking = dialog.showing;
    inspectorScroll.visible = inspectorActions.visible = inspectorAsk.visible = !talking;
    dialog.render(Math.max(10, inspector.width - (mounted === "overlay" && inspector.border ? 3 : 2)), inspector.height);
    if (summary.visible) summary.content.content = summaryContent();
    if (goto.visible) gotoPicker.render();
    body.gutterOptions = { color: fileMode ? palette.outgoing : palette.border };
    const mode = replay ? "replay" : fileMode ? "files" : dialog.focus !== "none" ? "talk" : state.focusSection ? sections[state.focusSection].name.toLowerCase() : flowMode.active ? "journey" : "diagram";
    const work = (binding || following) && turnOpen ? offered(newestWork()) : undefined;
    if (message !== lastToast) {
      lastToast = message;
      if (message) { const shown = message; setTimeout(() => { if (message === shown && !closing) { message = ""; update(); } }, /^(Asked|Drawn:) /.test(shown) ? 3500 : 2000); }
    }
    const footing = footerContent({ mode, selected: String(state.selected?.id ?? ""), message, hidden, scale: camera.scale, width: renderer.width, hints: room => modeHints({ room,
      replay: replay && { playing: replay.playing, index: replay.index, steps: replay.data.steps.length, turn: replayTurn(), turns: replay.data.turns.length, speed: replay.speed },
      section: !fileMode ? state.focusSection : undefined, flow: Boolean(flowMode.active) && !fileMode,
      files: fileMode ? { cursor: state.fileCursor, count: paths.length } : undefined }) });
    statusLeft.content = footing.left; statusRight.content = footing.right;
    // The news line, top right, the one place for what the agent and the session are doing now: follow while it is on (where it took you), else an
    // offer while the turn is open and the work is in another view, else the call running now. Nothing the agent did reaches the footer.
    const news = reloaded && reloaded.until > Date.now() ? reloaded.chunks
      : (binding || following) && followCamera && !followPaused ? followNews(followedTitle || "the work") : work && "view" in work ? workOffer(work.title) : tickerContent();
    crumbHint.content = crumbActivity(news, renderer.width - 2 - crumbPlain.length - 3);
    dirty = true; renderer.requestRender();
  };
  // Fit takes in the connectors too, so one that goes round the outermost card is not cut at the canvas edge.
  const fit = () => camera.fit(boundsOf([diagram.bounds, ...routes.flatMap(route => route.points.map(point => ({ x: point.x - 16, y: point.y, width: 32, height: 1 })))]));
  const visit = (): Visit => ({ view: String(diagram.id), selected: state.selected ? String(state.selected.id) : undefined, ...camera.placement() });
  const restore = (saved: Visit) => {
    state.selected = diagram.nodes.find(node => node.id === saved.selected) ?? diagram.nodes[0];
    camera.restore(saved);
  };
  const reveal = (target = state.selected) => { if (target) camera.reveal(target); };
  // Opt-in only (key `a`): select the node of the newest call, running or finished (reads end in milliseconds), and glide to it.
  // Only calls after follow was turned on (or resumed) count, so it shows work as it happens and never replays history. A component that is not in this view
  // but is in another goes there (the view `w` would choose, remembered so `b` returns); one no view has falls back to the nearest ancestor here.
  // The user's own selection or camera movement pauses it.
  const followActivity = () => {
    const latest = working()[0];
    if (!followCamera || followPaused || !latest || latest.call === focusedCall || latest.time < followSince || state.pendingVisit) return;
    focusedCall = latest.call;
    const work = newestIn([latest], rules, diagram, diagrams);
    if (work && "view" in work) {
      if (help.visible || summary.visible || goto.visible || picker.visible || dialog.naming) { focusedCall = ""; return; }
      remember(state, visit());
      camera.animating = false; followedTitle = elementTitle(work.element); wentTo = { call: work.call, element: work.element };
      state.pendingVisit = { diagram: getDiagram(work.view), select: work.element, notice: "" };
      return;
    }
    const target = work?.node ?? [...elementsOf(rules, latest)].map(element => nodeOrAncestor(diagram, element)).filter((node): node is Node => Boolean(node)).sort((a, b) => a.children.length - b.children.length)[0];
    if (!target) return;
    // The arrow keys' rule: a fitted view stays fitted, a panned one moves only to bring the box on screen.
    followSelecting = true; followedTitle = target.title;
    try { message = ""; selectNode(target, false); camera.ensureVisible(target); } finally { followSelecting = false; }
  };
  // Nearest node in a direction (viewer/where.ts).
  const traverse = (direction: Direction) => {
    if (!state.selected) return;
    const best = neighborIn(diagram.nodes, state.selected, direction);
    if (!best) { message = nothingThere(direction, state.selected.title); update(); return; }
    message = "";
    selectNode(best, false);
    camera.ensureVisible(best);
  };
  const selectNode = (node: typeof state.selected, show: boolean) => {
    if (!node) return;
    pauseFollow();
    choose(state, node); resetInspectorScroll();
    if (show) reveal();
    update();
  };
  // The node for the newest observed call that maps to something in this view.
  const nodeForElement = (element: string) => nodeIn(diagram, element);
  const loadFlows = () => {
    if (closing) return;
    runTask(checkFlows(view.workspace, { scan: readScan }).pipe(Effect.map(flowMaps), Effect.tap(list => Effect.sync(() => {
      flowMode.load(list);
      const waiting = pointWaiting;
      if (waiting) { pointWaiting = undefined; if (!state.pendingVisit && !editorActive) pointAtStep(waiting); }
      if (!editorActive && !closing) update();
    })), Effect.catch(() => Effect.void)));
  };
  const newestWork = () => newestIn(working(), rules, diagram, diagrams);
  const replayTurn = () => { let turn = 0; replay?.data.turns.forEach((start, index) => { if (start <= replay!.index) turn = index; }); return turn; };
  // Show the session as it stood after step `index`: the calls so far, the newest one flashing, and the camera on its component (switching view when it lives elsewhere).
  const showStep = (index: number) => {
    if (!replay) return;
    replay.index = Math.max(0, Math.min(replay.data.steps.length - 1, index));
    events = visibleEvents(replay.data.steps.slice(0, replay.index + 1).reverse());
    seenCalls.clear(); nodeFlashes.clear(); rowFlashes.clear();
    for (const event of events.slice(1)) seenCalls.add(event.call);
    indexEvents(); noteCalls();
    const work = newestWork();
    if (work && "node" in work) { message = ""; followSelecting = true; try { selectNode(work.node, false); camera.ensureVisible(work.node); } finally { followSelecting = false; } }
    else if (work) { camera.animating = false; state.pendingVisit = { diagram: getDiagram(work.view), select: work.element }; }
    update();
  };
  const beginReplay = () => {
    const target = binding;
    if (!target) { message = "Replay needs a bound session"; update(); return; }
    message = "Loading the session…"; update();
    runTask(readReplay(view.workspace, target).pipe(
      Effect.tap(data => Effect.sync(() => {
        message = "";
        if (!data.steps.length) { message = "Nothing recorded to replay"; update(); return; }
        replay = { data, index: 0, playing: false, speed: 1, next: 0 };
        showStep(data.turns.at(-1) ?? 0);
      })),
      Effect.catch(() => Effect.sync(() => { message = "Replay unavailable: the journal could not be read"; update(); }))));
  };
  const endReplay = () => {
    replay = undefined;
    // The next poll puts the live calls back; they are not news, so nothing flashes.
    calmLoaded = false; seenCalls.clear(); nodeFlashes.clear(); rowFlashes.clear(); lastSignature = ""; message = "";
    update();
  };
  const openLink = () => {
    if (!state.selected?.navigateTo) { message = "No linked view"; update(); return; }
    if (state.selected.navigateTo === diagram.id) return;
    try {
      const next = getDiagram(String(state.selected.navigateTo));
      remember(state, visit());
      camera.animating = false; state.pendingVisit = { diagram: next };
    } catch (error) { message = error instanceof Error ? error.message : String(error); update(); }
  };
  // The picker: `/` searches every view, box and mapped file in the project, `g` only the views (see viewer/pickers.ts).
  const viewHaving = (element: string) => viewIn(diagrams, diagram, element);
  const gotoPicker = createGotoPicker({ screen: renderer, widget: goto, candidates: mode => pickCandidates({ views: diagrams, current: diagram, mode, files, ignore: config?.ignore ?? [], flows: flowMode.flows }),
    viewOf: element => String(viewHaving(element)?.[1].title ?? ""), go: pick => { if (pick.kind === "view") goToView(pick.view!); else if (pick.flow) { goto.close(); startFlow(pick.flow, 1); update(); } else landOn(pick.element!, pick.path); }, update: () => update() });
  // Reading a flow at a step: here when this view draws the step's box, else in the view that does, with a Back entry (the header's title says where; no notice). The step
  // reader is on the node face, so the talk turns to it. `pointed`: the agent's pointer asked for it, so the arrival is marked as its pointing.
  // Which view: one already reading this flow stays when it draws the step; otherwise the view that draws the most distinct boxes for its steps.
  const startFlow = (flow: FlowMap, step: number, pointed = false) => {
    if (dialog.showing) { dialog.flip(); inspectorPreference = "open"; }
    const element = stepElement(flow, step - 1), reading = flowMode.active?.type === flow.type && flowMode.active.id === flow.id;
    const best = reading && element && nodeOrAncestor(diagram, element) ? String(diagram.id) : flowView(flow, diagrams, String(diagram.id), String(state.selected?.modelRef ?? ""));
    const elsewhere = best && best !== String(diagram.id) ? [best, diagrams.get(best)!] as const : undefined;
    if (!elsewhere) {
      followSelecting = pointed;
      try { flowMode.enter(flow, step); } finally { followSelecting = false; }
      if (pointed) pointMark = String(state.selected?.modelRef ?? "");
      return;
    }
    remember(state, visit());
    camera.animating = false;
    state.pendingVisit = { diagram: getDiagram(elsewhere[0]), flow: { type: flow.type, id: flow.id, step, pointed } };
  };
  // A step whose box this view does not draw: the view that draws that box, the step selected there, with a Back entry.
  const readElsewhere = (flow: FlowMap, index: number, element: string) => {
    const elsewhere = viewHaving(element);
    if (!elsewhere) { message = `${elementTitle(element)} is in no view`; update(); return; }
    remember(state, visit());
    camera.animating = false;
    state.pendingVisit = { diagram: getDiagram(elsewhere[0]), flow: { type: flow.type, id: flow.id, step: index + 1 } };
  };
  // A pointer with a journey and a step: that journey is read at that step until `esc` or the next pointer.
  const pointAtStep = (point: Point) => {
    const flow = flowMode.flows.find(item => item.type === "journey" && item.id === point.journey);
    if (!flow) { message = `The agent pointed at journey ${point.journey}, which the viewer has not read`; update(); return; }
    startFlow(flow, point.step ?? 1, true);
    pointFlow = true;
    update();
  };
  const themePicker = createThemePicker({ renderer, picker, recolour: () => [renderer.root, inspector], themes, names: themeNames, order: themeOrder, name: themeName, mode: themeMode,
    wanted: wantedTheme, fixedMode: Boolean(environment.mode), say: text => { message = text; }, redraw: () => { dirty = true; update(); }, update: () => update(), run: effect => runTask(effect), closing: () => closing });
  const goToView = (id: string) => {
    goto.close();
    if (id === String(diagram.id)) { update(); return; }
    try {
      const next = getDiagram(id);
      remember(state, visit());
      camera.animating = false; state.pendingVisit = { diagram: next };
    } catch (error) { message = error instanceof Error ? error.message : String(error); update(); }
  };
  // Go to a box (and, for a file, show it in the Files section): in place when this view has it, else in the view that fits it best. Back returns.
  const showFile = (path: string) => {
    const index = selectedPaths().indexOf(path);
    if (index < 0) return;
    state.fileCursor = index; sections.files.open = true; touched.add("files"); state.focusSection = "files"; scrollToSection = "files"; inspectorPreference = "open";
  };
  const landOn = (element: string, path?: string) => {
    goto.close();
    const here = nodeForElement(element);
    if (here) { selectNode(here, true); if (path) showFile(path); update(); return; }
    const best = viewHaving(element);
    if (!best) { message = "That is not in any view"; update(); return; }
    remember(state, visit());
    camera.animating = false; state.pendingVisit = { diagram: getDiagram(best[0]), select: element, file: path };
  };
  // Ask about a node (`t`), or ask the agent to improve the map (`m`) or trace a flow (`d`), or name it yourself (`n`): see viewer/ask-dialog.ts.
  const askContext = (target: Node) => {
    const title = (id: string) => diagram.nodes.find(node => node.id === id)?.title ?? id;
    const links = [...diagram.edges.filter(edge => edge.source === target.id).map(edge => `→ ${title(edge.target)}`),
      ...diagram.edges.filter(edge => edge.target === target.id).map(edge => `← ${title(edge.source)}`)];
    return { links };
  };
  // The scan's imports, read when a request first needs them and again after a reload: a request names the files on the component's edges.
  // One scan, made when first needed and kept until the model reloads: for `t`'s request and for the journeys' call check.
  let scanned: Scan | undefined;
  const readScan = Effect.suspend(() => scanned ? Effect.succeed(scanned) : scanWorkspace(view.workspace).pipe(Effect.tap(scan => Effect.sync(() => { scanned = scan; }))));
  const readImports = readScan.pipe(Effect.map(scan => scan.imports), Effect.catch(() => Effect.succeed([] as Scan["imports"])));
  const requestFiles = (target: Node) => readImports.pipe(Effect.map(list => {
    const near = new Set(diagram.edges.flatMap(edge => edge.source === target.id ? [edge.target] : edge.target === target.id ? [edge.source] : []));
    const neighbours = diagram.nodes.filter(node => near.has(node.id)).flatMap(node => files.get(String(node.modelRef ?? "")) ?? []);
    return relevantFiles({ files: files.get(String(target.modelRef ?? "")) ?? [], neighbours, imports: list, description: describe(target.description) });
  }));
  // The talk's conversation: read from the file the bound session's pointer names while the talk has been opened in this run, kept in memory only.
  let pointer: SessionPointer | undefined, conversation: { messages: readonly Message[]; error: boolean } = { messages: [], error: false };
  const talkState = (): TalkState => {
    if (!pointer) return undefined;
    if (pointer.waiting) return "waiting";
    // Working while a turn is open, or a call is newer than the turn's end (the journal knows the live tools); done for a while after it ended.
    if (pointer.ended === null || events.some(isActive) || (events[0]?.time ?? 0) > pointer.ended) return "working";
    return Date.now() - pointer.ended < 10 * 60_000 ? "done" : undefined;
  };
  // Where the reply lands: in the host's own transcript when a host draws the viewer (and here, read from it), else the agent's tmux pane.
  const lands = host ? "the reply shows here" : "the reply lands in the agent pane";
  const talkConversation = () => ({ messages: conversation.messages, state: talkState(),
    empty: !binding ? `no session bound yet · ${lands}` : conversation.error ? "cannot read the conversation"
      : !pointer?.transcript ? `nothing recorded from this session's conversation yet · ${lands}` : "no messages yet" });
  const dialog = createAskDialog<Node>({ renderer, widgets: { talk, naming, nameInput, namePrompt, nameRow, nameColumns, nameBounds }, workspace: view.workspace, send: sendToAgent, selected: () => state.selected, context: askContext, relevant: requestFiles,
    into: target => { const edge = diagram.edges.find(entry => entry.target === target.id); return edge ? diagram.nodes.find(node => node.id === edge.source)?.title : undefined; },
    live: () => ({ bound: Boolean(binding), label: liveLabel() }), conversation: talkConversation, say: text => { message = text; }, update: () => update(), run: effect => runTask(effect), opening: () => { camera.animating = false; runTask(Effect.asVoid(readImports)); }, asked: drawing => { if (drawing) flowMode.expect(); },
    modal: () => Boolean(host) || (Boolean(options.parent) && !zoomed) });
  nameInput.onContentChange = () => { fitName(); dialog.typedAsk(); };
  talk.input.onContentChange = () => dialog.typed();
  help.dismiss = () => help.close();
  summary.dismiss = () => { summary.close(); update(); };
  goto.dismiss = () => { goto.close(); update(); };
  picker.dismiss = () => themePicker.cancel();
  let scrollToSection: SectionKey | undefined;
  const touched = new Set<SectionKey>();
  // A number focuses a section (and opens it); pressing it again hands the keys back to the diagram.
  const focusOn = (key: SectionKey) => {
    const entry = sections[key];
    if (state.focusSection === key) { state.focusSection = undefined; update(); return; }
    if (!inspector.visible) inspectorPreference = "open";
    entry.open = true; touched.add(key); state.focusSection = key; scrollToSection = key; update();
  };
  const foldSection = (key: SectionKey) => { sections[key].open = !sections[key].open; touched.add(key); update(); };
  for (const key of sectionOrder) sections[key].header.onMouseDown = event => {
    event.preventDefault(); event.stopPropagation();
    if (fileMode || dialog.naming || dialog.showing) return;
    // The first click focuses the section; clicking the focused one folds it.
    if (state.focusSection === key) foldSection(key); else { state.focusSection = key; touched.add(key); scrollToSection = key; }
    update();
  };
  inspectorAsk.onMouseDown = event => {
    event.preventDefault(); event.stopPropagation();
    if (fileMode || help.visible || summary.visible || goto.visible || picker.visible || dialog.naming || state.pendingVisit) return;
    dialog.ask();
  };
  let clickedFile = -1;
  const endFiles = () => { clickedFile = -1; fileMode = false; state.focusSection = undefined; searchInput.blur(); searchRow.visible = false; heading.visible = true; };
  const openFile = (path: string, line?: number, returned = `Returned from editor: ${path}`) => {
    // A host's window has no terminal to hand to an editor (the headless renderer cannot suspend), and the host offers no way to open one.
    if (host) { message = "Files open from the tmux viewer (pathlight show), or ask the agent"; update(); return; }
    editorActive = true;
    searchInput.blur();
    runTask(Effect.gen(function* () {
      yield* io("Native.finishDrawing", async () => { await drawing; });
      yield* Effect.acquireRelease(io("Native.suspend", () => renderer.suspend()),
        () => io("Native.resume", async () => { await renderer.resume(); editorActive = false; searchInput.focus(); update(); }).pipe(Effect.orDie));
      yield* openEditor({ workspace: view.workspace, path, line }).pipe(
        Effect.tap(() => Effect.sync(() => { message = returned; })),
        Effect.catch(error => Effect.sync(() => { message = error.message; })));
    }).pipe(Effect.scoped, Effect.catch(error => Effect.sync(() => { editorActive = false; message = error.message; searchInput.focus(); update(); }))));
  };
  // A mapped file with uncommitted changes opens at its first change: what changed is what there is to read.
  const openAtChange = (path: string) => runTask(firstChange(view.workspace, path).pipe(
    Effect.tap(line => Effect.sync(() => openFile(path, line, line ? `Returned from ${path} (opened at its first change, line ${line})` : undefined)))));
  const beginFiles = () => {
    fileMode = true; state.fileCursor = 0; fileQuery = ""; sections.files.open = true; touched.add("files"); state.focusSection = "files"; scrollToSection = "files"; inspectorPreference = "open"; message = fileError;
    searchInput.placeholder = "Filter mapped files"; searchInput.value = ""; searchPrompt.content = " files › "; searchPrompt.fg = palette.outgoing;
    searchRow.visible = true; heading.visible = false; searchInput.focus();
  };
  searchInput.on("input", (value: string) => {
    if (fileMode) { fileQuery = value; state.fileCursor = 0; message = ""; update(); }
  });
  nodeListText.onMouseDown = event => {
    if (help.visible || summary.visible || goto.visible || picker.visible || dialog.naming || state.pendingVisit) return;
    const node = diagram.nodes[event.y - nodeListText.y];
    if (node) clickOn(node);
  };
  // A click selects; it is not a visit, so `b` does not walk back through clicks.
  const clickOn = (node: Node) => selectNode(node, false);
  viewport.onMouseDown = event => {
    if (editorActive || help.visible || summary.visible || goto.visible || picker.visible || dialog.naming || state.pendingVisit) return;
    // A click on the diagram hands the keys back to it; the talk stays showing.
    if (dialog.focus !== "none") dialog.blur();
    state.focusSection = undefined;
    if (fileMode) { endFiles(); message = ""; }
    // Hit the displayed cell bounds, not the fractional world-space plane:
    // rounding can put a group's visible title just outside that plane.
    const entry = nodeObjects.filter(({ box }) => box.visible && event.x >= box.x && event.x < box.x + box.width
      && event.y >= box.y && event.y < box.y + box.height).sort((a, b) => b.node.level - a.node.level)[0];
    if (entry) clickOn(entry.node);
  };
  // A paste into the picker is text for the query, not keys.
  renderer.keyInput.on("paste", event => {
    if (!goto.visible) return;
    event.preventDefault();
    gotoPicker.paste(new TextDecoder().decode(event.bytes));
  });
  // Which action a key means is decided in viewer/keys.ts; here it is done.
  const glide = (change: () => void) => camera.glide(change);
  // Back: the newest visit whose view still exists, camera and selection restored; one the model lost since is passed over. False when there is none.
  const goBack = () => {
    for (let saved = state.history.pop(); saved; saved = state.history.pop()) {
      if (!diagrams.get(saved.view)?.nodes.length) continue;
      state.pendingVisit = { diagram: getDiagram(saved.view), restore: saved }; camera.animating = false;
      return true;
    }
    return false;
  };
  // Whatever a key's case throws is said in the footer, never printed over the screen.
  const perform = (action: Action) => {
    try { act(action); } catch (error) { message = error instanceof Error ? error.message : String(error); update(); }
  };
  const act = (action: Action) => {
    const play = replay;
    const replayGo = (index: number) => { if (play) { play.playing = false; showStep(index); } };
    const key_ = state.focusSection;
    switch (action.type) {
      case "stop": stop(); return;
      case "swallow": return;
      case "askCancel": dialog.finishName(); return;
      case "askSend": dialog.nameNext(); return;
      case "talkLeave": dialog.blur(); return;
      case "talkTab": dialog.tab(action.by); return;
      case "talkSend": dialog.send(); return;
      case "talkTake": dialog.take(); return;
      case "talkScroll": dialog.scroll(action.by); return;
      case "talkBack": dialog.back(); return;
      case "talkWiden": dialog.widen(); return;
      case "themeCancel": themePicker.cancel(); return;
      case "themeKeep": themePicker.keep(); return;
      case "themeMove": themePicker.move(action.to); return;
      case "gotoClose": case "gotoGo": case "gotoMove": case "gotoPage": case "gotoHome": case "gotoEnd": case "gotoClear": case "gotoErase": case "gotoType": case "gotoKind": gotoPicker.key(action); return;
      case "summaryClose": summary.close(); update(); return;
      case "reviewMove": reviewCursor = Math.max(0, reviewCursor + action.by); summary.content.content = summaryContent(); update(); return;
      case "decide": decideOn(action.verdict); return;
      // Read before deciding: the import that makes the dependency, at its line.
      case "reviewRead": { const example = reviewItems(diff, decisions)[reviewCursor]?.example; if (example) openFile(example.from, example.line, `Returned from ${example.from}:${example.line}`); return; }
      case "helpClose": help.close(); return;
      case "helpSwap": vimTraverses = !vimTraverses; showHelp(); return;
      case "replayExit": endReplay(); return;
      case "replayStep": if (play) replayGo(play.index + action.by); return;
      case "replayHome": replayGo(0); return;
      case "replayEnd": if (play) replayGo(play.data.steps.length - 1); return;
      case "replayTurn": {
        if (!play) return;
        const turns = play.data.turns, turn = replayTurn(), last = play.data.steps.length - 1;
        replayGo(action.by > 0 ? turns[turn + 1] ?? last : play.index > (turns[turn] ?? 0) ? turns[turn] ?? 0 : turns[turn - 1] ?? 0); return;
      }
      case "replayToggle":
        if (!play) return;
        if (!play.playing && play.index >= play.data.steps.length - 1) showStep(play.data.turns.at(-1) ?? 0);
        play.playing = !play.playing; play.next = Date.now() + 1000 / play.speed; update(); return;
      case "replaySpeed": if (play) { play.speed = play.speed === 1 ? 2 : play.speed === 2 ? 4 : 1; update(); } return;
      case "focus": focusOn(action.section); return;
      case "sectionLeave": state.focusSection = undefined; update(); return;
      case "sectionTab": {
        // From the diagram `tab` enters the first card (`shift-tab` the last); past either end of the cards it leaves to the diagram.
        const shown = shownSections(), at = key_ ? shown.indexOf(key_) + action.by : action.by > 0 ? 0 : shown.length - 1;
        const next = shown[at];
        if (!next || at < 0) { state.focusSection = undefined; update(); return; }
        if (!inspector.visible) inspectorPreference = "open";
        state.focusSection = next; sections[next].open = true; scrollToSection = next;
        update(); return;
      }
      case "sectionFold": sections[key_!].open = !sections[key_!].open; touched.add(key_!); update(); return;
      case "sectionMove": {
        if (key_ === "activity") { sections.activity.content.scrollBy(action.by * 2); return; }
        if (key_ === "steps") { flowMode.goTo(flowMode.step + action.by); return; }
        const items = key_ === "connections" ? connectionItems.length : key_ === "files" ? selectedPaths().length : key_ === "flows" ? flowItems.length : 0;
        if (!items) return;
        if (key_ === "files") state.fileCursor = (state.fileCursor + action.by + items) % items; else state.cursor[key_!] = (state.cursor[key_!] + action.by + items) % items;
        scrollToSection = undefined; update(); return;
      }
      case "sectionEnter":
        if (key_ === "connections") {
          const target = diagram.nodes.find(node => String(node.id) === connectionItems[state.cursor.connections]);
          if (target) { message = ""; selectNode(target, true); }
        } else if (key_ === "files") {
          const path = selectedPaths()[state.fileCursor];
          if (path) openAtChange(path);
        } else if (key_ === "steps") flowMode.goTo(flowMode.step);
        else if (key_ === "flows") {
          const entry = flowItems[state.cursor.flows];
          if (entry) { state.focusSection = undefined; flowMode.enter(entry.flow, entry.steps[0]); }
        }
        return;
      // The step reader is on the node face: reading a flow turns the column to it (the talk is kept; `i` goes back).
      case "cycleFlow": if (dialog.showing) { dialog.flip(); inspectorPreference = "open"; } flowMode.cycle(); return;
      case "flowStep": flowMode.goTo(flowMode.step + action.by); return;
      case "exitFlow": flowMode.exit(); return;
      case "search": camera.animating = false; gotoPicker.begin("all"); return;
      case "back": if (!goBack()) { message = "No previous view"; update(); } return;
      // Enter goes into a box: into its children when this view draws them (a group, or the frame the view is about), else into the view it opens.
      // Going into a group is a visit too, so back first reselects it in this view and only then leaves it. `o` opens the view a box links to even
      // when its children are drawn here.
      case "open": {
        const child = diagram.nodes.find(node => node.id === state.selected?.children[0]);
        if (child) { remember(state, visit()); selectNode(child, true); }
        else openLink();
        return;
      }
      case "openView": openLink(); return;
      // `b` and backspace are one stack: backspace steps back too, and only with nowhere to go back to goes up, to the box that holds the selection
      // in this view, else to the view whose box opens this one.
      case "parent": {
        if (goBack()) return;
        const holder = diagram.nodes.find(node => node.id === state.selected?.parent);
        if (holder) { selectNode(holder, true); return; }
        const above = [...diagrams].find(([id, other]) => id !== String(diagram.id) && other.nodes.some(node => String(node.navigateTo ?? "") === String(diagram.id)));
        if (!above) { message = "No previous view"; update(); return; }
        const opener = above[1].nodes.find(node => String(node.navigateTo ?? "") === String(diagram.id))!;
        camera.animating = false; state.pendingVisit = { diagram: getDiagram(above[0]), select: String(opener.modelRef ?? opener.id) };
        return;
      }
      case "views": gotoPicker.begin("views"); return;
      // `B`: this view and selection in the browser page's window (src/web/launch.ts), one per workspace; the footer gives its one line.
      case "browser": {
        if (process.env.PATHLIGHT_SEE) { message = "B opens the browser from a viewer you run, not from pathlight see"; update(); return; }
        const at = { workspace: view.workspace, view: String(diagram.id), title: String(diagram.title ?? diagram.id), project: view.project, select: state.selected ? String(state.selected.id) : undefined, activity: binding };
        message = "Opening the browser…"; update();
        runTask(Effect.gen(function* () {
          const { launchWeb } = yield* io("Native.launch", () => import("./web/launch"));
          const said = yield* launchWeb(at);
          message = said.replace(/\.$/, "");
        }).pipe(Effect.catch(error => Effect.sync(() => { message = error.message; })), Effect.ensuring(Effect.sync(() => update()))));
        return;
      }
      case "themes": themePicker.begin(); return;
      case "ask": dialog.ask(); return;
      case "map": dialog.map(); return;
      case "trace": dialog.trace(); return;
      case "name": dialog.beginName(); return;
      case "session": summary.foot.content = new StyledText(borderHints(hints.close)); summary.open(56, 8); summary.content.content = summaryContent(); update(); return;
      case "replay": beginReplay(); return;
      case "work": {
        const work = newestWork();
        // Going to the work is asking to watch it, so follow turns on with the jump (`a` stops it); a viewer with no session has nothing to follow.
        const startFollow = () => { if (binding || following) { followCamera = true; followPaused = false; focusedCall = ""; followSince = Date.now(); } };
        // Follow's camera rule: a fitted view stays fitted, a panned one moves only to bring the box on screen.
        if (work && "node" in work) { message = ""; followSelecting = true; try { selectNode(work.node, false); camera.ensureVisible(work.node); } finally { followSelecting = false; } startFollow(); followedTitle = work.node.title; update(); }
        else if (work) {
          remember(state, visit());
          camera.animating = false; startFollow(); followedTitle = elementTitle(work.element); wentTo = { call: work.call, element: work.element }; state.pendingVisit = { diagram: getDiagram(work.view), select: work.element, notice: "" }; update();
        } else { message = binding || following ? "No recent activity maps to a node" : "Camera jump needs a bound session"; update(); }
        return;
      }
      case "swap": vimTraverses = !vimTraverses; message = vimTraverses ? "hjkl select boxes, arrows pan" : "Arrows select boxes, hjkl pan"; update(); return;
      case "listMove": {
        const index = diagram.nodes.findIndex(node => node.id === state.selected?.id), count = diagram.nodes.length;
        selectNode(diagram.nodes[(index + action.by + count) % count], false); return;
      }
      case "traverse": traverse(action.direction); return;
      case "endFiles": endFiles(); break;
      case "fileMove": {
        const paths = selectedPaths(), step = action.page ? Math.max(1, sections.files.content.viewport.height - 1) : 1;
        if (paths.length) state.fileCursor = (state.fileCursor + action.by * step % paths.length + paths.length) % paths.length;
        clickedFile = -1; break;
      }
      case "refreshFiles":
        if (!refreshing) {
          refreshing = true; message = "Refreshing files...";
          runTask(nodeFiles(view.workspace, mapped).pipe(Effect.tap(next => Effect.sync(() => {
            files = next; fileError = ""; state.fileCursor = 0; message = "Files refreshed"; update();
          })), Effect.catch(error => Effect.sync(() => { message = error.message; update(); })),
          Effect.ensuring(Effect.sync(() => { refreshing = false; }))));
        }
        break;
      case "fileOpen": { const path = selectedPaths()[state.fileCursor]; if (path) openAtChange(path); break; }
      case "help": showHelp(); break;
      // With a talk, `i` flips the column between its faces; otherwise it shows or hides the inspector.
      // On a narrow terminal the node face is an overlay that starts hidden: flipping to it shows it.
      case "inspector": if (dialog.exists) { dialog.flip(); if (!dialog.showing) inspectorPreference = "open"; } else inspectorPreference = inspector.visible ? "closed" : "open"; break;
      case "scrollInspector": {
        // The focused card scrolls; with none focused, the first open card that overflows does.
        const card = key_ ? sections[key_].content : sectionOrder.map(name => sections[name].content).find(box => box.visible && box.scrollHeight > box.viewport.height);
        (card ?? inspectorScroll).scrollBy(action.by * 5); break;
      }
      case "subagents":
        showSubagents = !showSubagents;
        message = showSubagents ? "Subagent calls shown" : "Subagent calls hidden";
        if (replay) showStep(replay.index); else { events = visibleEvents(allEvents); indexEvents(); }
        break;
      case "follow":
        if (followCamera && followPaused) { followPaused = false; message = "Following the work (a to stop)"; }
        else { followCamera = !followCamera; followPaused = false; message = followCamera ? (binding || following ? "Following the work (a to stop)" : "Follow needs a bound session") : "Follow off"; }
        focusedCall = ""; followSince = Date.now();
        if (followCamera) followActivity();
        break;
      case "files": {
        const call = flowMode.active?.steps[flowMode.step]?.call;
        // In a flow, the step's function is what there is to read: open it where the file declares it now, not where it was when the flow was written.
        if (call) runTask(io("Native.readCall", () => readFile(join(view.workspace, call.file), "utf8")).pipe(
          Effect.flatMap(source => declarationsFor(call.file).pipe(Effect.map(frontEnd => frontEnd.declarationLine(source, call.name)))),
          Effect.catch(() => Effect.succeed(undefined)),
          Effect.tap(line => Effect.sync(() => openFile(call.file, line, line ? `Returned from ${call.name}` : `${call.name} is no longer declared in ${call.file}; opened it at the top`)))));
        else beginFiles();
        break;
      }
      case "zoom": camera.autoFit = false; pauseFollow(); glide(() => { camera.scale = action.by > 0 ? Math.max(2, camera.scale / 1.25) : Math.min(128, camera.scale * 1.25); }); break;
      case "pan": {
        camera.autoFit = false; pauseFollow();
        const direction = action.direction;
        glide(() => {
          if (direction === "left") camera.centerX -= camera.scale * 6; else if (direction === "right") camera.centerX += camera.scale * 6;
          else if (direction === "down") camera.centerY += camera.scale * 3 / camera.cellAspect(); else camera.centerY -= camera.scale * 3 / camera.cellAspect();
        });
        break;
      }
      case "fit": camera.autoFit = true; glide(fit); break;
      case "actualSize": camera.autoFit = false; pauseFollow(); glide(() => { camera.scale = 16; }); break;
      case "centre": { const selected = state.selected; if (selected) { camera.autoFit = false; glide(() => { camera.centerX = selected.x + selected.width / 2; camera.centerY = selected.y + selected.height / 2; }); } break; }
      case "idle": case "pass": break;
    }
    update();
  };
  renderer.keyInput.on("keypress", key => {
    if (editorActive) return;
    if (pointMark !== undefined) { pointMark = undefined; update(); }
    const layer = state.pendingVisit ? "visit" : dialog.naming ? "ask" : picker.visible ? "picker" : goto.visible ? "goto" : summary.visible ? "summary" : help.visible ? "help" : dialog.focus !== "none" ? "talk" : "main";
    const action = keyAction(key, { layer, talk: { showing: dialog.showing, fresh: dialog.fresh }, askKinds: dialog.asking, takes: dialog.takes, replay: Boolean(replay), fileMode, focusSection: state.focusSection, flow: Boolean(flowMode.active), listMode, cards: numberedCards(shownSections()), vim: vimTraverses, pane: Boolean(host),
      overlay: mounted === "overlay" && inspector.visible && !dialog.showing });
    if (!action) return;
    if (layer === "main") tier = Math.max(tier, tierOf(action) ?? 1) as Tier;
    if (action.type !== "pass") key.preventDefault();
    perform(action);
  });
  let lastInspectorKey = "";
  renderer.on("frame", () => {
    if (!initialFit && painted && revealProgress() >= 1) displayed.resolve();
    if (scrollToSection) { const target = scrollToSection; scrollToSection = undefined; inspectorScroll.scrollChildIntoView(`section-${target}`); }
    const inspectorKey = `${inspectorScroll.viewport.height}/${inspector.width}`;
    if (inspectorKey !== lastInspectorKey) { lastInspectorKey = inspectorKey; update(); }
  });
  renderer.setFrameCallback(async deltaMs => {
    if (editorActive || closing) return;
    try {
    if (state.pendingReload) {
      const next = state.pendingReload; state.pendingReload = undefined;
      const raw = next.diagrams.get(String(diagram.id)), target = raw && shape(raw);
      if (!target?.nodes.length) { message = `View '${diagram.id}' is gone or empty in the new model; showing the previous version`; }
      else {
        const before = new Set(diagram.nodes.map(node => String(node.id)));
        // Every element some view drew before the reload, so a box new to the model that another view draws can be told from one that was always there.
        const drawnBefore = new Set([...diagrams.values()].flatMap(entry => entry.nodes.map(node => String(node.modelRef ?? ""))));
        const keep = state.selected ? String(state.selected.id) : undefined;
        for (const entry of nodeObjects) { viewport.remove(entry.box); entry.box.destroyRecursively(); }
        diagrams = next.diagrams; mapped = next.config; config = withFrames(next.config, next.frames); files = next.files; fileError = next.fileError; typesOnly = next.typesOnly; deployed = next.deployed; frames = next.frames; scanned = undefined;
        forgetGone(state, id => Boolean(diagrams.get(id)?.nodes.length));
        rules = config?.mappings.map(rule => ({ ...rule, match: new Bun.Glob(rule.glob) })) ?? [];
        diagram = target;
        nodeObjects = mountNodes(); routes = computeRoutes(); gapFor = "";
        state.selected = diagram.nodes.find(node => String(node.id) === keep) ?? diagram.nodes[0];
        state.fileCursor = Math.min(state.fileCursor, Math.max(0, selectedPaths().length - 1));
        indexEvents();
        const addedNodes = diagram.nodes.filter(node => !before.has(String(node.id)));
        const removed = [...before].filter(id => !diagram.nodes.some(node => String(node.id) === id));
        // What the model's change did to this view is the agent's news, on header line 2 for six seconds; the footer only answers the person's keys,
        // so a journey that was just drawn (their `d`) still says so there.
        if (next.notice) message = next.notice;
        const now = Date.now();
        for (const node of addedNodes) grown.set(String(node.id), now);
        const elsewhere = newElsewhere(diagrams, diagram, drawnBefore);
        const chunks = reloadNews(addedNodes.map(node => node.title), removed.map(id => id.split(".").at(-1) ?? id), elsewhere);
        reloaded = chunks ? { chunks, until: now + 6000 } : undefined;
        if (chunks) setTimeout(() => { if (!closing) update(); }, 6000);
        // With follow on, the camera goes to the first new box; nothing is selected. With follow off the camera stays where the person put it.
        // A box only another view draws takes follow there (with a Back entry, as follow does for work), unless a dialog is open.
        const follows = (binding || following) && followCamera && !followPaused;
        if (addedNodes[0] && follows) camera.reveal(addedNodes[0]);
        else if (elsewhere[0] && follows && !(help.visible || summary.visible || goto.visible || picker.visible || dialog.naming)) {
          const box = elsewhere[0];
          remember(state, visit());
          camera.animating = false; followedTitle = box.title;
          state.pendingVisit = { diagram: getDiagram(box.viewId), reveal: box.element, notice: next.notice };
        }
      }
      update();
    }
    if (state.pendingVisit) {
      const next = state.pendingVisit; state.pendingVisit = undefined;
      for (const entry of nodeObjects) { viewport.remove(entry.box); entry.box.destroyRecursively(); }
      diagram = next.diagram;
      nodeObjects = mountNodes(); routes = computeRoutes(); gapFor = "";
      state.selected = firstNode(diagram); state.fileCursor = 0; resetInspectorScroll(); message = next.notice ?? "";
      initialFit = false; camera.animating = false;
      if (next.restore) restore(next.restore);
      else { camera.autoFit = true; fit(); camera.settle(); }
      if (next.select) state.selected = nodeForElement(next.select) ?? state.selected;
      // A box a reload added that only this view draws: it draws itself in and is brought on screen; the selection stays the view's own.
      const shown = next.reveal ? nodeForElement(next.reveal) : undefined;
      if (shown) { grown.set(String(shown.id), Date.now()); camera.ensureVisible(shown); }
      if (next.file) showFile(next.file);
      const reading = next.flow, flow = reading && flowMode.flows.find(item => item.type === reading.type && item.id === reading.id);
      if (reading && flow) {
        followSelecting = Boolean(reading.pointed);
        try { flowMode.enter(flow, reading.step); } finally { followSelecting = false; }
        if (reading.pointed) pointMark = String(state.selected?.modelRef ?? "");
        message = next.notice ?? "";
      }
      update();
    }
    layout();
    if (redrawAfterResize) { dirty = true; redrawAfterResize = false; }
    if (previousWidth !== viewport.width || previousHeight !== viewport.height) {
      stableLayoutFrames = 0;
      previousWidth = viewport.width; previousHeight = viewport.height;
      canvas.width = Math.max(1, viewport.width); canvas.height = Math.max(1, viewport.height);
      redrawAfterResize = true;
      if (camera.autoFit && !initialFit) { const before = camera.placement(); fit(); camera.animateTo(); camera.centerX = before.x; camera.centerY = before.y; camera.scale = before.scale; }
      update();
    } else if (initialFit && viewport.width > 1 && viewport.height > 1 && ++stableLayoutFrames >= 2) {
      initialFit = false; revealStart = Date.now();
      fit(); camera.settle();
      update();
    }
    if (camera.step(deltaMs)) update();
    if (revealProgress() < 1 || revealStart !== undefined) { update(); if (revealProgress() >= 1) revealStart = undefined; }
    if (grown.size) { update(); for (const id of grown.keys()) if (grownProgress(id) >= 1) grown.delete(id); }
    if (!dirty) return;
    dirty = false;
    canvas.frameBuffer.clear(RGBA.fromHex(palette.background));
    paintGrid();
    drawing = (async () => {
      const bg = RGBA.fromHex(palette.background);
      const drawn = easeOut(revealProgress()) * 1.05;
      const isCovered = (x: number, y: number) => nodeObjects.some(({ node, rect }) => {
        const left = rect.x, top = rect.y, right = rect.x + rect.width - 1, bottom = rect.y + rect.height - 1;
        return x >= left && x <= right && y >= top && y <= bottom && (!node.children.length || x === left || x === right || y === top || y === bottom);
      });
      const drawnCards = new Map(nodeObjects.map(({ node, rect }) => [String(node.id), rect]));
      for (const cell of rasterize([...routes, ...gaps], point => camera.projected(point.x, point.y), isCovered, state.selected ? String(state.selected.id) : undefined, edgeMarks(diff, diagram.nodes, diagram.edges, flowPath), id => drawnCards.get(id))) {
        // A connector stops a cell short of the inspector's divider, so it never reads as a line into the panel.
        if (cell.t > drawn || cell.x < 0 || cell.y < 0 || cell.x >= viewport.width - 1 || cell.y >= viewport.height) continue;
        canvas.frameBuffer.setCell(cell.x, cell.y, cell.glyph, RGBA.fromHex(toneColor(cell.tone)), bg);
      }
    })();
    await drawing;
    painted = true;
    canvas.requestRender();
    } catch (error) { renderError = error; stop(); }
  });
  // Live reload: the model, its layout and the activity mapping are re-read when their files change, keeping camera and selection.
  const reloadWorld = Effect.suspend(() => loadWorld(view, { watching: Boolean(binding || following), reload: true })).pipe(Effect.flatMap(next => Effect.sync(() => {
    state.pendingReload = { ...next, notice: "" };
    renderer.requestRender();
    loadFlows();
  })));
  let reloading = false, again = false, reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const triggerReload = () => {
    if (closing) return;
    if (reloading) { again = true; return; }
    reloading = true;
    runTask(reloadWorld.pipe(
      Effect.catch(error => Effect.sync(() => { message = error.message; if (!editorActive) update(); })),
      Effect.ensuring(Effect.sync(() => { reloading = false; if (again) { again = false; scheduleReload(); } }))));
  };
  const scheduleReload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(triggerReload, 500); };
  const relevant = (name: string) => !/(^|\/)(node_modules|\.git|\.cache)(\/|$)/.test(name)
    && /\.(c4|likec4)$|(^|\/)(likec4\.config\.(json|js|ts)|\.likec4rc|pathlight\.activity\.json)$/.test(name);
  yield* Effect.acquireRelease(Effect.try({ try: () => watch(view.workspace, { recursive: true }, (_event, name) => { if (name && relevant(String(name))) scheduleReload(); }), catch: cause => failure("Native.watch", cause) }).pipe(
    Effect.catch(() => Effect.sync(() => { message = "Live reload unavailable: the model will not update until the viewer is reopened"; return undefined; }))),
    watcher => Effect.sync(() => { clearTimeout(reloadTimer); watcher?.close(); }));
  yield* Effect.gen(function* () {
    const { stale: next, diff: nextDiff, decisions: nextDecisions, plan: nextPlan, drafted: isDraft, words: nextWords } = yield* readChecks(view.workspace, binding);
    drafted = isDraft;
    if (JSON.stringify([...nextWords]) !== JSON.stringify([...words])) { words = nextWords; dirty = true; if (!editorActive) update(); }
    if (next?.time !== stale?.time && stale !== undefined) loadFlows();
    if (JSON.stringify(next) !== JSON.stringify(stale) || JSON.stringify(nextDiff) !== JSON.stringify(diff) || JSON.stringify(nextPlan) !== JSON.stringify(plan) || JSON.stringify(nextDecisions) !== JSON.stringify(decisions)) {
      stale = next; diff = nextDiff; plan = nextPlan; decisions = nextDecisions; dirty = true;
      yield* settleReview.pipe(Effect.catch(error => Effect.sync(() => { message = error.message; })));
      if (summary.visible) summary.content.content = summaryContent();
      if (!editorActive) update();
    }
  }).pipe(Effect.repeat(Schedule.spaced("3 seconds")), Effect.forkScoped);
  // The pointer is read on its own, more often than the checks, so a walk-through step moves the diagram when it is said. Each pointer is acted on
  // once: the element is selected (in the view it names, else here, else in a view that draws it) and marked; nothing after that follows the agent.
  // While a modal is open or the talk's field has the keys it is let go, as a reply is.
  yield* Effect.gen(function* () {
    const point = yield* readPoint(view.workspace);
    if (!point) { if (pointMark !== undefined) { pointMark = undefined; update(); } return; }
    if (point.at <= pointSeen || state.pendingVisit || state.pendingReload || editorActive) return;
    pointSeen = point.at;
    if (help.visible || summary.visible || goto.visible || picker.visible || dialog.naming || dialog.focus !== "none") return;
    if (point.journey) {
      // A journey written a moment ago may not have been read yet: read the flows, then act on it.
      if (flowMode.flows.some(item => item.type === "journey" && item.id === point.journey)) pointAtStep(point); else { pointWaiting = point; loadFlows(); }
      return;
    }
    // A pointer without a journey leaves the journey the last pointer turned on.
    if (pointFlow && flowMode.active) flowMode.exit();
    const here = point.view === undefined || point.view === String(diagram.id) ? nodeForElement(point.element) : undefined;
    if (here) {
      pointMark = point.element; followSelecting = true;
      try { message = ""; selectNode(here, true); } finally { followSelecting = false; }
      return;
    }
    const elsewhere = point.view && diagrams.get(point.view)?.nodes.length ? [point.view, diagrams.get(point.view)!] as const : viewHaving(point.element);
    if (!elsewhere) { message = `The agent pointed at ${point.element}, which no view draws`; update(); return; }
    remember(state, visit());
    pointMark = point.element; camera.animating = false;
    state.pendingVisit = { diagram: getDiagram(elsewhere[0]), select: point.element };
  }).pipe(Effect.catch(() => Effect.void), Effect.repeat(Schedule.spaced("500 millis")), Effect.forkScoped);
  if (binding || following) yield* Effect.gen(function* () {
    if (replay) {
      if (replay.playing && Date.now() >= replay.next) {
        replay.next = Date.now() + 1000 / replay.speed;
        if (replay.index >= replay.data.steps.length - 1) { replay.playing = false; update(); } else showStep(replay.index + 1);
      }
      return;
    }
    if (following) binding = (yield* latestBinding(view.workspace)) ?? binding;
    allEvents = binding ? yield* readActivity(view.workspace, binding) : [];
    events = visibleEvents(allEvents);
    const wasOpen = turnOpen;
    turnOpen = binding ? (yield* readSession(view.workspace, binding))?.ended === null : false;
    if (turnOpen && !wasOpen) wentTo = undefined;
    const signature = `${binding?.session}/${turnOpen}/${events.map(event => `${event.call}${event.phase}`).join()}`;
    const changed = signature !== lastSignature;
    lastSignature = signature;
    indexEvents(); noteCalls(); followActivity();
    // Idle polls only refresh ages and tints every couple of seconds; a running call keeps the spinner moving.
    const flashing = anyFlash();
    if (changed || events.some(isActive) || flashing || wasFlashing || Date.now() - lastPaint > 2000) { wasFlashing = flashing; activityError = ""; lastPaint = Date.now(); if (!editorActive) update(); }
  }).pipe(Effect.catch(() => Effect.sync(() => { if (!activityError) message = "Activity unavailable: the journal could not be read"; activityError = "Activity unavailable"; if (!editorActive) update(); })),
    Effect.repeat(Schedule.spaced("250 millis")), Effect.forkScoped);
  // The talk's conversation, once a talk has been opened in this run: the bound session's pointer, then whatever its file gained since the last read.
  // Nothing of it is written anywhere; a reply never moves the camera, the selection or the column (on the node face it only says `replied`).
  let talked = false, reader: ReturnType<typeof createConversationReader> | undefined, readerFor = "", heard = "";
  yield* Effect.gen(function* () {
    talked ||= dialog.exists;
    if (!talked || !binding || replay) return;
    const next = yield* readSession(view.workspace, binding);
    const moved = JSON.stringify(next) !== JSON.stringify(pointer);
    pointer = next;
    const source = next?.transcript ? `${next.source}/${next.session}/${next.transcript}` : "";
    if (source !== readerFor) { readerFor = source; reader = next?.transcript ? createConversationReader(next) : undefined; }
    const read = reader ? yield* reader.poll().pipe(Effect.map(messages => ({ messages, error: false })), Effect.catch(() => Effect.succeed({ messages: [] as Message[], error: true })))
      : { messages: [] as Message[], error: false };
    const last = read.messages.at(-1), now = `${source}/${read.messages.length}/${last?.id}/${last?.text.length}/${read.error}`;
    if (now !== heard) {
      if (heard && last?.role === "agent") dialog.noteReply();
      heard = now; conversation = read;
      if (!editorActive) update();
    } else if ((moved || dialog.showing && talkState() === "working") && !editorActive) update();
  }).pipe(Effect.catch(() => Effect.void), Effect.repeat(Schedule.spaced("250 millis")), Effect.forkScoped);
  renderer.start(); update();
  const ready = yield* io("Native.firstFrame", () => Promise.race([displayed.promise.then(() => true), stopped.promise.then(() => false), renderer.closed.then(() => false)]));
  if (ready && options.ready) yield* writeReady(options.ready, { ready: true });
  if (ready) host?.ready?.(renderer);
  // Flows are read after the first frame, so opening a view never waits for them.
  if (ready) loadFlows();
  if (ready) yield* io("Native.wait", () => Promise.race([stopped.promise, renderer.closed]));
  if (renderError !== undefined) return yield* Effect.fail(failure("Native.render", renderError));
}, Effect.scoped);

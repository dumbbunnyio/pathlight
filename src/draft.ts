import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, join, posix, resolve } from "node:path";
import { Effect, Schema } from "effect";
import { failure, io, json } from "./effects";
import { configFile, home, homeOf, mappingFile, modelFile, overlayFile } from "./layout";
import { run } from "./process";
import { isUnscannedSource, languageOf, listFiles, scanWorkspace, type Scan } from "./scan";
import { scannedLanguages } from "./languages";
import { namesWhereItRuns, programsOf, readInfra, resourcesOf, targetsOf, withInfra, type DockerFacts, type Found, type InfraFile, type Program, type Resource, type Target } from "./resources";
import { declaredStartsOf } from "./starts";
import { carriesCode, hows, stronger, type How } from "./uses";

/**
 * A first picture of a codebase made from facts alone, with no model in the loop: packages become boxes, the top-level folders
 * inside a package become components, and a relationship exists wherever files in one component import files in another. The same
 * commit always gives the same text. Names are the code's own names; nothing here is a claim about intent, so judgement
 * (better names, merged or split components) belongs in a separate layer on top.
 *
 * Folders with only a few files and loose files at the top of a package are nested in two visible collections instead of being
 * merged into a neighbour: merging would say a small module is part of whatever imports it most, which is rarely true.
 */

export interface DraftComponent {
  readonly id: string; readonly title: string; readonly files: readonly string[]; readonly globs: readonly string[];
  /** What the code is, not what it is called: stays the same when the id changes (a folder crossing three files moves between collections). The overlay is keyed by it. */
  readonly key: string; readonly note?: string;
  /** The collection this component sits in, when it is not a top-level component of its package. */
  readonly group?: string;
  /** The opened folder this component sits in (directly, or in one of its collections), when it is not in its package's own top level. */
  readonly folder?: string;
  /** A folder the agent declared before it has files (the overlay's `planned`): drawn dashed, with its glob and in the mapping's `planned`. */
  readonly planned?: true;
  /** A program the infrastructure runs (Phase R2), drawn as a `container`: its workload kind and image. */
  readonly program?: { readonly kind: string; readonly image?: string; /** The chart folder or compose file that holds it. */ readonly source: string };
}
export interface DraftGroup { readonly id: string; readonly key: string; readonly note?: string; readonly title: string; readonly package: string; readonly kind: "small" | "loose" | "image"; /** The opened folder it sits in. */ readonly folder?: string }
/**
 * A folder drawn the way a package is: a box with its own children. The draft opens a folder that holds more than half of the read files of what holds it
 * (and has subfolders), and a `split` in the overlay opens one by hand. `parent` is the opened folder it sits in; none means its package's top level.
 */
export interface DraftFolder { readonly id: string; readonly key: string; readonly note?: string; readonly title: string; readonly package: string; readonly directory: string; readonly parent?: string; /** Opened by the rule, not by a `split`. */ readonly opened: boolean }
export interface DraftPackage {
  readonly id: string; readonly key: string; readonly note?: string; readonly title: string; /** The package.json name in full (the title drops a scope when that leaves the names unique). */ readonly name: string; readonly directory: string;
  /** Every component of the package, at whatever depth; `group` and `folder` say where each sits. */
  readonly components: readonly DraftComponent[]; readonly groups: readonly DraftGroup[]; readonly folders: readonly DraftFolder[];
  /** A Helm chart or a compose file whose programs are its components (Phase R2), not a code package. */
  readonly runs?: "chart" | "compose";
}
/** A resource the code talks to (src/resources.ts), drawn at the top level with `element` as its id. */
export interface DraftResource extends Resource { readonly element: string; readonly note?: string }
/** A resource a target runs (Phase 7): an instance of the resource's element. `title` only when the target runs that resource more than once. */
export interface DraftInstance { readonly id: string; readonly name: string; readonly element: string; readonly by: string; readonly title?: string }
/** Where something runs: a compose file, a chart or a Terraform folder, as a frame of the "Where it runs" view. `key` is `runs:<path>`. */
export interface DraftTarget {
  readonly id: string; readonly key: string; readonly note?: string; readonly title: string; readonly path: string; readonly format: Target["format"];
  readonly instances: readonly DraftInstance[]; readonly services: readonly DraftService[];
}
/**
 * A service of a target that is not a resource (Phase 7, decision 3). Tied, `elements` are the code boxes it runs and `by` the line that says so: one
 * card when it is one box, a frame of cards when several. Untied, it is a plain box with its image and arrows to the instances it uses in the same
 * frame (`uses`, by instance id); `folded` when the frame holds more than `viewCap` boxes and the plain ones are one box that lists them. `key` is
 * `runs:<path>#<service>`.
 */
export interface DraftService {
  readonly id: string; readonly key: string; readonly note?: string; readonly title: string; readonly name: string; readonly elements: readonly string[]; readonly by: string;
  readonly image?: string; readonly uses?: readonly { readonly to: string; readonly by: string }[]; readonly folded?: true;
  /** Tied to the whole of a flat draft (every top-level box): drawn as one closed card, which the viewers light by work in any of them. */
  readonly whole?: true;
}
export interface Draft {
  /** The frames of "Where it runs", none when no file runs a resource on the map or the infrastructure is drawn as programs. */
  readonly targets: readonly DraftTarget[];
  readonly packages: readonly DraftPackage[];
  /** What the code talks to that is not code, and which components use each (by the files that import its packages). */
  readonly resources: readonly DraftResource[];
  readonly uses: readonly { readonly from: string; readonly to: string; readonly files: number; readonly packages: readonly string[] }[];
  /** True when the workspace is one package: components are then the top level. */
  readonly flat: boolean;
  /**
   * The arrows: imports that carry code from one component to another (`src/uses.ts`). `imports` counts those; `words` is what the code uses there
   * (`calls createDocument, presentDocument`), when it fits; `title` is a person's or the namer's pinned title.
   */
  readonly relationships: readonly { readonly from: string; readonly to: string; readonly imports: number; readonly title?: string; readonly words?: string }[];
  /** Pairs whose every import only names types: written to the model tagged `#types`, left out of every view, listed in Connects as `types only`. */
  readonly typesOnly: readonly { readonly from: string; readonly to: string; readonly imports: number; readonly title?: string }[];
  /** Overlay entries that contradict the code (a merge of folders that are gone, a pinned arrow no import supports): skipped, never drawn. */
  readonly problems: readonly string[];
  readonly ignore: readonly string[];
  readonly ignored: number;
  /** The resources the overview has no room for, drawn there as one box (`foldResources`); none while the overview fits. */
  readonly fold?: DraftFold;
}
/**
 * Past `crowdedAbove` boxes in the overview, the resources fewest boxes use are one collection there, `members` by resource id; each keeps its own box
 * inside it, so its id is `<fold>.<element>`. `key` is `resources:more`, so an overlay can name it.
 */
export interface DraftFold { readonly id: string; readonly key: string; readonly title: string; readonly note?: string; readonly members: readonly string[] }

/** The name of the placeholder that stands for a planned folder's files until it has some (never written to disk). */
export const plannedPlaceholder = ".pathlight-planned";
/** Whether a folder holds a file the picture keeps (a test alone does not build a planned box). */
export const hasFilesIn = (paths: readonly string[], folder: string) => paths.some(path => path.startsWith(`${folder}/`) && !outside.some(item => item.pattern.test(path)));
/** Folders with fewer files than this go into the package's "small folders" collection (when there are several). */
export const smallFolder = 3;
/** A package with more loose files than this lists each one in a "loose files" collection; fewer stay one component. */
export const looseFiles = 3;

/** Folders and files that are deliberately outside an architecture picture. Only those that exist are listed. */
const outside = [
  { glob: "**/test/**", pattern: /(^|\/)test\// }, { glob: "**/tests/**", pattern: /(^|\/)tests\// }, { glob: "**/__tests__/**", pattern: /(^|\/)__tests__\// },
  { glob: "**/*.test.*", pattern: /\.test\.[^/]+$/ }, { glob: "**/*.spec.*", pattern: /\.spec\.[^/]+$/ },
  // Other languages' conventions, for the unread files drawn beside the code the scan reads.
  { glob: "**/*_test.go", pattern: /_test\.go$/ }, { glob: "**/test_*.py", pattern: /(^|\/)test_[^/]+\.py$/ }, { glob: "**/*_test.py", pattern: /_test\.py$/ },
];

/**
 * Every keyword in LikeC4's grammar (version 1.60.0), and the two names it reserves beyond them (`this`, `it`: "Reserved word", measured; `this` is
 * the usual name of a Terraform block). A folder, service or block named like one gets a trailing underscore so the model still compiles;
 * tests/draft.test.ts compares this list with the installed grammar, so an upgrade that adds a keyword fails loudly.
 */
export const likec4Keywords = [
  "BottomTop", "LeftRight", "RightLeft", "TopBottom", "agent", "alt", "amber", "and", "auto", "autoLayout", "blue", "border", "bottom", "break",
  "browser", "bucket", "catch", "color", "component", "crow", "cylinder", "dashed", "deployment", "deploymentNode", "description", "diagram",
  "diamond", "document", "dot", "dotted", "dynamic", "dynamicPredicateGroup", "element", "else", "exclude", "extend", "extends", "finally", "fixed",
  "from", "global", "gray", "green", "group", "head", "icon", "iconColor", "iconPosition", "iconSize", "icons", "if", "import", "include",
  "includeAncestors", "indigo", "instance", "instanceOf", "is", "it", "kind", "large", "left", "lg", "likec4lib", "line", "link", "loop", "max", "md",
  "medium", "metadata", "min", "mobile", "model", "multiple", "muted", "navigateTo", "node", "none", "normal", "not", "notation", "notes",
  "odiamond", "odot", "of", "onormal", "opacity", "open", "opt", "or", "order", "ortho", "padding", "par", "parallel", "person", "predicate",
  "predicateGroup", "primary", "queue", "rank", "rectangle", "red", "relationship", "rgb", "rgba", "right", "routing", "same", "secondary",
  "sequence", "shape", "sink", "size", "sizing", "sky", "slate", "sm", "small", "solid", "source", "specification", "spline", "storage", "style",
  "styleGroup", "summary", "tag", "tail", "target", "technology", "textSize", "this", "title", "top", "try", "variant", "vee", "view", "views", "when",
  "where", "with", "xl", "xlarge", "xs", "xsmall"
] as const;
const reserved = new Set(likec4Keywords.map(word => word.toLowerCase()));

const slug = (text: string) => {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";
  const safe = /^[0-9]/.test(base) ? `p_${base}` : base;
  return reserved.has(safe) ? `${safe}_` : safe;
};
const unique = (wanted: string, taken: Set<string>) => {
  let id = wanted;
  for (let n = 2; taken.has(id); n++) id = `${wanted}_${n}`;
  taken.add(id);
  return id;
};
const escapeGlob = (text: string) => text.replace(/[\\*?[\]{}()!]/g, "\\$&");
const braces = (names: readonly string[]) => names.length === 1 ? escapeGlob(names[0]!) : `{${names.map(escapeGlob).join(",")}}`;
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/**
 * What holds components: a package, or a folder the draft opened. `rel` is a file's path inside it (a package strips its source root), `folderPath` the
 * workspace path of one of its folders, `prefixOf` the path a file's folder is claimed under, `joins` whether `x.ts` beside `x/` is one module there.
 */
interface Holder {
  readonly files: readonly string[]; readonly key: string; readonly packageId: string; readonly folder?: string;
  readonly rel: (path: string) => string; readonly folderPath: (top: string) => string; readonly prefixOf: (path: string, top: string) => string;
  readonly qualify: (id: string) => string; readonly joins: (path: string) => boolean;
}

/**
 * `unread`: source files in languages the scan does not read (`isUnscannedSource`). They are drawn in the folders they live in, so the picture
 * leaves no part of the code out, but they bring no imports: an arrow to or from them is never drawn, and their description says so.
 */
export function draftOf(scan: Pick<Scan, "files" | "imports"> & { readonly external?: Scan["external"] }, manifests: readonly Manifest[], overlay?: Overlay, unread: readonly string[] = [], infra: readonly InfraFile[] = []): Draft {
  const problems: string[] = [];
  // A planned folder with no files yet stands in the listing as one placeholder file, so it is laid out exactly where its files will land and keeps
  // the id it will have then. The placeholder is never a file of the box, never counted and never decides what opens (it is treated as unread).
  // A planned or `standalone` folder is always its own box: it was declared as a part, so it never folds into "small folders".
  const present = [...scan.files.map(file => file.path), ...unread];
  const placeholders = new Map<string, string>();
  for (const item of overlay?.planned ?? []) if (!hasFilesIn(present, item.path)) placeholders.set(`${item.path}/${plannedPlaceholder}`, item.path);
  const standalone = new Set([...(overlay?.standalone ?? []).map(item => item.key), ...(overlay?.planned ?? []).map(item => item.path)]);
  unread = [...unread, ...placeholders.keys()];
  const splits = new Set((overlay?.splits ?? []).map(item => item.key));
  const splitSeen = new Set<string>(), splitOpened = new Set<string>();
  const merges = (overlay?.merges ?? []).map((item, index) => ({ ...item, index, applied: false }));
  const mergedKeys = new Set<string>();
  const ignoredBy = (path: string) => outside.find(item => item.pattern.test(path));
  const source = [...scan.files.map(file => file.path), ...unread], unreadSet = new Set(unread);
  const kept = source.filter(path => !ignoredBy(path));
  const ignore = outside.filter(item => source.some(path => item.pattern.test(path))).map(item => item.glob);

  // The package a file belongs to is the nearest package.json above it.
  const named = [...manifests].sort((a, b) => b.directory.length - a.directory.length);
  const ownerOf = (path: string) => named.find(item => item.directory === "" || path.startsWith(`${item.directory}/`));
  const byPackage = new Map<string, string[]>();
  for (const path of kept) {
    const key = ownerOf(path)?.directory ?? "";
    byPackage.set(key, [...byPackage.get(key) ?? [], path]);
  }
  // The programs the infrastructure runs are drawn when there are more of them than files of code the scan reads: the repository is then mostly
  // infrastructure (a Helm chart, Sentry's self-hosted compose). In a repository of code a compose service is usually that code or a developer's tool.
  const allPrograms = programsOf(infra);
  const programs = allPrograms.length > kept.filter(path => !unreadSet.has(path)).length ? allPrograms : [];
  const runners = [...new Set(programs.map(item => item.source))].sort(byText);
  const flat = byPackage.size + runners.length <= 1;

  const taken = new Set<string>();
  const componentOf = new Map<string, string>();
  const packages: DraftPackage[] = [];
  const stem = (path: string) => posix.basename(path).replace(/\.[^.]+$/, "").replace(/\.(d|config|test|spec)$/, "");
  const fileGlobs = (members: readonly string[]) => {
    const byDirectory = new Map<string, string[]>();
    for (const path of members) byDirectory.set(posix.dirname(path), [...byDirectory.get(posix.dirname(path)) ?? [], posix.basename(path)]);
    return [...byDirectory].sort(([a], [b]) => byText(a, b)).map(([folder, names]) => `${folder === "." ? "" : `${folder.split("/").map(escapeGlob).join("/")}/`}${braces(names.sort())}`);
  };
  // Only files the scan reads decide what opens, as they decide the source root: adding unread files never regroups a package.
  const readCount = (members: readonly string[]) => members.filter(path => !unreadSet.has(path)).length;
  // A folder holds subfolders when some file lies two levels below it.
  const deeper = (directory: string, members: readonly string[]) => members.some(path => path.startsWith(`${directory}/`) && path.slice(directory.length + 1).includes("/"));
  // A folder whose files all sit in one subfolder is not several things: the rule looks at that subfolder instead, so `src/main/java/org/acme/app` opens at
  // `app`. A chain that ends in a folder with no subfolders opens nothing.
  const opening = (directory: string, members: readonly string[]): string | undefined => {
    if (!deeper(directory, members)) return undefined;
    const next = new Set(members.map(path => path.startsWith(`${directory}/`) && path.slice(directory.length + 1).includes("/") ? path.slice(directory.length + 1).split("/")[0] : ""));
    return next.size === 1 && !next.has("") ? opening(`${directory}/${[...next][0]}`, members) : directory;
  };

  /** Lays out the components, collections and opened folders of a package or an opened folder, the same rules at every depth. */
  const lay = (box: Holder, out: { components: DraftComponent[]; groups: DraftGroup[]; folders: DraftFolder[] }) => {
    const segment = (path: string) => { const rel = box.rel(path); return rel.includes("/") ? rel.slice(0, rel.indexOf("/")) : ""; };
    const folders = new Set(box.files.map(segment).filter(Boolean));
    // `session.ts` beside a `session/` folder is one module; every other loose file is a loose file.
    const keyOf = (path: string) => segment(path) || (folders.has(stem(path)) && box.joins(path) ? stem(path) : "");
    const groups = new Map<string, string[]>();
    for (const path of box.files) groups.set(keyOf(path), [...groups.get(keyOf(path)) ?? [], path]);

    // A folder is claimed whole (`folder/**`) only when everything under it belongs to the component; a folder that also holds another
    // package's files (a root package whose `packages/` folder contains the others) is claimed file by file so no file has two owners.
    const folderGlobs = (members: readonly string[]) => {
      const owned = new Set(members);
      const found = new Set<string>(), explicit: string[] = [];
      for (const path of members) {
        const folder = segment(path);
        if (!folder) continue;
        const prefix = box.prefixOf(path, folder);
        if (kept.some(other => other.startsWith(`${prefix}/`) && !owned.has(other))) explicit.push(path);
        else found.add(`${prefix.split("/").map(escapeGlob).join("/")}/**`);
      }
      return [...[...found].sort(), ...fileGlobs(explicit)];
    };
    const globsOf = (key: string) => { const members = groups.get(key)!; return [...folderGlobs(members), ...fileGlobs(members.filter(path => !segment(path)))]; };
    // A merge applies in a package only when every folder it names is there; the folders then become one top-level component.
    const mergedUnits: { title: string; key: string; files: string[]; globs: string[] }[] = [];
    for (const item of merges) {
      const here = item.keys.map(key => [...groups.keys()].find(candidate => candidate && box.folderPath(candidate) === key));
      if (item.applied || here.some(found => found === undefined) || here.some(found => mergedKeys.has(found!))) continue;
      item.applied = true;
      const names = here as string[];
      for (const name of names) mergedKeys.add(name);
      mergedUnits.push({ title: item.title, key: `merge:${item.title}`, files: names.flatMap(name => groups.get(name)!), globs: [...new Set(names.flatMap(globsOf))].sort() });
    }
    const folderKeys = [...groups.keys()].filter(key => key && !mergedKeys.has(key)).sort();
    // A folder opens when it is most of what holds it and too big to be one box, or nearly all of it (the view above would be one box and crumbs),
    // or when the overlay splits it; it is then drawn the way a package is.
    const total = readCount(box.files);
    const opens = (count: number) => count * 2 > total && (count >= openFloor || count / total >= openShare);
    const opened = new Map<string, { directory: string; split: boolean }>();
    for (const key of folderKeys) {
      const path = box.folderPath(key), members = groups.get(key)!;
      if (splits.has(path)) {
        splitSeen.add(path);
        if (deeper(path, members)) { splitOpened.add(path); opened.set(key, { directory: path, split: true }); }
        continue;
      }
      const directory = opens(readCount(members)) ? opening(path, members) : undefined;
      if (directory) opened.set(key, { directory, split: false });
    }
    const small = folderKeys.filter(key => !opened.has(key) && groups.get(key)!.length < smallFolder && !standalone.has(box.folderPath(key)));
    const loose = (groups.get("") ?? []).sort();
    // A collection only exists when it would hold several things; one small folder or a few loose files stay ordinary components.
    const smallGroup = small.length >= 3, looseGroup = loose.length > looseFiles;
    const inFolder = box.folder ? { folder: box.folder } : {};
    if (smallGroup) out.groups.push({ id: box.qualify("small"), key: `${box.key}#small`, title: "small folders", package: box.packageId, kind: "small", ...inFolder });
    if (looseGroup) out.groups.push({ id: box.qualify("loose"), key: `${box.key}#loose`, title: "loose files", package: box.packageId, kind: "loose", ...inFolder });

    const componentTaken = new Set<string>(["small", "loose"]);
    const add = (id: string, key: string, componentTitle: string, members: string[], globs: string[], group?: string) => {
      const full = group ? `${group}.${id}` : box.qualify(id);
      for (const path of members) componentOf.set(path, full);
      const held = members.filter(path => placeholders.has(path)), files = members.filter(path => !placeholders.has(path));
      // A planned folder is a box only where boxes are drawn; deeper, it would be part of another box, which is reported and not drawn.
      const planned = held.length > 0 && files.length === 0 && key === placeholders.get(held[0]!);
      if (!planned) for (const path of held) { componentOf.delete(path); problems.push(`planned '${placeholders.get(path)}': it would be inside the box '${key}', not a box of its own. Plan a folder where boxes are drawn.`); }
      if (!files.length && !planned) return;
      out.components.push({ id: full, key, title: componentTitle, files: files.sort(), globs, ...(planned ? { planned: true as const } : {}), ...(group ? { group } : {}), ...inFolder });
    };
    const smallTaken = new Set<string>();
    for (const key of folderKeys) {
      const members = groups.get(key)!;
      const open = opened.get(key);
      if (open) {
        // Its children are titled by their own name, since the box they sit in names the rest, and keyed by their path.
        const title = posix.basename(open.directory), id = box.qualify(unique(slug(open.split ? key : title), componentTaken));
        out.folders.push({ id, key: open.directory, title, package: box.packageId, directory: open.directory, ...(box.folder ? { parent: box.folder } : {}), opened: !open.split });
        const directory = open.directory;
        lay({ files: members, key: directory, packageId: box.packageId, folder: id, rel: path => path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : posix.basename(path),
          folderPath: top => `${directory}/${top}`, prefixOf: (_, top) => `${directory}/${top}`, qualify: child => `${id}.${child}`, joins: () => true }, out);
        continue;
      }
      const inSmall = smallGroup && small.includes(key);
      add(unique(slug(key), inSmall ? smallTaken : componentTaken), box.folderPath(key), key, members, globsOf(key), inSmall ? box.qualify("small") : undefined);
    }
    for (const unit of mergedUnits) add(unique(slug(unit.title), componentTaken), unit.key, unit.title, unit.files, unit.globs);
    if (loose.length) {
      if (looseGroup) {
        const leaves = new Set<string>();
        for (const path of loose) add(unique(slug(stem(path)), leaves), path, posix.basename(path), [path], fileGlobs([path]), box.qualify("loose"));
      } else add(unique("root", componentTaken), `${box.key}#loose`, "loose files", loose, fileGlobs(loose));
    }
  };

  for (const directory of [...byPackage.keys()].sort()) {
    const files = byPackage.get(directory)!;
    const manifest = named.find(item => item.directory === directory);
    const name = manifest?.name ?? (directory || "workspace");
    const short = name.replace(/^@[^/]+\//, "");
    // A box is only as wide as its label: lead with the package's own name, and keep the scope only where two packages would read the same.
    const title = manifests.filter(other => other.name.replace(/^@[^/]+\//, "") === short).length > 1 ? name : short;
    const packageId = flat ? "" : unique(slug(short), taken);
    const inside = (path: string) => (directory ? path.slice(directory.length + 1) : path);
    // Source lives under src/ when most of the package does; files elsewhere keep their own top folder. Only files the scan reads decide it,
    // so adding unread files never regroups a package (and never orphans the names already given to its folders).
    const read = files.filter(path => !unreadSet.has(path));
    const sourceRoot = read.filter(path => inside(path).startsWith("src/")).length * 2 >= read.length ? "src/" : "";
    // A top folder is under the source root only if some of its files are; `benchmarks/` beside `src/` is `benchmarks`, not `src/benchmarks`.
    const inSource = (top: string) => files.some(path => inside(path).startsWith(`${sourceRoot}${top}/`));
    const out = { components: [] as DraftComponent[], groups: [] as DraftGroup[], folders: [] as DraftFolder[] };
    lay({
      files, key: directory || ".", packageId,
      rel: path => { const rel = inside(path); return rel.startsWith(sourceRoot) ? rel.slice(sourceRoot.length) : rel; },
      folderPath: top => [directory, sourceRoot && inSource(top) ? sourceRoot.replace(/\/$/, "") : "", top].filter(Boolean).join("/"),
      prefixOf: (path, top) => `${[directory, inside(path).startsWith(sourceRoot) ? sourceRoot.replace(/\/$/, "") : ""].filter(Boolean).join("/")}/${top}`.replace(/^\//, ""),
      qualify: id => packageId ? `${packageId}.${id}` : id,
      joins: path => Boolean(sourceRoot) && inside(path).startsWith(sourceRoot),
    }, out);
    out.components.sort((a, b) => byText(a.id, b.id));
    packages.push({ id: packageId, key: directory || ".", title, name, directory, components: out.components, groups: out.groups, folders: out.folders });
  }

  // Each chart or compose file is drawn the way a package is, its programs its components; programs that run one image are a collection.
  const programOf = new Map<DraftComponent, Program>();
  for (const source of runners) {
    const members = programs.filter(item => item.source === source), first = members[0]!;
    const packageId = flat ? "" : unique(slug(first.title), taken);
    const qualify = (id: string) => packageId ? `${packageId}.${id}` : id;
    const localTaken = new Set<string>(), groupTaken = new Map<string, Set<string>>();
    const byImage = new Map<string, Program[]>();
    for (const item of members) if (item.image) byImage.set(item.image, [...byImage.get(item.image) ?? [], item]);
    const groups: DraftGroup[] = [], groupOf = new Map<string, string>();
    for (const [image, list] of [...byImage].sort(([a], [b]) => byText(a, b))) {
      if (list.length < 2) continue;
      const id = qualify(unique(slug(imageTitle(image)), localTaken));
      groups.push({ id, key: `program:${source}#image:${image}`, title: imageTitle(image), package: packageId, kind: "image" });
      groupOf.set(image, id);
      groupTaken.set(id, new Set());
    }
    const components: DraftComponent[] = [];
    for (const item of members) {
      const group = item.image ? groupOf.get(item.image) : undefined;
      const id = group ? `${group}.${unique(slug(item.name), groupTaken.get(group)!)}` : qualify(unique(slug(item.name), localTaken));
      const entry: DraftComponent = { id, key: `program:${item.file ?? source}#${item.name}`, title: item.name, files: item.file ? [item.file] : [], globs: item.file ? [item.file.split("/").map(escapeGlob).join("/")] : [],
        ...(group ? { group } : {}), program: { kind: item.kind, source: item.source, ...(item.image ? { image: item.image } : {}) } };
      if (item.file) componentOf.set(item.file, id);
      programOf.set(entry, item);
      components.push(entry);
    }
    components.sort((a, b) => byText(a.id, b.id));
    packages.push({ id: packageId, key: `program:${source}`, title: first.title, name: first.title, directory: first.file ? source : posix.dirname(source), components, groups, folders: [], runs: first.file ? "chart" : "compose" });
  }

  // Imports can name files that are not source (a stylesheet, a JSON file): they belong to whichever component's globs claim them.
  const claims = packages.flatMap(item => item.components.map(entry => ({ id: entry.id, globs: entry.globs.map(glob => new Bun.Glob(glob)) })));
  const claimed = new Map<string, string | undefined>();
  const ownerOfFile = (path: string) => {
    if (componentOf.has(path)) return componentOf.get(path);
    if (!claimed.has(path)) claimed.set(path, ignoredBy(path) ? undefined : claims.find(claim => claim.globs.some(glob => glob.match(path)))?.id);
    return claimed.get(path);
  };
  // Per pair of components: every import, those that carry code, and how each name is used across the files that use it.
  const counts = new Map<string, { imports: number; code: number; uses: Map<string, { how: How; files: Set<string> }> }>();
  for (const item of scan.imports) {
    const from = ownerOfFile(item.from), to = ownerOfFile(item.to);
    if (!from || !to || from === to) continue;
    const entry = counts.get(`${from}\0${to}`) ?? { imports: 0, code: 0, uses: new Map() };
    counts.set(`${from}\0${to}`, entry);
    entry.imports++;
    if (!carriesCode(item)) continue;
    entry.code++;
    for (const use of item.uses ?? []) {
      if (use.how === "types") continue;
      const seen = entry.uses.get(use.name) ?? { how: use.how, files: new Set<string>() };
      seen.how = stronger(seen.how, use.how);
      seen.files.add(item.from);
      entry.uses.set(use.name, seen);
    }
  }
  const pairs = [...counts].map(([key, entry]) => { const [from, to] = key.split("\0") as [string, string]; return { from, to, ...entry }; })
    .sort((a, b) => byText(a.from, b.from) || byText(a.to, b.to));
  const relationships = pairs.filter(pair => pair.code > 0).map(pair => { const words = wordsOf(pair.uses); return { from: pair.from, to: pair.to, imports: pair.code, ...words ? { words } : {} }; });
  const typesOnly = pairs.filter(pair => pair.code === 0).map(pair => ({ from: pair.from, to: pair.to, imports: pair.imports }));

  for (const item of merges) if (!item.applied) problems.push(`merge '${item.title}': every folder it names must exist in one package and be in no other merge (${item.keys.join(", ")}).`);
  for (const key of splits) {
    if (!splitSeen.has(key)) problems.push(`split '${key}': no folder of the draft has that path.`);
    else if (!splitOpened.has(key)) problems.push(`split '${key}': the folder has no subfolders with source files.`);
  }
  // Pinned relationship titles only label an arrow that imports already support; they never create one.
  const idOf = new Map(packages.flatMap(item => item.components.map(entry => [entry.key, entry.id] as const)));
  for (const item of merges.filter(entry => entry.applied)) for (const key of item.keys) idOf.set(key, idOf.get(`merge:${item.title}`)!);
  const titled = new Map<string, string>();
  for (const pin of overlay?.relationships ?? []) {
    const from = idOf.get(pin.from), to = idOf.get(pin.to);
    if (!from || !to) problems.push(`relationship '${pin.from}' → '${pin.to}': ${!from ? pin.from : pin.to} is not a component of the draft.`);
    else if (![...relationships, ...typesOnly].some(edge => edge.from === from && edge.to === to)) problems.push(`relationship '${pin.from}' → '${pin.to}': no import runs from the first to the second, so there is no arrow to title.`);
    else titled.set(`${from}\0${to}`, pin.title);
  }
  const pinned = <T extends { from: string; to: string }>(edge: T) => titled.has(`${edge.from}\0${edge.to}`) ? { ...edge, title: titled.get(`${edge.from}\0${edge.to}`)! } : edge;
  const labelled = relationships.map(pinned);

  // What the code talks to, by the packages its files import; a file the picture leaves out (a test) is no evidence. Each resource is a top-level box
  // with an id of its own, and a component uses it when one of its files imports one of its packages.
  const topLevel = new Set(flat ? packages.flatMap(item => [...item.components, ...item.folders, ...item.groups].map(entry => entry.id).filter(id => !id.includes("."))) : packages.map(item => item.id));
  const found = withInfra(resourcesOf(scan.external ?? [], path => ignoredBy(path) || !componentOf.has(path) ? undefined : ownerOf(path)?.directory ?? ""), infra);
  const resources = found.map(item => ({ ...item, element: unique(slug(item.id), topLevel) }));
  const uses = resources.flatMap(item => {
    const by = new Map<string, { files: number; packages: Set<string> }>();
    for (const file of item.files) {
      const from = componentOf.get(file.path)!, entry = by.get(from) ?? { files: 0, packages: new Set<string>() };
      entry.files++;
      for (const name of file.packages) entry.packages.add(name);
      by.set(from, entry);
    }
    return [...by].map(([from, entry]) => ({ from, to: item.element, files: entry.files, packages: [...entry.packages].sort(byText) }));
  });
  // A program uses a resource its files name (a secret, `depends_on`, an environment name); an arrow is drawn only to a box that exists. A use of `sql`
  // (any engine) is the one relational box, whatever the code named it.
  for (const [entry, item] of programOf) {
    const by = new Map<string, Set<string>>();
    for (const use of item.uses) {
      const target = resources.find(candidate => candidate.id === use.resource) ?? (use.resource === "sql" ? resources.filter(candidate => candidate.sql) : []).find((_, index, all) => all.length === 1);
      if (target) by.set(target.element, (by.get(target.element) ?? new Set()).add(use.by));
    }
    for (const [to, names] of by) uses.push({ from: entry.id, to, files: 0, packages: [...names].sort(byText) });
  }
  uses.sort((a, b) => byText(a.from, b.from) || byText(a.to, b.to));
  // Where it runs (plan phase-7-deployment.md): each file that runs a resource on the map or this repository's code is a frame holding an instance
  // of each. A chart or compose file drawn as programs already is that picture, so it gets no frame (decision 4).
  // A frame's id is never a model element's: the viewers count what is inside a closed frame by its id.
  const targetTaken = new Set(topLevel);
  const tieOf = tier({ packages, flat, manifests, infra });
  const targets = targetsOf(infra).filter(target => !runners.includes(target.path)).flatMap((target): DraftTarget[] => {
    const local = new Set<string>();
    const found = target.runs.flatMap(run => {
      // An engine's image is the box of that engine, or the one "SQL database" box; never the box of another engine.
      const relational = resources.filter(candidate => candidate.sql);
      const resource = run.engine ? resources.find(candidate => candidate.id === run.engine) ?? relational.find(candidate => candidate.id === "sql" && relational.length === 1)
        : resources.find(candidate => candidate.id === run.resource) ?? (run.resource === "sql" && relational.length === 1 ? relational[0] : undefined);
      return resource ? [{ run, resource }] : [];
    });
    const tied = target.services.map(service => ({ service, tie: tieOf(target, service) }));
    // A Procfile or a systemd unit names no image: what it runs is installed from this repository, so it is a frame even when no rung ties a line.
    if (!found.length && !tied.some(item => item.tie) && !(ownCode.has(target.format) && tied.length)) return [];
    const instances = found.map(({ run, resource }) => ({ id: unique(slug(run.name), local), name: run.name, element: resource.element, by: run.by,
      ...(found.filter(other => other.resource === resource).length > 1 ? { title: run.name } : {}) }));
    // A plain service's arrows go to the instances of what it uses in the same frame, as R2 draws a program's (a use of `sql` is the one SQL box).
    const instanceFor = (use: Found) => {
      // A service named by `depends_on` or `links` is that service's instance (Infisical's `authentik-postgres`, not the file's first PostgreSQL).
      const named = /^(?:depends_on|links) (.+)$/.exec(use.by)?.[1];
      if (named) return instances.find(instance => instance.name === named);
      const resource = resources.find(candidate => candidate.id === use.resource) ?? (use.resource === "sql" ? resources.filter(candidate => candidate.sql) : []).find((_, index, all) => all.length === 1);
      return resource ? instances.find(instance => instance.element === resource.element) : undefined;
    };
    const services = tied.map(({ service, tie }): DraftService => {
      const base = { id: unique(slug(service.name), local), key: `runs:${target.path}#${service.name}`, name: service.name, title: service.name };
      if (tie) return { ...base, elements: tie.elements, by: tie.by, ...(flat && tie.elements.length > 1 ? { whole: true as const } : {}) };
      const to = new Map<string, string[]>();
      for (const use of service.uses) { const instance = instanceFor(use); if (instance) to.set(instance.id, [...to.get(instance.id) ?? [], use.by]); }
      const said = service.image ? `image ${service.image}` : service.build ? `built from ${posix.join(posix.dirname(target.path), service.build.context)}`
        : service.command ? `runs ${clip(service.command, 60)}` : "nothing it names";
      return { ...base, elements: [], by: said, ...(service.image ? { image: service.image } : {}), uses: [...to].map(([id, names]) => ({ to: id, by: [...new Set(names)].sort(byText).join(", ") })) };
    });
    // Past `viewCap` boxes the plain services fold into one box that lists them (decision 5).
    const boxes = instances.length + services.reduce((sum, item) => sum + (item.elements.length > 1 && !item.whole ? 1 + item.elements.length : 1), 0);
    const folded = boxes > viewCap ? services.map(item => item.elements.length ? item : { ...item, folded: true as const }) : services;
    // At the workspace root a path says nothing (`.`): the frame is named by the file that makes it one.
    const title = target.path === "." ? (target.format === "chart" ? "Chart.yaml" : "*.tf") : target.path;
    return [{ id: unique(slug(title), targetTaken), key: `runs:${target.path}`, title, path: target.path, format: target.format, instances, services: folded }];
  });
  return { targets, packages, flat, relationships: labelled, typesOnly: typesOnly.map(pinned), resources, uses, problems, ignore, ignored: source.length - kept.length };
}

/** The formats that name no image, so whatever they run is this repository's code. */
const ownCode = new Set<Target["format"]>(["procfile", "systemd"]);
const clip = (text: string, width: number) => text.length > width ? `${text.slice(0, width - 1)}…` : text;

/** Package managers whose `run SCRIPT` (or `SCRIPT` alone) runs a script the nearest package.json declares (rung 3). */
const scriptRunners = new Set(["yarn", "npm", "pnpm", "bun"]);

/**
 * Decision 3's rungs, in order; the first that reaches a service ties it, and one none reaches is never guessed (an image name ties nothing).
 * 1. `build:` whose context holds one package, or lies inside one: that package.
 * 2. The context holds several: the Dockerfile's own names narrow it (`COPY` sources, `cargo build -p`/`--bin`, `go build ./path`); `COPY . .` narrows
 *    nothing. When the context is itself a package's folder (not the root) and the names reach nothing outside that package, it is that package.
 * 3. What the container runs (the service's command, else the Dockerfile's): its program's name is a binary a manifest declares, or a package
 *    manager runs a script the context's package.json declares.
 */
function tier(input: { packages: readonly DraftPackage[]; flat: boolean; manifests: readonly Manifest[]; infra: readonly InfraFile[] }) {
  const code = input.packages.filter(item => !item.runs);
  const under = (path: string, folder: string) => folder === "" || path === folder || path.startsWith(`${folder}/`);
  // Every code box with its files: a package (not in a flat draft, which draws none), an opened folder, a collection, a component.
  const boxes = new Map<string, Set<string>>();
  for (const item of code) {
    const filesUnder = (id: string) => new Set(item.components.filter(entry => entry.id === id || entry.id.startsWith(`${id}.`)).flatMap(entry => entry.files));
    for (const id of [...(input.flat ? [] : [item.id]), ...item.folders.map(entry => entry.id), ...item.groups.map(entry => entry.id), ...item.components.filter(entry => !entry.planned).map(entry => entry.id)]) {
      const files = filesUnder(id);
      if (files.size) boxes.set(id, files);
    }
  }
  const files = [...new Set([...boxes.values()].flatMap(set => [...set]))];
  /** The smallest box holding every file under a path that no package deeper in it holds (`api/e2e` is its own), as a careful person would point at it. */
  const nearest = (folder: string) => {
    const deeper = code.map(item => item.directory).filter(directory => directory !== folder && under(directory, folder));
    const wanted = files.filter(path => under(path, folder) && !deeper.some(directory => under(path, directory)));
    if (!wanted.length) return undefined;
    return [...boxes].filter(([, held]) => wanted.every(path => held.has(path))).sort((a, b) => a[1].size - b[1].size)[0]?.[0];
  };
  /** A path the compose file or Dockerfile writes, from the workspace root; none when it leaves the workspace. `""` is the root. */
  const resolve = (...parts: string[]) => {
    const path = posix.normalize(posix.join(...parts)).replace(/\/$/, "");
    return path === "." ? "" : path.startsWith("..") ? undefined : path;
  };
  // A flat draft draws no package: the one package is every top-level box together (what the scorer, too, accepts for `.`).
  const whole = [...boxes.keys()].filter(id => !id.includes(".")).sort(byText);
  const packageAt = (directory: string): string[] => {
    const found = code.find(item => item.directory === directory);
    return !found ? [] : input.flat ? whole : [found.id];
  };
  /**
   * The packages a folder holds; none, then the one that holds it, only when the folder holds code of that package's and the package is not the
   * root's: a folder of configuration (`./nginx`, beside a root with code of its own) is no package's code.
   */
  const packagesIn = (folder: string) => {
    const inside = code.filter(item => under(item.directory, folder));
    if (inside.length) return inside;
    const holder = code.filter(item => under(folder, item.directory)).sort((a, b) => b.directory.length - a.directory.length)[0];
    return holder && holder.directory !== "" && nearest(folder) !== undefined ? [holder] : [];
  };
  // A box inside another chosen one adds nothing.
  const outermost = (ids: readonly string[]) => [...new Set(ids)].filter(id => !ids.some(other => other !== id && id.startsWith(`${other}.`))).sort(byText);

  return (target: Target, service: Program): { elements: string[]; by: string } | undefined => {
    const at = `${target.path}: service ${service.name}`;
    // A remote context (a git URL, `name#ref`) is no folder here.
    const context = service.build && !/^[a-z][a-z0-9+.-]*:|^git@|#/i.test(service.build.context) ? resolve(posix.dirname(target.path), service.build.context) : undefined;
    let facts: DockerFacts | undefined;
    if (context !== undefined) {
      const held = packagesIn(context), built = `${at}, build context ${service.build!.context}`;
      if (held.length === 1 && packageAt(held[0]!.directory).length) return { elements: packageAt(held[0]!.directory), by: built };
      // The context's own package, when it is one's folder (Infisical's `backend`, which holds the test package `backend/bdd`). Not the workspace
      // root's: it holds every package, so copying all of it is all of them, which `COPY . .` does not narrow.
      const own = input.flat || context === "" ? undefined : code.find(item => item.directory === context);
      const dockerfile = resolve(context, service.build!.dockerfile ?? "Dockerfile");
      facts = input.infra.find(file => file.path === dockerfile)?.dockerfile;
      if (held.length > 1) {
        const copies = (facts?.copies ?? []).map(copy => resolve(context, copy)).filter(path => path !== undefined && !/[*?[]/.test(path));
        const named: string[] = [], said: string[] = [];
        if (!copies.includes(context)) for (const [index, path] of copies.entries()) { const box = nearest(path!); if (box) { named.push(box); said.push(`COPY ${facts!.copies[index]}`); } }
        for (const item of facts?.cargo ?? []) {
          const manifest = input.manifests.find(entry => item.package ? entry.name === item.package : entry.starts?.some(start => start.kind === "binary" && start.name === item.bin));
          const box = manifest && under(manifest.directory, context) ? packageAt(manifest.directory) : [];
          if (box.length) { named.push(...box); said.push(`cargo build ${item.package ? `-p ${item.package}` : `--bin ${item.bin}`}`); }
        }
        for (const path of facts?.go ?? []) { const box = resolve(context, path) === undefined ? undefined : nearest(resolve(context, path)!); if (box) { named.push(box); said.push(`go build ${path}`); } }
        // What the Dockerfile names inside the own package says no more than the package does.
        if (own && named.every(id => id === own.id || id.startsWith(`${own.id}.`))) return { elements: [own.id], by: built };
        if (named.length) return { elements: outermost(named), by: `${built}; ${dockerfile}: ${[...new Set(said)].join(", ")}` };
      }
    }
    const command = service.command ?? facts?.command;
    const words = command?.split(/\s+/).filter(Boolean) ?? [];
    if (!words.length) return undefined;
    const program = posix.basename(words[0]!);
    if (scriptRunners.has(program)) {
      const script = words[1] === "run" ? words[2] : words[1];
      // The package.json nearest the build context, else the compose file's own folder.
      const from = context ?? (posix.dirname(target.path) === "." ? "" : posix.dirname(target.path));
      const manifest = input.manifests.filter(entry => under(from, entry.directory) && entry.starts?.some(start => start.kind === "script")).sort((a, b) => b.directory.length - a.directory.length)[0];
      const start = script ? manifest?.starts?.find(item => item.kind === "script" && item.name === script) : undefined;
      const box = start ? packageAt(manifest!.directory) : [];
      return box.length ? { elements: box, by: `${at}, runs ${program} ${words[1] === "run" ? "run " : ""}${script} → ${start!.by}` } : undefined;
    }
    const declaring = input.manifests.filter(entry => entry.starts?.some(start => start.kind === "binary" && start.name === program));
    const box = declaring.length === 1 ? packageAt(declaring[0]!.directory) : [];
    return box.length ? { elements: box, by: `${at}, runs ${program} → ${declaring[0]!.starts!.find(start => start.name === program)!.by}` } : undefined;
  };
}

/** A collection of programs is named by the image they run: `$SNUBA_IMAGE` is `snuba`, `getsentry/relay:24.1` is `relay`. */
const imageTitle = (image: string) => {
  const variable = /^\$\{?([A-Za-z0-9_]+)/.exec(image)?.[1];
  if (variable) return variable.toLowerCase().replace(/_image$/, "").replace(/_/g, "-");
  return image.replace(/@.*$/, "").replace(/:[^/:]*$/, "").split("/").at(-1)!;
};

const quote = (text: string) => `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export const generatedMarker = "// Generated by `pathlight draft` from the code. Do not edit by hand: rerun it, and keep names and notes in an overlay.";

const verbs: Record<How, string> = { calls: "calls", renders: "renders", constructs: "constructs", extends: "extends", references: "uses", types: "" };
/**
 * What an arrow's code uses, as its title: the strongest kind of use, then up to three names in order of how many files use them, within 32 characters
 * (`calls createDocument, presentDocument`, `extends BaseModel +2`); when no member fits, its type (`calls Storage`). Undefined when nothing fits or
 * nothing was read, so the title stays the count.
 */
export function wordsOf(uses: ReadonlyMap<string, { readonly how: How; readonly files: ReadonlySet<string> }>): string | undefined {
  const how = hows.find(kind => kind !== "types" && [...uses.values()].some(use => use.how === kind));
  if (!how) return undefined;
  const names = [...uses].filter(([, use]) => use.how === how).sort((a, b) => b[1].files.size - a[1].files.size || byText(a[0], b[0])).map(([name]) => name);
  const fit = (list: readonly string[]) => {
    for (let shown = Math.min(3, list.length); shown >= 1; shown--) {
      const rest = list.length - shown, text = `${verbs[how]} ${list.slice(0, shown).join(", ")}${rest ? ` +${rest}` : ""}`;
      if (text.length <= 32) return text;
    }
    return undefined;
  };
  // Members whose names are too long (`Storage.FeedsByCategoryWithCounters`) are said by their type (`calls Storage`).
  return fit(names) ?? fit([...new Set(names.map(name => name.split(/\.|::/)[0]!))]);
}

/** Connection weights a view can hide, weakest first: a relationship carries `lt<N>` for every N above its import count. */
const tiers = [2, 3, 5, 10, 20, 50, 100] as const;

/**
 * Every relationship stays in the model; a view hides the weakest tiers until it has about as many lines as a terminal can show
 * (never fewer than the strongest tier that leaves any), and its description says so.
 */
const thinning = (nodes: number, shown: (minimum: number) => number) => {
  const cap = Math.max(24, Math.round(nodes * 1.6));
  for (const minimum of [1, ...tiers]) if (shown(minimum) <= cap) return minimum;
  return tiers.filter(minimum => shown(minimum) > 0).at(-1) ?? 1;
};

/** More boxes than this in one overview view is more than a person reads at once; the weakest beyond it move to a view that lists everything. */
export const viewCap = 16;
/** A folder holding more than half of its package's (or opened folder's) read files opens when it also holds at least this many of them… */
export const openFloor = 100;
/** …or at least this share of them. */
export const openShare = 0.9;
/** A readable view holds at most this many boxes in all: its own members plus the neighbours that connect to them. */
export const crowdedAbove = 20;

/**
 * Folders and config files that build, measure or exercise a package rather than being part of it. They stay in the model and in every
 * "everything" view, but they never count towards what a package depends on and they are the first to move out of an overview.
 */
export const isTooling = (key: string) => {
  const name = posix.basename(key).toLowerCase();
  return /^(benchmarks?|bench|build|scripts|e2e|examples?|fixtures|docs|runtime-tests|perf(-.*)?)$/.test(name)
    || /^(vite|vitest|jest|rollup|tsup|webpack|eslint|babel|esbuild)\.config\.[cm]?[jt]s$/.test(name);
};

export interface Analysis {
  /** How much each package and component connects to the rest, in imports (a collection counts its members). */
  readonly weight: ReadonlyMap<string, number>;
  /** Packages and components left out of overview views, the weakest beyond the cap; the "all" views still show them. */
  readonly minor: ReadonlySet<string>;
  /** Packages that import each other in a loop, and, per package, components that do. Each loop is a list of ids. */
  readonly packageCycles: readonly (readonly string[])[];
  readonly componentCycles: ReadonlyMap<string, readonly (readonly string[])[]>;
}

/** Strongly connected sets of more than one node (Tarjan): nodes that can all reach each other. */
export function loops(nodes: readonly string[], edges: readonly (readonly [string, string])[]): string[][] {
  const next = new Map<string, string[]>(nodes.map(node => [node, []]));
  for (const [from, to] of edges) if (next.has(from) && next.has(to) && from !== to) next.get(from)!.push(to);
  const index = new Map<string, number>(), low = new Map<string, number>(), onStack = new Set<string>(), stack: string[] = [], found: string[][] = [];
  let counter = 0;
  const visit = (node: string) => {
    index.set(node, counter); low.set(node, counter); counter++; stack.push(node); onStack.add(node);
    for (const target of next.get(node)!) {
      if (!index.has(target)) { visit(target); low.set(node, Math.min(low.get(node)!, low.get(target)!)); }
      else if (onStack.has(target)) low.set(node, Math.min(low.get(node)!, index.get(target)!));
    }
    if (low.get(node) === index.get(node)) {
      const members: string[] = [];
      for (let member = stack.pop()!; ; member = stack.pop()!) { onStack.delete(member); members.push(member); if (member === node) break; }
      if (members.length > 1) found.push(members.sort(byText));
    }
  };
  for (const node of [...nodes].sort(byText)) if (!index.has(node)) visit(node);
  return found.sort((a, b) => byText(a[0]!, b[0]!));
}

/**
 * The lines that prove each member of a loop is in one: for every member, the shortest way back to it. A report of a cycle needs these,
 * not every line among the members (a set of fifty that all import each other has over two thousand). The strongest lines are kept
 * when even these are too many to lay out.
 */
export function witness(members: readonly string[], edges: readonly { from: string; to: string; imports: number }[], limit = 60): { edges: { from: string; to: string; imports: number }[]; complete: boolean } {
  const set = new Set(members);
  const next = new Map<string, { to: string; imports: number }[]>(members.map(member => [member, []]));
  for (const edge of edges) if (set.has(edge.from) && set.has(edge.to) && edge.from !== edge.to) next.get(edge.from)!.push({ to: edge.to, imports: edge.imports });
  for (const list of next.values()) list.sort((a, b) => byText(a.to, b.to));
  const weight = new Map(edges.map(edge => [`${edge.from}\0${edge.to}`, edge.imports] as const));
  const chosen = new Map<string, { from: string; to: string; imports: number }>();
  const take = (from: string, to: string) => chosen.set(`${from}\0${to}`, { from, to, imports: weight.get(`${from}\0${to}`) ?? 0 });
  for (const start of [...members].sort(byText)) {
    // Breadth first from each way out of `start`, until `start` is reached again.
    const parent = new Map<string, string>();
    const queue: string[] = [];
    for (const { to } of next.get(start)!) { if (!parent.has(to)) { parent.set(to, start); queue.push(to); } }
    let found = false;
    for (let at = 0; at < queue.length && !found; at++) {
      for (const { to } of next.get(queue[at]!)!) {
        if (to === start) { let node = queue[at]!; take(node, start); while (parent.get(node) !== start) { const before = parent.get(node)!; take(before, node); node = before; } take(start, node); found = true; break; }
        if (!parent.has(to)) { parent.set(to, queue[at]!); queue.push(to); }
      }
    }
  }
  const all = [...chosen.values()].sort((a, b) => b.imports - a.imports || byText(a.from, b.from) || byText(a.to, b.to));
  return { edges: all.slice(0, limit).sort((a, b) => byText(a.from, b.from) || byText(a.to, b.to)), complete: all.length <= limit };
}

/**
 * Where everything sits: the chain of what holds an element, from its package down (no package in a flat draft), and what a view scoped to some holder draws
 * for any element: the holder's child that contains it, or, outside the holder, the element where the two chains part (a sibling, a collection, a package).
 */
const placesOf = (draft: Draft) => {
  const chains = new Map<string, readonly string[]>();
  for (const item of draft.packages) {
    const top = draft.flat ? [] : [item.id];
    const parents = new Map(item.folders.map(folder => [folder.id, folder.parent] as const));
    const above = (folder: string | undefined): string[] => folder ? [...above(parents.get(folder)), folder] : [];
    if (!draft.flat) chains.set(item.id, top);
    for (const folder of item.folders) chains.set(folder.id, [...top, ...above(folder.id)]);
    for (const group of item.groups) chains.set(group.id, [...top, ...above(group.folder), group.id]);
    for (const entry of item.components) chains.set(entry.id, [...top, ...above(entry.folder), ...(entry.group ? [entry.group] : []), entry.id]);
  }
  const drawnIn = (scope: readonly string[]) => (id: string) => {
    const chain = chains.get(id) ?? [id];
    let at = 0;
    while (at < scope.length && chain[at] === scope[at]) at++;
    return chain[at];
  };
  return { chain: (id: string) => chains.get(id) ?? [id], drawnIn };
};

/** What a package (no `folder`) or an opened folder holds directly: its components and folders, which compete for room, and its collections. */
const childrenOf = (item: DraftPackage, folder?: string) => ({
  members: [...item.components.filter(entry => !entry.group && entry.folder === folder).map(entry => entry.id), ...item.folders.filter(inner => inner.parent === folder).map(inner => inner.id)].sort(byText),
  groups: item.groups.filter(group => group.folder === folder).map(group => group.id),
  folders: item.folders.filter(inner => inner.parent === folder).map(inner => inner.id),
});

export function analyse(draft: Draft, starts: ReadonlySet<string> = new Set()): Analysis {
  const packageOf = new Map(draft.packages.flatMap(item => item.components.map(entry => [entry.id, item.id] as const)));
  const { chain, drawnIn } = placesOf(draft);
  const weight = new Map<string, number>();
  const add = (id: string, n: number) => weight.set(id, (weight.get(id) ?? 0) + n);
  const tooling = new Set(draft.packages.flatMap(item => item.components.filter(entry => isTooling(entry.key)).map(entry => entry.id)));
  for (const edge of draft.relationships) {
    // What a benchmark or a build script imports says nothing about what the product depends on.
    if (tooling.has(edge.from)) continue;
    add(edge.from, edge.imports); add(edge.to, edge.imports);
    const a = packageOf.get(edge.from), b = packageOf.get(edge.to);
    if (!draft.flat && a && b && a !== b) { add(a, edge.imports); add(b, edge.imports); }
    // An opened folder counts what crosses its edge, as a package does.
    const into = new Set(chain(edge.to)), outOf = new Set(chain(edge.from));
    for (const folder of draft.packages.flatMap(item => item.folders)) if (outOf.has(folder.id) !== into.has(folder.id)) add(folder.id, edge.imports);
  }
  const filesIn = (item: DraftPackage, id: string) => item.components.filter(entry => entry.id === id || entry.id.startsWith(`${id}.`)).reduce((sum, entry) => sum + entry.files.length, 0);
  const ranked = (ids: readonly string[], files: (id: string) => number) => [...ids].sort((a, b) =>
    Number(tooling.has(a)) - Number(tooling.has(b)) || (weight.get(b) ?? 0) - (weight.get(a) ?? 0) || files(b) - files(a) || byText(a, b));
  const minor = new Set<string>();
  // A box that holds a declared start (a script, a main) is where a reader begins: it is never left out of a view. It takes the place of the weakest
  // box shown that is not one.
  // A planned box is kept the same way: it has no files and no arrows yet, and it is the box the person is waiting to see.
  const holdsStart = (item: DraftPackage, id: string) => item.components.some(entry => (entry.id === id || entry.id.startsWith(`${id}.`)) && (entry.planned || entry.files.some(path => starts.has(path))));
  const leftOut = (item: DraftPackage, order: readonly string[], room: number) => {
    const shown = order.slice(0, room), hidden = order.slice(room);
    for (const id of hidden.filter(id => holdsStart(item, id))) {
      const weakest = shown.findLastIndex(other => !holdsStart(item, other));
      if (weakest < 0) break;
      hidden[hidden.indexOf(id)] = shown[weakest]!;
      shown.splice(weakest, 1);
    }
    return hidden;
  };
  if (!draft.flat && draft.packages.length > viewCap) {
    const filesOf = (id: string) => draft.packages.find(item => item.id === id)!.components.reduce((sum, entry) => sum + entry.files.length, 0);
    for (const id of ranked(draft.packages.map(item => item.id), filesOf).slice(viewCap)) minor.add(id);
  }
  // What a view of a set of components also draws: the other packages (or, in one package, the other nodes) they connect to.
  const neighboursOf = (inside: ReadonlySet<string>, drawn: (id: string) => string | undefined) => new Set(draft.relationships
    .filter(edge => inside.has(edge.from) !== inside.has(edge.to)).map(edge => drawn(inside.has(edge.from) ? edge.to : edge.from)).filter(Boolean)).size;
  for (const item of draft.packages) {
    const { members: top, groups } = childrenOf(item);
    const own = new Set(item.components.map(entry => entry.id));
    // The box drawn around the package is one more node.
    const room = Math.max(5, crowdedAbove - 1 - groups.length - neighboursOf(own, id => packageOf.get(id)));
    if (top.length <= room) continue;
    for (const id of leftOut(item, ranked(top, id => filesIn(item, id)), room)) minor.add(id);
  }
  // An opened folder draws all its children as cards (its collections among them) while its view stays readable: the cards, the collections'
  // frames, its own frame and the neighbours drawn, at most `crowdedAbove` in all. Only above that it keeps the strongest and leaves the rest to its
  // "everything" view.
  for (const item of draft.packages) for (const folder of item.folders) {
    const { members, groups } = childrenOf(item, folder.id);
    const inside = new Set(item.components.filter(entry => entry.id.startsWith(`${folder.id}.`)).map(entry => entry.id));
    const room = Math.max(5, crowdedAbove - 1 - groups.length - neighboursOf(inside, drawnIn(chain(folder.id))));
    if (members.length <= room) continue;
    for (const id of leftOut(item, ranked(members, id => filesIn(item, id)), room)) minor.add(id);
  }
  // A collection that holds more than a view can show lists its strongest members and leaves the rest to its "everything" view.
  for (const item of draft.packages) for (const group of item.groups) {
    const members = item.components.filter(entry => entry.group === group.id);
    const room = Math.max(5, crowdedAbove - 1 - neighboursOf(new Set(members.map(entry => entry.id)), id => (packageOf.get(id) === item.id ? id : packageOf.get(id))));
    if (members.length <= room) continue;
    for (const id of leftOut(item, ranked(members.map(entry => entry.id), id => members.find(entry => entry.id === id)!.files.length), room)) minor.add(id);
  }
  const packageEdges = draft.relationships.flatMap(edge => { const a = packageOf.get(edge.from), b = packageOf.get(edge.to); return a && b && a !== b ? [[a, b] as const] : []; });
  const componentCycles = new Map<string, string[][]>();
  for (const item of draft.packages) {
    const own = item.components.map(entry => entry.id), owned = new Set(own);
    const found = loops(own, draft.relationships.filter(edge => owned.has(edge.from) && owned.has(edge.to)).map(edge => [edge.from, edge.to] as const));
    if (found.length) componentCycles.set(item.id, found);
  }
  return { weight, minor, packageCycles: draft.flat ? [] : loops(draft.packages.map(item => item.id), packageEdges), componentCycles };
}

/**
 * The overview's resources past `crowdedAbove` boxes (Phase 7r, decision 2): with the code boxes the overview draws, it keeps the resources the most
 * boxes use (ties by files, then name) up to the room left beside one more box, and folds the rest into that box. Under the cap, or when only one
 * resource would fold, the draft is unchanged.
 */
export function foldResources(draft: Draft, starts: ReadonlySet<string> = new Set()): Draft {
  if (!draft.resources.length) return draft;
  const { minor } = analyse(draft, starts);
  const packageOf = new Map(draft.packages.flatMap(item => item.components.map(entry => [entry.id, item.id] as const)));
  const usedBy = (resource: DraftResource) => new Set(draft.uses.filter(use => use.to === resource.element).map(use => use.from));
  let code = 0, shown: readonly DraftResource[] = draft.resources;
  if (draft.flat && draft.packages.length) {
    const { members, groups } = childrenOf(draft.packages[0]!);
    code = members.filter(id => !minor.has(id)).length + groups.length;
  } else if (draft.packages.length) {
    const packages = new Set(draft.packages.filter(item => !minor.has(item.id)).map(item => item.id));
    code = packages.size;
    shown = draft.resources.filter(resource => !usedBy(resource).size || [...usedBy(resource)].some(id => packages.has(packageOf.get(id) ?? "")));
  }
  if (code + shown.length <= crowdedAbove) return draft;
  const ranked = [...shown].sort((a, b) => usedBy(b).size - usedBy(a).size || b.files.length - a.files.length || byText(a.title, b.title) || byText(a.element, b.element));
  const folded = ranked.slice(Math.max(0, crowdedAbove - code - 1));
  // A fold of one is one box for one box: it saves nothing and renames the resource.
  if (folded.length < 2) return draft;
  const taken = new Set([...draft.packages.flatMap(item => draft.flat ? [...item.components, ...item.folders, ...item.groups].map(entry => entry.id.split(".")[0]!) : [item.id]), ...draft.resources.map(item => item.element)]);
  const id = unique("more_resources", taken);
  const moved = new Map(folded.map(item => [item.element, `${id}.${item.element}`] as const));
  const to = (element: string) => moved.get(element) ?? element;
  return { ...draft, fold: { id, key: "resources:more", title: `${folded.length} more resources`, members: folded.map(item => item.id) },
    resources: draft.resources.map(item => ({ ...item, element: to(item.element) })),
    uses: draft.uses.map(use => ({ ...use, to: to(use.to) })),
    targets: draft.targets.map(target => ({ ...target, instances: target.instances.map(instance => ({ ...instance, element: to(instance.element) })) })) };
}

const loopNote = (found: readonly (readonly string[])[]) => found.length === 1 ? `${found[0]!.length} in one loop.` : `${found.length} loops, the largest of ${Math.max(...found.map(item => item.length))}.`;
const viewName = (id: string) => id.replace(/\./g, "_");
const componentsView = (id: string) => `${viewName(id)}_components`;
const allView = (id: string) => `${viewName(id)}_all_components`;
const nearView = (id: string) => `${viewName(id)}_near`;
const cyclesView = (id: string) => `${viewName(id)}_cycles`;
const usersView = (id: string) => `${viewName(id)}_users`;

/** `behavior`: a `*.behavior.c4` file sits beside the draft, so the views that list every top-level element leave out what it tags `#behavior`. */
export function renderDraft(draft: Draft, lines: ReadonlyMap<string, number> = new Map(), behavior = false, unread: ReadonlySet<string> = new Set(), starts: ReadonlySet<string> = new Set()) {
  const notBehavior = behavior ? ["    exclude * where tag is #behavior"] : [];
  const analysis = analyse(draft, starts);
  const { minor } = analysis;
  const inCycle = new Set([...analysis.componentCycles.values()].flatMap(found => found.flat()));
  const inPackageCycle = new Set(analysis.packageCycles.flat());
  const entries: string[] = [];
  const out: string[] = [generatedMarker, "", "specification {", ...(draft.flat ? [] : ["  element package"]), ...(draft.packages.some(item => item.folders.length) ? ["  element folder"] : []), "  element collection", "  element component", ...(draft.packages.some(item => item.runs) ? ["  element container"] : []), ...tiers.map(tier => `  tag lt${tier}`), "  tag minor", "  tag cycle", "  tag pkgcycle", ...(draft.typesOnly.length ? ["  tag types"] : []), "}", "", "model {"];
  // A resource is its own kind of element, its kind (database, cache …) a tag the viewers draw as the card's word.
  const kinds = [...new Set(draft.resources.map(item => item.kind))].sort(byText);
  if (draft.resources.length) out.splice(out.indexOf("  element component") + 1, 0, "  element resource", ...kinds.map(kind => `  tag ${kind}`));
  // A plain service (one no line ties to this repository's code) is tagged `container`, the word its card says; the closed card of a whole repository
  // and "N other services" are services too and say nothing.
  const plainServices = draft.targets.some(target => target.services.some(item => !item.folded && !item.elements.length));
  if (draft.targets.length) out.splice(out.indexOf("}"), 0, "  deploymentNode target", ...draft.targets.some(target => target.services.some(item => item.elements.length !== 1)) ? ["  deploymentNode service"] : [], ...plainServices ? ["  tag container"] : []);
  // Files in a language the scan does not read are counted and named by language, and the description says their connections are not drawn.
  const languages = (files: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const path of files) counts.set(languageOf(path), (counts.get(languageOf(path)) ?? 0) + 1);
    return [...counts].sort(([a, x], [b, y]) => y - x || byText(a, b)).map(([language, count]) => `${count} ${language}`).join(", ");
  };
  const facts = (files: readonly string[]) => {
    const total = `${(files.reduce((sum, path) => sum + (lines.get(path) ?? 0), 0)).toLocaleString("en-US")} lines`, notRead = files.filter(path => unread.has(path));
    if (!notRead.length) return `${plural(files.length, "file")}, ${total}`;
    if (notRead.length === files.length) return `${languages(notRead)} ${files.length === 1 ? "file" : "files"}, ${total}, not read by the scan: its connections are not drawn`;
    return `${plural(files.length, "file")}, ${total} (${languages(notRead)} not read by the scan)`;
  };
  const said = (note: string | undefined, text: string) => note ? `${note} · ${text}` : text;
  const componentFacts = (entry: DraftComponent) => entry.program ? programFacts(entry) : entry.planned ? "Planned: no files yet." : facts(entry.files);
  // A program says what defines it; its image is its technology, which the inspector shows under the name.
  const technologyLine = (entry: DraftComponent, indent: string) => entry.program?.image ? [`${indent}technology ${quote(entry.program.image)}`] : [];
  const programFacts = (entry: DraftComponent) => `${entry.program!.kind === "service" ? "A compose service" : `A ${entry.program!.kind}`}${entry.files.length ? ` in ${entry.files[0]}` : ""}.`;
  const runsFacts = (item: DraftPackage) => item.runs === "chart" ? `Helm chart in ${item.directory || "the workspace root"}: ${plural(item.components.length, "program")}.` : `Compose file: ${plural(item.components.length, "service")}.`;
  const local = (id: string, parent: string) => parent ? id.slice(parent.length + 1) : id;
  const tagsOf = (id: string, kind: "package" | "component") => [...(minor.has(id) ? ["#minor"] : []), ...(kind === "package" ? (inPackageCycle.has(id) ? ["#pkgcycle"] : []) : (inCycle.has(id) ? ["#cycle"] : []))];
  const tagLine = (id: string, kind: "package" | "component", indent: string) => { const tags = tagsOf(id, kind); return tags.length ? [`${indent}${tags.join(" ")}`] : []; };
  // What a package or an opened folder holds directly: its components, the folders it opened, then its collections.
  const block = (item: DraftPackage, indent: string, parent: string, folder?: DraftFolder) => {
    const result: string[] = [];
    for (const entry of item.components.filter(candidate => !candidate.group && candidate.folder === folder?.id)) result.push(`${indent}${local(entry.id, parent)} = ${entry.program ? "container" : "component"} ${quote(entry.title)} {`, ...tagLine(entry.id, "component", `${indent}  `), ...technologyLine(entry, `${indent}  `), `${indent}  description ${quote(said(entry.note, componentFacts(entry)))}`, `${indent}}`);
    for (const inner of item.folders.filter(candidate => candidate.parent === folder?.id)) {
      result.push(`${indent}${local(inner.id, parent)} = folder ${quote(inner.title)} {`, ...tagLine(inner.id, "component", `${indent}  `), `${indent}  description ${quote(said(inner.note, facts(item.components.filter(entry => entry.id.startsWith(`${inner.id}.`)).flatMap(entry => entry.files))))}`, ...block(item, `${indent}  `, inner.id, inner), `${indent}}`);
    }
    // A collection of small folders says how many folders; one of loose files would only say its file count twice.
    for (const group of item.groups.filter(candidate => candidate.folder === folder?.id)) {
      const members = item.components.filter(candidate => candidate.group === group.id);
      result.push(`${indent}${local(group.id, parent)} = collection ${quote(group.title)} {`, `${indent}  description ${quote(said(group.note, group.kind === "image" ? `${plural(members.length, "program")} that run the image ${members[0]!.program!.image}.` : `${group.kind === "small" ? `${plural(members.length, "folder")}, ` : ""}${facts(members.flatMap(entry => entry.files))}`))}`);
      for (const entry of members) result.push(`${indent}  ${local(entry.id, group.id)} = ${entry.program ? "container" : "component"} ${quote(entry.title)} {`, ...tagLine(entry.id, "component", `${indent}    `), ...technologyLine(entry, `${indent}    `), `${indent}    description ${quote(said(entry.note, componentFacts(entry)))}`, `${indent}  }`);
      result.push(`${indent}}`);
    }
    return result;
  };
  for (const item of draft.packages) {
    if (draft.flat) { out.push(...block(item, "  ", "")); continue; }
    out.push(`  ${item.id} = package ${quote(item.title)} {`, ...tagLine(item.id, "package", "    "), `    description ${quote(said(item.note, item.runs ? runsFacts(item) : `${item.name === item.title ? "" : `${item.name}: `}${facts(item.components.flatMap(entry => entry.files))}`))}`, ...block(item, "    ", item.id), "  }");
  }
  const programOf = new Set(draft.packages.flatMap(item => item.components.filter(entry => entry.program).map(entry => entry.id)));
  const resourceLines = (item: DraftResource) => {
    const engines = item.engines.length > 1 ? ` The drivers name ${item.engines.slice(0, -1).join(", ")} and ${item.engines.at(-1)}.` : "";
    // The packages are its technology, which the inspector shows under the name; the description says how much code reaches it.
    // What infrastructure files say of it, by file; a box only they declare says that no code was found.
    const where = [...new Set(item.declared.map(entry => entry.path))];
    const declared = where.length ? `Declared in ${where.slice(0, 3).join(", ")}${where.length > 3 ? ` and ${where.length - 3} more` : ""}` : "";
    // Programs that name it are its users when no code imports it.
    const programs = new Set(draft.uses.filter(use => use.to === item.element && programOf.has(use.from)).map(use => use.from)).size;
    const facts = item.files.length ? `Imported by ${plural(item.files.length, "file")}.${engines}${declared ? ` ${declared}.` : ""}`
      : programs ? `${declared}; ${plural(programs, "program")} ${programs === 1 ? "names" : "name"} it.` : draft.packages.length ? `${declared}; no code found that uses it.` : `${declared}.`;
    const technology = item.packages.length ? item.packages : [...new Set(item.declared.map(entry => entry.by))];
    return [`  ${item.element.split(".").at(-1)} = resource ${quote(item.title)} {`, `    #${item.kind}`, `    technology ${quote(technology.join(", "))}`,
      `    description ${quote(said(item.note, facts))}`, "  }"];
  };
  const fold = draft.fold, folded = (item: DraftResource) => Boolean(fold && item.element.startsWith(`${fold.id}.`));
  for (const item of draft.resources.filter(item => !folded(item))) out.push(...resourceLines(item));
  // Below the overview a view names the folded resources its own components use, as it did before the fold, rather than the fold's box.
  const unfold = (inside: (id: string) => boolean) => {
    const used = [...new Set(draft.uses.filter(use => inside(use.from) && fold && use.to.startsWith(`${fold.id}.`)).map(use => use.to))].sort(byText);
    return used.length ? [...used.map(id => `    include ${id}`), `    exclude ${fold!.id}`] : [];
  };
  if (fold) out.push(`  ${fold.id} = collection ${quote(fold.title)} {`, `    description ${quote(said(fold.note, "The resources fewer boxes use."))}`,
    ...draft.resources.filter(folded).flatMap(resourceLines).map(line => `  ${line}`), "  }");
  out.push("");
  for (const edge of draft.relationships) {
    const weak = tiers.filter(tier => edge.imports < tier).map(tier => `#lt${tier}`);
    const title = edge.title ?? edge.words;
    const inner = [...(weak.length ? [weak.join(" ")] : []), ...(title ? [`description ${quote(plural(edge.imports, "import"))}`] : [])];
    out.push(`  ${edge.from} -> ${edge.to} ${quote(title ?? plural(edge.imports, "import"))}${inner.length ? ` {\n${inner.map(line => `    ${line}`).join("\n")}\n  }` : ""}`);
  }
  // A pair that only shares types is in the model, so Connects can say so, and in no view (every view excludes `#types`).
  for (const edge of draft.typesOnly) out.push(`  ${edge.from} -> ${edge.to} ${quote(edge.title ?? "types only")} {`, "    #types", `    description ${quote(`${plural(edge.imports, "import")} of types only`)}`, "  }");
  // A use of a resource carries no tier, so no view's thinning hides it.
  // A program's arrow is titled by what names the resource (`secret mailserver_creds`, `depends_on redis`); it has no import count.
  for (const use of draft.uses) out.push(...(use.files ? [`  ${use.from} -> ${use.to} ${quote(use.packages.join(", "))} {`, `    description ${quote(plural(use.files, "file"))}`, "  }"] : [`  ${use.from} -> ${use.to} ${quote(use.packages.join(", "))}`]));
  out.push("}", "", "views {");

  const packageOf = new Map(draft.packages.flatMap(item => item.components.map(entry => [entry.id, item.id] as const)));
  const connected = new Set(draft.relationships.flatMap(edge => [edge.from, edge.to]));
  // LikeC4 wants a view's properties before its predicates.
  const describe = (...sentences: (string | undefined)[]) => { const text = sentences.filter(Boolean).join(" "); return text ? [`    description ${quote(text)}`] : []; };
  const thinNote = (minimum: number) => minimum > 1 ? `Connections with fewer than ${minimum} imports are hidden here. Select a component to see all of its connections.` : undefined;
  const hide = (minimum: number) => minimum > 1 ? [`    exclude * -> * where tag is #lt${minimum}`] : [];
  // The exclusion would take a minor element out of its own view, leaving its children loose with no frame; it is put back (by its full id, which a
  // child of the same name does not shadow).
  const withoutMinor = (scope: string) => ["    exclude * where tag is #minor", ...(minor.has(scope) ? [`    include ${scope}`] : [])];
  // Inside a view scoped to an element, names resolve against that element first, so its children are named locally ("app.loose.app" would
  // find the child `app` and look for `loose` below it); an unscoped view names things in full. A child whose local name starts with the scope's own
  // name (`mealie` in `view of mealie`) names the subject as well, and LikeC4 gives the link to both: that child is named in full.
  const localName = (id: string, scope: string) => { const name = id.slice(scope.length + 1); return name.split(".")[0] === scope.split(".").at(-1) ? id : name; };
  const links = (shown: readonly string[], group: ReadonlySet<string>, scope?: string) => shown.flatMap(id => group.has(id) || connected.has(id)
    ? [`    include ${scope ? localName(id, scope) : id} with {`, `      navigateTo ${group.has(id) ? componentsView(id) : nearView(id)}`, "    }"] : []);

  /**
   * A view shows what is inside its scope plus what that connects to; every other thing is drawn as `drawn(id)` (itself, the collection
   * that holds it when closed, or its package). The weakest connections are hidden until the line count is readable.
   */
  const thinned = (inScope: (id: string) => boolean, drawn: (id: string) => string | undefined, members: readonly string[]) => {
    const relevant = draft.relationships.filter(edge => inScope(edge.from) || inScope(edge.to));
    const nodes = new Set([...members, ...relevant.flatMap(edge => [drawn(edge.from), drawn(edge.to)])].filter(Boolean));
    return thinning(nodes.size, minimum => new Set(relevant.filter(edge => edge.imports >= minimum)
      .flatMap(edge => { const from = drawn(edge.from), to = drawn(edge.to); return from && to && from !== to ? [`${from}\0${to}`] : []; })).size);
  };
  const groupView = (item: DraftPackage, group: DraftGroup, drawnOutside: (id: string) => string | undefined, title = draft.flat ? group.title : `${item.title} / ${group.title}`) => {
    const inGroup = new Set(item.components.filter(entry => entry.group === group.id).map(entry => entry.id));
    const shown = [...inGroup].filter(id => !minor.has(id)).sort(byText);
    const minimum = thinned(id => inGroup.has(id), id => minor.has(id) ? undefined : inGroup.has(id) ? id : drawnOutside(id), shown);
    const result = ["", `  view ${componentsView(group.id)} of ${group.id} {`, `    title ${quote(title)}`, ...describe(hidden(inGroup.size - shown.length, allView(group.id)), thinNote(minimum)), "    include *", ...unfold(id => inGroup.has(id)), ...links(shown, new Set(), group.id),
      ...(shown.length < inGroup.size ? withoutMinor(group.id) : []), ...hide(minimum), "    autoLayout LeftRight", "  }"];
    if (shown.length < inGroup.size) {
      entries.push(allView(group.id));
      const all = thinned(id => inGroup.has(id), id => inGroup.has(id) ? id : drawnOutside(id), [...inGroup]);
      result.push("", `  view ${allView(group.id)} of ${group.id} {`, `    title ${quote(`${title} / everything`)}`, ...describe(thinNote(all)), "    include *", ...unfold(id => inGroup.has(id)), ...links([...inGroup].sort(byText), new Set(), group.id), ...hide(all), "    autoLayout LeftRight", "  }");
    }
    return result;
  };
  // The neighbourhood of one component: what it uses and what uses it. A hub with more neighbours than a view can show lists its
  // strongest and says how many were left out.
  const nearViews = () => draft.packages.flatMap(item => item.components.filter(entry => connected.has(entry.id)).flatMap(entry => {
    const own = packageOf.get(entry.id);
    const drawn = (id: string) => id === entry.id ? id : packageOf.get(id) === own ? id : packageOf.get(id);
    const strength = new Map<string, number>();
    for (const edge of draft.relationships) {
      const other = edge.from === entry.id ? edge.to : edge.to === entry.id ? edge.from : undefined, node = other && drawn(other);
      if (node) strength.set(node, (strength.get(node) ?? 0) + edge.imports);
    }
    const neighbours = [...strength.keys()].sort((a, b) => strength.get(b)! - strength.get(a)! || byText(a, b));
    const title = quote(`${draft.flat ? "" : `${item.title} / `}${entry.title}`);
    if (neighbours.length <= viewCap) {
      const minimum = thinned(id => id === entry.id, drawn, [entry.id]);
      return ["", `  view ${nearView(entry.id)} of ${entry.id} {`, `    title ${title}`, ...describe(`What ${entry.title} uses and what uses it.`, thinNote(minimum)), "    include *", ...unfold(id => id === entry.id), ...hide(minimum), "    autoLayout LeftRight", "  }"];
    }
    const kept = neighbours.slice(0, viewCap), keptSet = new Set([entry.id, ...kept]);
    const shown = (minimum: number) => new Set(draft.relationships.filter(edge => edge.imports >= minimum).flatMap(edge => { const a = drawn(edge.from), b = drawn(edge.to); return a && b && a !== b && keptSet.has(a) && keptSet.has(b) ? [`${a}\0${b}`] : []; })).size;
    const minimum = thinning(keptSet.size, shown);
    // Listed by name rather than scoped (excluding names inside a scoped view resolves them against the scope first); a viewer finds the
    // subject of such a view from its id, `<component>_near`.
    return ["", `  view ${nearView(entry.id)} {`, `    title ${title}`, ...describe(`What ${entry.title} uses and what uses it: the ${viewCap} strongest of ${neighbours.length} neighbours.`, thinNote(minimum)), `    include ${entry.id}`, ...kept.map(id => `    include ${id}`), ...hide(minimum), "    autoLayout LeftRight", "  }"];
  }));
  // Who uses a resource (plan phase-r3-who-uses-this.md): the resource and every box whose code or infrastructure leads to it, each inside its
  // package. Past the cap the users are drawn by the collection that holds them, then by package. A resource nothing uses has no such view.
  const componentOf = new Map(draft.packages.flatMap(item => item.components.map(entry => [entry.id, entry] as const)));
  const usersOf = (resource: DraftResource) => [...new Set(draft.uses.filter(use => use.to === resource.element).map(use => use.from))].sort(byText);
  const usersViews = () => draft.resources.flatMap(resource => {
    const users = usersOf(resource);
    if (!users.length) return [];
    const levels = [(id: string) => id, (id: string) => componentOf.get(id)?.group ?? id, ...(draft.flat ? [] : [(id: string) => packageOf.get(id) ?? id])];
    const level = levels.findIndex(drawn => new Set(users.map(drawn)).size <= viewCap), chosen = level < 0 ? levels.length - 1 : level;
    const boxes = [...new Set(users.map(levels[chosen]!))].sort(byText);
    const frames = draft.flat || chosen === 2 ? [] : [...new Set(users.map(id => packageOf.get(id)!))].sort(byText);
    const noun = users.every(id => componentOf.get(id)?.program) ? "program" : "component";
    const folded = chosen === 0 ? "" : chosen === 2 ? " They are drawn by package to fit." : noun === "program" ? " Programs that run one image are drawn as one box to fit." : " Components in one collection are drawn as one box to fit.";
    return ["", `  view ${usersView(resource.element)} of ${resource.element} {`, `    title ${quote(`Who uses ${resource.title}`)}`,
      ...describe(`${plural(users.length, noun)} ${users.length === 1 ? "uses" : "use"} ${resource.title}.${folded}`), `    include ${resource.element}`,
      ...frames.map(id => `    include ${id}`), ...boxes.map(id => `    include ${id}`),
      // Only the arrows into the resource: what the users import from each other is one Enter away on each of them.
      "    exclude * -> *", ...boxes.map(id => `    include ${id} -> ${resource.element}`), "    autoLayout LeftRight", "  }"];
  });
  const resourceInclude = (resource: DraftResource) => usersOf(resource).length
    ? [`    include ${resource.element} with {`, `      navigateTo ${usersView(resource.element)}`, "    }"] : [`    include ${resource.element}`];
  // In an overview the folded resources are their one box, which opens the view of every resource.
  const foldView = fold && `${viewName(fold.id)}_all`;
  const overviewInclude = (resources: readonly DraftResource[]) => [...resources.filter(item => !folded(item)).flatMap(resourceInclude),
    ...fold && resources.some(folded) ? [`    include ${fold.id} with {`, `      navigateTo ${foldView}`, "    }"] : []];
  const foldViews = () => fold ? ["", `  view ${foldView} of ${fold.id} {`, "    title 'Resources'", ...describe("Every resource the code talks to."), ...draft.resources.flatMap(resourceInclude), "    autoLayout LeftRight", "  }"] : [];
  const proofNote = (proof: readonly { complete: boolean }[]) => proof.some(item => !item.complete) ? "Each member is shown with the shortest way back to itself; only the strongest lines are drawn, the rest are in the model." : "Each member is shown with the shortest way back to itself.";
  const hidden = (count: number, all: string) => count ? `${plural(count, "smaller one")} ${count === 1 ? "is" : "are"} not shown here; ${all} lists everything.` : undefined;
  const places = placesOf(draft);
  const foldered = new Set(draft.packages.flatMap(item => item.components.filter(entry => entry.folder).map(entry => entry.id)));
  // A component inside an opened folder is drawn on the folder (or the child of it that holds it); it is hidden only when that box is.
  const gone = (drawn: (id: string) => string | undefined) => (id: string) => foldered.has(id) ? minor.has(drawn(id) ?? "") : minor.has(id);
  const readIn = (files: readonly string[]) => files.filter(path => !unread.has(path)).length;
  const filesUnder = (item: DraftPackage, id?: string) => item.components.filter(entry => !id || entry.id.startsWith(`${id}.`)).flatMap(entry => entry.files);
  /** An opened folder's own view, drawn as a package's is, with its strongest children as cards and the rest in its "everything" view. */
  const folderViews = (item: DraftPackage, folder: DraftFolder) => {
    const scope = places.chain(folder.id), drawn = places.drawnIn(scope);
    const inside = (id: string) => places.chain(id).includes(folder.id) && id !== folder.id;
    const { members, groups, folders } = childrenOf(item, folder.id);
    const shown = members.filter(id => !minor.has(id));
    const thin = shown.length < members.length;
    const drawnShown = (id: string) => { const node = drawn(id); return node && thin && minor.has(node) ? undefined : node; };
    const minimum = thinned(inside, drawnShown, [...shown, ...groups]);
    const holder = folder.parent ? item.folders.find(other => other.id === folder.parent)! : undefined;
    const why = folder.opened
      ? `Opened by the draft: it holds ${readIn(filesUnder(item, folder.id)).toLocaleString("en-US")} of the ${readIn(filesUnder(item, holder?.id)).toLocaleString("en-US")} files the scan reads in ${holder ? holder.title : draft.flat ? "the workspace" : item.title}.`
      : "Opened by a split in the overlay.";
    const result = ["", `  view ${componentsView(folder.id)} of ${folder.id} {`, `    title ${quote(folder.title)}`, ...describe(why, hidden(members.length - shown.length, allView(folder.id)), thinNote(minimum)), "    include *", ...unfold(inside),
      ...links(shown, new Set(folders), folder.id), ...links(groups, new Set(groups), folder.id), ...(thin ? withoutMinor(folder.id) : []), ...hide(minimum), "    autoLayout LeftRight", "  }"];
    if (thin) {
      entries.push(allView(folder.id));
      const all = thinned(inside, drawn, [...members, ...groups]);
      result.push("", `  view ${allView(folder.id)} of ${folder.id} {`, `    title ${quote(`${folder.title} / everything`)}`, ...describe(why, thinNote(all)), "    include *", ...unfold(inside), ...links(members, new Set(folders), folder.id), ...links(groups, new Set(groups), folder.id), ...hide(all), "    autoLayout LeftRight", "  }");
    }
    for (const group of item.groups.filter(candidate => candidate.folder === folder.id)) result.push(...groupView(item, group, places.drawnIn(places.chain(group.id)), `${folder.title} / ${group.title}`));
    return result;
  };

  if (!draft.packages.length) {
    // Infrastructure only: no code to draw, so the one view is what it runs.
    out.push("  view index {", "    title 'Resources'", ...describe("No code the scan reads: these are what the infrastructure files declare."), ...overviewInclude(draft.resources), "    autoLayout LeftRight", "  }");
  } else if (draft.flat) {
    const item = draft.packages[0]!;
    const drawn = places.drawnIn([]);
    const { members: top, groups, folders } = childrenOf(item);
    const shown = top.filter(id => !minor.has(id)), hiddenHere = gone(drawn);
    const drawnShown = (id: string) => hiddenHere(id) ? undefined : drawn(id);
    const minimum = thinned(() => true, drawnShown, [...shown, ...groups]);
    out.push("  view index {", `    title ${item.runs ? quote(item.title) : "'Components'"}`, ...describe(hidden(top.length - shown.length, "all_components"), thinNote(minimum)), "    include *", ...links(shown, new Set(folders)), ...links(groups, new Set(groups)), ...(top.length > shown.length ? ["    exclude * where tag is #minor"] : []), ...notBehavior, ...hide(minimum), "    autoLayout LeftRight", "  }");
    if (top.length > shown.length) {
      entries.push("all_components");
      const all = thinned(() => true, drawn, [...top, ...groups]);
      out.push("", "  view all_components {", "    title 'All components'", ...describe(thinNote(all)), "    include *", ...links(top, new Set(folders)), ...links(groups, new Set(groups)), ...notBehavior, ...hide(all), "    autoLayout LeftRight", "  }");
    }
    for (const group of item.groups.filter(candidate => !candidate.folder)) out.push(...groupView(item, group, drawn));
    for (const folder of item.folders) out.push(...folderViews(item, folder));
    if (analysis.componentCycles.size) {
      entries.push("cycles");
      const found = [...analysis.componentCycles.values()].flat();
      const proof = found.map(loop => witness(loop, draft.relationships));
      out.push("", "  view cycles {", "    title 'Import cycles'", ...describe(`${loopNote(found)} Components that import each other in a loop.`, proofNote(proof)), ...proof.flatMap(item => item.edges.map(edge => `    include ${edge.from} -> ${edge.to}`)), "    autoLayout LeftRight", "  }");
    }
  } else {
    const shownPackages = draft.packages.filter(item => !minor.has(item.id));
    const across = (ids: ReadonlySet<string>) => (n: number) => new Set(draft.relationships.filter(edge => edge.imports >= n).flatMap(edge => { const a = packageOf.get(edge.from), b = packageOf.get(edge.to); return a && b && a !== b && ids.has(a) && ids.has(b) ? [`${a}\0${b}`] : []; })).size;
    // The overview draws the packages, what they talk to, and what only the infrastructure declares (no package of its own would show it).
    const include = (items: readonly DraftPackage[]) => [...items.flatMap(item => [`    include ${item.id} with {`, `      navigateTo ${componentsView(item.id)}`, "    }"]),
      ...overviewInclude(draft.resources.filter(resource => !draft.uses.some(use => use.to === resource.element) || draft.uses.some(use => use.to === resource.element && items.some(item => packageOf.get(use.from) === item.id))))];
    const apart = thinning(shownPackages.length, across(new Set(shownPackages.map(item => item.id))));
    out.push("  view index {", "    title 'Packages'", ...describe(hidden(draft.packages.length - shownPackages.length, "all_packages"), thinNote(apart)), ...include(shownPackages), ...hide(apart), "    autoLayout LeftRight", "  }");
    if (shownPackages.length < draft.packages.length) {
      entries.push("all_packages");
      const everything = thinning(draft.packages.length, across(new Set(draft.packages.map(item => item.id))));
      out.push("", "  view all_packages {", "    title 'All packages'", ...describe(thinNote(everything)), ...include(draft.packages), ...hide(everything), "    autoLayout LeftRight", "  }");
    }
    if (analysis.packageCycles.length) {
      entries.push("cycles");
      // Between packages a line is the sum of the imports under it.
      const lines = new Map<string, { from: string; to: string; imports: number }>();
      for (const edge of draft.relationships) {
        const from = packageOf.get(edge.from), to = packageOf.get(edge.to);
        if (from && to && from !== to) { const key = `${from}\0${to}`; lines.set(key, { from, to, imports: (lines.get(key)?.imports ?? 0) + edge.imports }); }
      }
      const proof = analysis.packageCycles.map(loop => witness(loop, [...lines.values()]));
      out.push("", "  view cycles {", "    title 'Package cycles'", ...describe(`${loopNote(analysis.packageCycles)} Packages that import each other in a loop.`, proofNote(proof)), ...proof.flatMap(item => item.edges.map(edge => `    include ${edge.from} -> ${edge.to}`)), "    autoLayout LeftRight", "  }");
    }
    for (const item of draft.packages) {
      const own = new Set(item.components.map(entry => entry.id));
      const drawn = places.drawnIn([item.id]);
      const { members: top, groups, folders } = childrenOf(item);
      const shown = top.filter(id => !minor.has(id)), hiddenHere = gone(drawn);
      const drawnShown = (id: string) => hiddenHere(id) || minor.has(packageOf.get(id) ?? "") ? undefined : drawn(id);
      const minimum = thinned(id => own.has(id), drawnShown, [...shown, ...groups]);
      out.push("", `  view ${componentsView(item.id)} of ${item.id} {`, `    title ${quote(item.title)}`, ...describe(hidden(top.length - shown.length, allView(item.id)), thinNote(minimum)), "    include *", ...unfold(id => own.has(id)), ...links(shown, new Set(folders), item.id), ...links(groups, new Set(groups), item.id),
        ...(top.length > shown.length || draft.packages.some(other => minor.has(other.id)) ? withoutMinor(item.id) : []), ...hide(minimum), "    autoLayout LeftRight", "  }");
      if (top.length > shown.length) {
        entries.push(allView(item.id));
        const all = thinned(id => own.has(id), drawn, [...top, ...groups]);
        out.push("", `  view ${allView(item.id)} of ${item.id} {`, `    title ${quote(`${item.title} / everything`)}`, ...describe(thinNote(all)), "    include *", ...unfold(id => own.has(id)), ...links(top, new Set(folders), item.id), ...links(groups, new Set(groups), item.id), ...hide(all), "    autoLayout LeftRight", "  }");
      }
      for (const group of item.groups.filter(candidate => !candidate.folder)) out.push(...groupView(item, group, drawn));
      for (const folder of item.folders) out.push(...folderViews(item, folder));
      if (analysis.componentCycles.has(item.id)) {
        entries.push(cyclesView(item.id));
        const proof = analysis.componentCycles.get(item.id)!.map(loop => witness(loop, draft.relationships));
        out.push("", `  view ${cyclesView(item.id)} {`, `    title ${quote(`${item.title} / import cycles`)}`, ...describe(`${loopNote(analysis.componentCycles.get(item.id)!)} Components that import each other in a loop.`, proofNote(proof)), ...proof.flatMap(entry => entry.edges.map(edge => `    include ${edge.from} -> ${edge.to}`)), "    autoLayout LeftRight", "  }");
      }
    }
  }
  out.push(...nearViews(), ...foldViews(), ...usersViews(), "}", "");
  // Where it runs: a frame per file, an instance per resource it runs. Open while the whole is readable; past that each frame is one closed box
  // that opens its own view. A frame is included with `.*`: `.**` would leave out every box that has no arrow. Kept apart from `out`: the
  // types-only exclusion below is for the model's views, not these.
  const runsView: string[] = [], runs: string[] = [];
  if (draft.targets.length) {
    const what = { compose: "Compose file", chart: "Helm chart", terraform: "Terraform", procfile: "", systemd: "systemd unit", kubernetes: "Kubernetes manifest" } as const;
    // Every box drawn counts, the frames too.
    const opened = (item: DraftService) => !item.folded && !item.whole && item.elements.length > 1;
    const drawn = (target: DraftTarget) => 1 + target.instances.length + target.services.filter(item => !item.folded).reduce((sum, item) => sum + (opened(item) ? 1 + item.elements.length : 1), 0) + (target.services.some(item => item.folded) ? 1 : 0);
    const total = draft.targets.reduce((sum, target) => sum + drawn(target), 0), crowded = total > crowdedAbove;
    const frameView = (target: DraftTarget) => `runs_${target.id}`;
    // A frame and what is in it, a service of several boxes with its cards: `.*` one level at a time, as `.**` would leave out what has no arrow.
    const contents = (target: DraftTarget) => [target.id, `${target.id}.*`, ...target.services.filter(opened).map(item => `${target.id}.${item.id}.*`)].join(", ");
    const arrows: string[] = [];
    runs.push("deployment {");
    for (const target of draft.targets) {
      const tied = target.services.filter(item => item.elements.length).length, plain = target.services.filter(item => !item.elements.length);
      const counted = [plural(target.instances.length, "resource"), ...(tied ? [`${plural(tied, "service")} of this repository's code`] : []), ...(plain.length ? [`${plural(plain.length, "other service")}`] : [])].filter(text => !text.startsWith("0 "));
      runs.push(`  target ${target.id} ${quote(target.title)} {`, `    description ${quote(said(target.note, `${target.format === "procfile" ? "" : `${what[target.format]} `}${target.path === "." ? "at the workspace root" : target.path}: runs ${counted.join(", ")}.`))}`);
      for (const instance of target.instances) runs.push(...instance.title ? [`    ${instance.id} = instanceOf ${instance.element} {`, `      title ${quote(instance.title)}`, "    }"] : [`    ${instance.id} = instanceOf ${instance.element}`]);
      for (const service of target.services.filter(item => !item.folded)) {
        if (service.elements.length === 1) runs.push(`    ${service.id} = instanceOf ${service.elements[0]} {`, `      title ${quote(service.title)}`, `      description ${quote(said(service.note, `Service ${service.name}: ${service.by}.`))}`, "    }");
        else if (service.elements.length) {
          const inner = new Set<string>();
          runs.push(`    service ${service.id} ${quote(service.title)} {`, `      description ${quote(said(service.note, `Service ${service.name}: ${service.by}${service.whole ? "; the whole repository" : ""}.`))}`, ...service.elements.map(element => `      ${unique(slug(element.split(".").at(-1)!), inner)} = instanceOf ${element}`), "    }");
        } else {
          runs.push(`    service ${service.id} ${quote(service.title)} {`, "      #container", `      description ${quote(said(service.note, `Service ${service.name}, ${service.by}: no line here says which code it runs.`))}`, ...(service.image ? [`      technology ${quote(service.image)}`] : []), "    }");
          for (const use of service.uses ?? []) arrows.push(`  ${target.id}.${service.id} -> ${target.id}.${use.to} ${quote(use.by)}`);
        }
      }
      const folded = target.services.filter(item => item.folded);
      if (folded.length) {
        const id = unique("other_services", new Set([...target.instances.map(item => item.id), ...target.services.map(item => item.id)]));
        runs.push(`    service ${id} ${quote(`${plural(folded.length, "other service")}`)} {`, `      description ${quote(`${folded.map(item => item.name).join(", ")}.`)}`, "    }");
      }
      runs.push("  }");
    }
    runs.push(...arrows, "}", "");
    // The view sits directly after the overview, so the viewers list it there. With several frames open, the model's relationships would be drawn
    // between them (a backend in one file to the database of another): each pair is left out.
    const across = crowded ? [] : draft.targets.flatMap(from => draft.targets.filter(to => to !== from).map(to => `    exclude ${from.id}.** -> ${to.id}.**`));
    runsView.push("", "  deployment view runs {", "    title 'Where it runs'",
      ...describe(`${plural(draft.targets.length, "file")} that ${draft.targets.length === 1 ? "runs" : "run"} something, each with what it runs.`, crowded ? "Each opens its own view." : undefined),
      ...draft.targets.flatMap(target => crowded ? [`    include ${target.id} with {`, `      navigateTo ${frameView(target)}`, "    }"] : [`    include ${contents(target)}`]), ...across, "    autoLayout LeftRight", "  }");
    if (crowded) {
      runs.push("views {");
      for (const target of draft.targets) runs.push(`  deployment view ${frameView(target)} {`, `    title ${quote(target.title)}`, `    include ${contents(target)}`, "    autoLayout LeftRight", "  }");
      runs.push("}", "");
    }
    entries.push("runs");
  }
  // Every view leaves out the pairs that only share types; each view ends with its layout line, so the exclusion goes just before it.
  const views = out.indexOf("views {");
  const text = draft.typesOnly.length ? out.flatMap((line, index) => index > views && line.startsWith("    autoLayout") ? ["    exclude * -> * where tag is #types", line] : [line]) : out;
  // The overview is the first view written; it ends at the first closing line after it.
  const after = text.indexOf("  }", text.indexOf("  view index {")) + 1;
  return { text: [...text.slice(0, after), ...runsView, ...text.slice(after), ...runs].join("\n"), entries };
}

/** What each frame runs, as the mapping and the scorer read it: the target's path, the service's name, the boxes it is an instance of, and the evidence. */
export const runsOf = (draft: Draft) => draft.targets.flatMap(target => [...target.instances.map(instance => ({ target: target.path, name: instance.name, elements: [instance.element], by: instance.by })),
  ...target.services.map(service => ({ target: target.path, name: service.name, elements: [...service.elements], by: service.by }))]);

/** The human decisions in an overlay, one comparable line each. */
const pinsOf = (overlay: Overlay | undefined) => new Map<string, string>([
  ...Object.entries(overlay?.elements ?? {}).filter(([, entry]) => entry.by === "human").map(([key, entry]) => [`element '${key}'`, JSON.stringify(entry)] as const),
  ...(overlay?.merges ?? []).filter(item => item.by === "human").map(item => [`merge '${item.title}'`, JSON.stringify(item)] as const),
  ...(overlay?.splits ?? []).filter(item => item.by === "human").map(item => [`split '${item.key}'`, JSON.stringify(item)] as const),
  ...(overlay?.relationships ?? []).filter(item => item.by === "human").map(item => [`relationship '${item.from}' → '${item.to}'`, JSON.stringify(item)] as const),
]);

/** Human pins that were in the last commit's overlay and are now different or gone. Nothing is enforced: the person decides whether the change is theirs. */
export const changedPins = (committed: Overlay | undefined, current: Overlay | undefined) => {
  const now = pinsOf(current);
  return [...pinsOf(committed)].filter(([name, text]) => now.get(name) !== text).map(([name]) => `${name} (pinned by a human) differs from the last commit or is gone`);
};

/** Where `draft` records each element's overlay key (id → key), for the viewer's name and map editing. */
export const keysPath = join(".cache", "pathlight", "keys.json");
/** A model file of a person's own in `.pathlight/`: any `.c4` but the drawn model and the `*.behavior.c4` flows an agent writes beside it. */
export const isOwnModelFile = (name: string) => /\.(c4|likec4)$/.test(name) && name !== modelFile && !/\.behavior\.(c4|likec4)$/.test(name);
/**
 * The person's own model files beside a drawn map (backlog 11): the map is then theirs, `refresh` stops redrawing it and `check` says why. None when
 * the model is not drawn (a person's map is never redrawn anyway) or there is none.
 */
export const ownModelsBeside = (root: string) => Effect.gen(function* () {
  const model = yield* io("Draft.drawn", () => readFile(join(homeOf(root), modelFile), "utf8")).pipe(Effect.option);
  if (model._tag === "None" || !model.value.startsWith(generatedMarker)) return [] as string[];
  const names = yield* io("Draft.own", () => readdir(homeOf(root))).pipe(Effect.catch(() => Effect.succeed([] as string[])));
  return names.filter(isOwnModelFile).sort().map(name => `${home}/${name}`);
});
/** The names the files that run things gave at the last draw (`namesWhereItRuns`). */
export const runsReadPath = join(".cache", "pathlight", "runs-read.json");

/**
 * Names and notes for a draft, kept apart from the generated model so a rerun never loses them. Each entry is keyed by what the code is (the
 * package directory, the folder path, the file path, or `<directory>#small` / `<directory>#loose` for a collection), not by the generated id, so
 * it keeps applying when an id changes. An entry whose key matches nothing is reported, never silently kept.
 */
const Words = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max), Schema.isPattern(/^[^\x00-\x1f\x7f]+$/));
const Key = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024), Schema.isPattern(/^[^\x00-\x1f\x7f]+$/));
/** Who made the decision. A `human` entry is a pin: tools and agents leave it alone, and `draft` reports one that differs from the last commit. */
const By = Schema.optionalKey(Schema.Literals(["human", "agent"]));
export const Overlay = Schema.Struct({
  version: Schema.Literal(1),
  elements: Schema.Record(Key, Schema.Struct({ title: Schema.optionalKey(Words(60)), note: Schema.optionalKey(Words(300)), by: By })).check(Schema.isMaxProperties(4096)),
  /** Folders (by path) that are really one component, drawn as one top-level component with this title. */
  merges: Schema.optionalKey(Schema.Array(Schema.Struct({ title: Words(60), keys: Schema.Array(Key).check(Schema.isMinLength(2), Schema.isMaxLength(32)), by: By })).check(Schema.isMaxLength(256))),
  /** A folder (by path) that is several: one component per subfolder, and one for the files directly in it. */
  splits: Schema.optionalKey(Schema.Array(Schema.Struct({ key: Key, by: By })).check(Schema.isMaxLength(256))),
  /** A label for a relationship that imports already support (the count stays in its description). */
  relationships: Schema.optionalKey(Schema.Array(Schema.Struct({ from: Key, to: Key, title: Words(60), by: By })).check(Schema.isMaxLength(1024))),
  /**
   * Folders the agent declared before writing them (`pathlight plan --new`), by path, with their name: drawn as a planned box where the folder will sit.
   * When files land there the name moves to `elements` and the folder to `standalone`.
   */
  planned: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Key, title: Words(60), note: Schema.optionalKey(Words(300)), by: By })).check(Schema.isMaxLength(64))),
  /** Folders (by path) that are always their own box, even with fewer files than "small folders" holds: a planned box stays one once built. */
  standalone: Schema.optionalKey(Schema.Array(Schema.Struct({ key: Key, by: By })).check(Schema.isMaxLength(256))),
});
export interface Overlay extends Schema.Schema.Type<typeof Overlay> {}

/** Applies an overlay to a draft. Titles and notes change; ids, files, globs and relationships never do. `unknown` lists keys that matched nothing. */
export function applyOverlay(draft: Draft, overlay: Overlay): { draft: Draft; unknown: string[] } {
  const used = new Set<string>();
  const planned = new Map((overlay.planned ?? []).map(item => [item.path, item] as const));
  const over = <T extends { key: string; title: string; note?: string }>(item: T): T => {
    const entry = overlay.elements[item.key] ?? planned.get(item.key);
    if (!entry) return item;
    used.add(item.key);
    return { ...item, ...(entry.title ? { title: entry.title } : {}), ...(entry.note ? { note: entry.note } : {}) };
  };
  const packages = draft.packages.map(item => ({ ...over(item), components: item.components.map(over), groups: item.groups.map(over), folders: item.folders.map(over) }));
  return { draft: { ...draft, packages, resources: draft.resources.map(over), ...draft.fold ? { fold: over(draft.fold) } : {}, targets: draft.targets.map(target => ({ ...over(target), services: target.services.map(over) })) }, unknown: Object.keys(overlay.elements).filter(key => !used.has(key)).sort() };
}

/** The name another language's manifest gives its package: a Go module (its last path segment), a Rust crate, a Python project. */
const otherManifests: Record<string, (text: string) => string | undefined> = {
  "go.mod": text => /^module\s+(\S+)/m.exec(text)?.[1]?.split("/").at(-1),
  "Cargo.toml": text => /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(text)?.[1],
  "pyproject.toml": text => /^\[(?:project|tool\.poetry)\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(text)?.[1],
};

/**
 * The manifests of a workspace that name a package: where one package ends and the next begins. `package.json` first; a Go module, Rust crate or
 * Python project is a package too, so code in another language is drawn as its own package rather than as a folder of whatever package holds it.
 */
export const readManifests = Effect.fn("Draft.manifests")(function* (root: string, paths: readonly string[]) {
  const manifests: Manifest[] = [];
  const directoryOf = (path: string) => posix.dirname(path) === "." ? "" : posix.dirname(path);
  const keys = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
  for (const path of paths.filter(item => basename(item) === "package.json" && !item.includes("node_modules/"))) {
    const parsed = yield* io("Draft.manifest", () => readFile(join(root, path), "utf8")).pipe(Effect.flatMap(json), Effect.option);
    const value = parsed._tag === "Some" && parsed.value && typeof parsed.value === "object" ? parsed.value as Record<string, unknown> : undefined;
    if (!value || typeof value.name !== "string") continue;
    const starts: Start[] = [...keys(value.scripts).map(name => ({ name, kind: "script" as const, by: `${path} script ${name}` })),
      ...(typeof value.bin === "string" ? [value.name.split("/").at(-1)!] : keys(value.bin)).map(name => ({ name, kind: "binary" as const, by: `${path} bin ${name}` }))];
    manifests.push({ directory: directoryOf(path), name: value.name, ...(starts.length ? { starts } : {}) });
  }
  for (const path of paths.filter(item => basename(item) in otherManifests && !item.includes("node_modules/"))) {
    if (manifests.some(item => item.directory === directoryOf(path))) continue;
    const text = yield* io("Draft.manifest", () => readFile(join(root, path), "utf8")).pipe(Effect.option);
    const name = text._tag === "Some" ? otherManifests[basename(path)]!(text.value) : undefined;
    if (!name || text._tag !== "Some") continue;
    const starts = startsIn(path, text.value, name, paths);
    manifests.push({ directory: directoryOf(path), name, ...(starts.length ? { starts } : {}) });
  }
  return manifests;
});

/** A start a manifest declares by name (Phase 7, rung 3): a binary a command runs by its name, or a script a package manager runs (`yarn start`). */
export interface Start { readonly name: string; readonly kind: "binary" | "script"; readonly by: string }
export interface Manifest { readonly directory: string; readonly name: string; readonly starts?: readonly Start[] }

/** A Rust crate's binaries as Cargo names them (each `[[bin]]`, the crate itself for `src/main.rs`, `src/bin/NAME`), a Python project's scripts. */
const startsIn = (path: string, text: string, name: string, paths: readonly string[]): Start[] => {
  let parsed: Record<string, unknown> = {};
  try { parsed = Bun.TOML.parse(text) as Record<string, unknown>; } catch { return []; }
  const table = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const at = (rel: string) => posix.join(posix.dirname(path), rel);
  if (basename(path) === "Cargo.toml") {
    const bins = (Array.isArray(parsed.bin) ? parsed.bin : []).map(entry => table(entry).name).filter((item): item is string => typeof item === "string");
    if (table(parsed.package).autobins !== false) {
      if (paths.includes(at("src/main.rs"))) bins.push(name);
      for (const item of paths.filter(other => other.startsWith(at("src/bin/")))) { const found = /^([^/]+?)(\.rs|\/main\.rs)$/.exec(item.slice(at("src/bin/").length))?.[1]; if (found) bins.push(found); }
    }
    return [...new Set(bins)].map(bin => ({ name: bin, kind: "binary", by: `${path} bin ${bin}` }));
  }
  if (basename(path) === "pyproject.toml") {
    const scripts = [...Object.keys(table(table(parsed.project).scripts)), ...Object.keys(table(table(table(parsed.tool).poetry).scripts))];
    return [...new Set(scripts)].map(script => ({ name: script, kind: "binary", by: `${path} script ${script}` }));
  }
  return [];
};

/**
 * The drawn files the scan could not read, by language ("32 Zig, 7 Go files"), or "" when there are none: the boxes are there, the arrows to and
 * from them are not, and a person must be told so rather than read a quiet picture as complete.
 */
export function unreadSummary(draft: Draft, unread: ReadonlySet<string>) {
  const counts = new Map<string, number>();
  for (const path of draft.packages.flatMap(item => item.components.flatMap(entry => entry.files)).filter(path => unread.has(path))) counts.set(languageOf(path), (counts.get(languageOf(path)) ?? 0) + 1);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return total ? `${[...counts].sort(([a, x], [b, y]) => y - x || byText(a, b)).map(([language, count]) => `${count} ${language}`).join(", ")} ${total === 1 ? "file" : "files"}` : "";
}

/** Line counts of the files the scan does not read, which it therefore did not count. */
export const unreadLines = Effect.fn("Draft.unreadLines")(function* (root: string, unread: readonly string[]) {
  const counted = yield* Effect.forEach(unread, path => io("Draft.lines", () => readFile(join(root, path), "utf8")).pipe(
    Effect.map(text => [[path, text.split("\n").length - (text.endsWith("\n") ? 1 : 0)] as const]), Effect.catch(() => Effect.succeed([]))), { concurrency: 16 });
  return counted.flat();
});

/**
 * A database's own files: its schema, which no component claims because the scan does not read it (`*.sql`, `*.prisma`). An agent editing a migration
 * written in SQL lights the database; code that calls it lights the code (plan phase-r-resources.md, decision 5). Only with one SQL database to give
 * them to, and only patterns that match a file the picture keeps.
 */
export function schemaMappings(draft: Draft, paths: readonly string[]) {
  const databases = draft.resources.filter(item => item.sql);
  if (databases.length !== 1) return [];
  const kept = paths.filter(path => !outside.some(item => item.pattern.test(path)) && !path.startsWith(".pathlight/"));
  return ["**/*.sql", "**/*.prisma"].filter(glob => { const pattern = new Bun.Glob(glob); return kept.some(path => pattern.match(path)); }).map(glob => ({ glob, element: databases[0]!.element }));
}

/** True when a LikeC4 file's `specification` block declares `tag behavior`, as the behavior skill's state diagrams do. */
export const declaresBehavior = (text: string) => {
  for (const match of text.matchAll(/(?:^|\s)specification\s*\{/g)) {
    let depth = 1, at = match.index + match[0].length;
    for (; at < text.length && depth > 0; at++) depth += text[at] === "{" ? 1 : text[at] === "}" ? -1 : 0;
    if (/(?:^|[\s{])tag\s+behavior\b/.test(text.slice(match.index + match[0].length, at - 1))) return true;
  }
  return false;
};

/** The overlay once these planned folders have files: each one's name is the folder's name in `elements` unless one is there, and the folder stays its own box. */
export const builtOverlay = (overlay: Overlay, built: readonly NonNullable<Overlay["planned"]>[number][]): Overlay => {
  const done = new Set(built.map(item => item.path));
  const elements = { ...overlay.elements };
  for (const item of built) if (!elements[item.path]) elements[item.path] = { title: item.title, ...(item.note ? { note: item.note } : {}), ...(item.by ? { by: item.by } : {}) };
  const standalone = [...overlay.standalone ?? [], ...built.filter(item => !(overlay.standalone ?? []).some(entry => entry.key === item.path)).map(item => ({ key: item.path, ...(item.by ? { by: item.by } : {}) }))];
  const planned = (overlay.planned ?? []).filter(item => !done.has(item.path));
  const { planned: _planned, standalone: _standalone, ...rest } = overlay;
  return { ...rest, elements, ...(planned.length ? { planned } : {}), ...(standalone.length ? { standalone } : {}) };
};

/** Writes the overlay beside the model, whole or not at all. */
export const writeOverlay = Effect.fn("Draft.writeOverlay")(function* (directory: string, overlay: Overlay) {
  const valid = yield* Schema.decodeUnknownEffect(Overlay, { onExcessProperty: "error" })(overlay);
  yield* io("Draft.writeOverlay", async () => {
    await mkdir(directory, { recursive: true });
    const target = join(directory, overlayFile), temporary = `${target}.${process.pid}`;
    await writeFile(temporary, `${JSON.stringify(valid, null, 2)}\n`);
    await rename(temporary, target);
  });
});

/**
 * The element ids a journey or flow beside the model names (`a -> b` steps, `include` lines), less those its own file defines (a state diagram's states).
 * A redraw that would remove one of them would stop the model compiling, so `refresh` does not write it.
 */
export const journeyIds = (text: string) => {
  const own = new Set([...text.matchAll(/^\s*([A-Za-z_][\w-]*)\s*=\s*[A-Za-z_]/gm)].map(match => match[1]!));
  const named = [...text.matchAll(/^\s*([A-Za-z_][\w.-]*)\s*(?:->|<-)\s*([A-Za-z_][\w.-]*)/gm)].flatMap(match => [match[1]!, match[2]!]);
  for (const match of text.matchAll(/^\s*include\s+([^\n{]+)/gm)) named.push(...match[1]!.split(",").map(item => item.trim().replace(/\.\*$/, "")).filter(item => /^[A-Za-z_][\w.-]*$/.test(item)));
  return new Set(named.filter(id => !own.has(id.split(".")[0]!)));
};

export const draftWorkspace = Effect.fn("Draft.workspace")(function* (workspace: string, options: {
  out?: string; force?: boolean;
  /** A scan and file list already made (`pathlight refresh`). */
  given?: { readonly scan: Scan; readonly paths: readonly string[] };
  /** Write nothing if the new model would lose an id that a journey beside it names, and say which (`blocked`). */
  keepJourneys?: boolean;
} = {}) {
  const root = resolve(workspace);
  // Written into `.pathlight/` unless told where; the ignored state (the overlay keys) stays under the workspace's own `.cache`.
  const target = resolve(options.out ?? join(workspace, home));
  const state = options.out ? target : root;
  const scan = options.given?.scan ?? (yield* scanWorkspace(root));
  const paths = options.given?.paths ?? (yield* listFiles(root)).paths;
  const manifests = yield* readManifests(root, paths);
  const overlayText = yield* io("Draft.overlay", () => readFile(join(target, overlayFile), "utf8")).pipe(Effect.option);
  const read = overlayText._tag === "Some" ? yield* Schema.decodeUnknownEffect(Overlay, { onExcessProperty: "error" })(yield* json(overlayText.value)) : undefined;
  // A planned folder that now has files is built: its name moves to `elements` (never over a name already there) and it stays its own box.
  const present = [...scan.files.map(file => file.path), ...paths.filter(isUnscannedSource)];
  const built = (read?.planned ?? []).filter(item => hasFilesIn(present, item.path));
  const overlay = read && built.length ? builtOverlay(read, built) : read;
  const committedText = overlay ? yield* run("git", ["-C", target, "show", `HEAD:./${overlayFile}`]).pipe(Effect.option) : undefined;
  const committed = committedText?._tag === "Some" ? yield* Schema.decodeUnknownEffect(Overlay)(yield* json(committedText.value)).pipe(Effect.option) : undefined;
  const unread = paths.filter(isUnscannedSource);
  const infra = yield* readInfra(root, paths);
  const starts = new Set((yield* declaredStartsOf(root, scan, paths)).map(start => start.file));
  const base = foldResources(draftOf(scan, manifests, overlay, unread, infra), starts);
  const { draft, unknown } = overlay ? applyOverlay(base, overlay) : { draft: base, unknown: [] as string[] };
  // Boxes of unread code alone would be a picture with no arrows at all: the draft needs some code the scan reads, or resources the infrastructure
  // declares (a repository of only charts or compose files is drawn as what it runs).
  const unreadSet = new Set(unread);
  if (!draft.resources.length && !draft.packages.some(item => item.components.some(entry => entry.files.some(path => !unreadSet.has(path))))) {
    return yield* Effect.fail(failure("Draft.empty", `No source in a language the scan reads (${scannedLanguages}) was found to draw.`));
  }

  // A model you wrote is never rewritten: only a previous draft (marked as generated) is replaced.
  const existing = yield* io("Draft.existing", () => readdir(target)).pipe(Effect.catch(() => Effect.succeed([] as string[])));
  // `*.behavior.c4` files are state diagrams an agent wrote beside the draft; a rerun leaves them alone.
  const others = existing.filter(isOwnModelFile);
  const previous = yield* io("Draft.previous", () => readFile(join(target, modelFile), "utf8")).pipe(Effect.option);
  const hasMapping = existing.includes(mappingFile);
  if (!options.force && (others.length || (previous._tag === "Some" && !previous.value.startsWith(generatedMarker)) || (hasMapping && previous._tag === "None"))) {
    return yield* Effect.fail(failure("Draft.exists", `${target} already has a LikeC4 model or file mapping that was not generated by pathlight draft. It is never rewritten. Use --out DIR to write the draft elsewhere.`));
  }
  const label = basename(options.out ? target : root);
  // A config that is already there names the project, so a map copied to a folder of another name still matches it.
  const config = existing.includes(configFile) ? yield* io("Draft.config", () => readFile(join(target, configFile), "utf8")).pipe(Effect.flatMap(json), Effect.option) : undefined;
  const configName = config?._tag === "Some" && config.value && typeof config.value === "object" ? (config.value as Record<string, unknown>).name : undefined;
  const name = typeof configName === "string" && configName ? configName : slug(label);
  const lines = new Map([...scan.files.map(file => [file.path, file.lines] as const), ...yield* unreadLines(root, unread)]);
  // Only a state diagram declares `tag behavior`; a journey from `flow add` does not, and naming a tag no file declares stops the model compiling.
  const behaviorTexts = yield* Effect.forEach(existing.filter(name => /\.behavior\.(c4|likec4)$/.test(name)), name => io("Draft.behavior", () => readFile(join(target, name), "utf8")).pipe(Effect.catch(() => Effect.succeed(""))));
  const rendered = renderDraft(draft, lines, behaviorTexts.some(declaresBehavior), unreadSet, starts);
  const mappings = [...draft.packages.flatMap(item => item.components.flatMap(entry => entry.globs.map(glob => ({ glob, element: entry.id })))), ...schemaMappings(draft, paths)];
  const planned = draft.packages.flatMap(item => item.components.filter(entry => entry.planned).map(entry => entry.id));
  // The evidence each resource rests on, for `check` to judge its arrows by (the packages, not imports between files).
  const resources = draft.resources.map(item => ({ element: item.element, resource: item.id, packages: item.packages, ...(item.declared.length ? { declared: [...new Set(item.declared.map(entry => entry.path))] } : {}) }));
  const programs = draft.packages.filter(item => item.runs).flatMap(item => item.components.map(entry => ({ element: entry.id, source: entry.program!.source, name: entry.title })));
  const runs = runsOf(draft);
  const keys = Object.fromEntries(draft.packages.flatMap(item => [...(draft.flat ? [] : [[item.id, item.key] as const]), ...item.folders.map(folder => [folder.id, folder.key] as const), ...draft.resources.map(resource => [resource.element, resource.key] as const), ...draft.fold ? [[draft.fold.id, draft.fold.key] as const] : [], ...item.groups.map(group => [group.id, group.key] as const), ...item.components.map(entry => [entry.id, entry.key] as const)]));
  const mappingText = `${JSON.stringify({ version: 1, project: name, mappings, ...(resources.length ? { resources } : {}), ...(programs.length ? { programs } : {}), ...(planned.length ? { planned } : {}), ...(draft.ignore.length ? { ignore: draft.ignore } : {}), ...(rendered.entries.length ? { entries: rendered.entries } : {}), ...(runs.length ? { runs } : {}) }, null, 2)}\n`;
  // The ids before this draw, from the keys the last one recorded: a journey's id that was there and would not be is a journey this draw would break.
  let blocked: { element: string; journey: string } | undefined;
  if (options.keepJourneys) {
    // Every element a draw makes is in `keys`, so a journey's id the new draw lacks is one this draw would leave unresolved, whatever the last draw
    // recorded (its keys live in ignored state, which a fresh clone or a cleaned cache does not have).
    const now = new Set(Object.keys(keys));
    for (const name of existing.filter(file => /\.behavior\.(c4|likec4)$/.test(file)).sort()) {
      const text = yield* io("Draft.journey", () => readFile(join(target, name), "utf8")).pipe(Effect.catch(() => Effect.succeed("")));
      const lost = [...journeyIds(text)].sort().find(id => !now.has(id));
      if (lost) { blocked = { element: lost, journey: name.replace(/\.behavior\.(c4|likec4)$/, "") }; break; }
    }
  }
  // An unchanged draw writes nothing, so a turn that added nothing does not make the viewer reload.
  const same = previous._tag === "Some" && previous.value === rendered.text && (yield* io("Draft.mapping", () => readFile(join(target, mappingFile), "utf8")).pipe(Effect.option)).pipe(found => found._tag === "Some" && found.value === mappingText);
  const written = !blocked && !(same && !built.length && existing.includes(configFile));
  if (written) {
    if (overlay && built.length) yield* writeOverlay(target, overlay);
    yield* io("Draft.write", async () => {
      await mkdir(target, { recursive: true });
      if (!same) {
        await writeFile(join(target, modelFile), rendered.text);
        await writeFile(join(target, mappingFile), mappingText);
      }
      await mkdir(join(state, ".cache", "pathlight"), { recursive: true });
      await writeFile(join(state, keysPath), `${JSON.stringify({ version: 1, keys })}\n`);
      if (!existing.includes(configFile)) await writeFile(join(target, configFile), `${JSON.stringify({ $schema: "https://likec4.dev/schemas/config.json", name, title: label }, null, 2)}\n`);
    });
  }
  // What the files that run things named at this draw, so `check` can tell a service added since (ignored state, rewritten by every draw that is not
  // held back, even one that writes no model).
  if (!blocked) yield* io("Draft.runsRead", async () => {
    await mkdir(join(state, ".cache", "pathlight"), { recursive: true });
    await writeFile(join(state, runsReadPath), `${JSON.stringify({ version: 1, names: namesWhereItRuns(infra) })}\n`);
  });
  const folders = draft.packages.reduce((sum, item) => sum + item.folders.length, 0);
  // Programs the infrastructure runs are counted apart from the code (Phase R2); `components`, `packages` and `elements` are the code's.
  const runners = draft.packages.filter(item => item.runs);
  const code = (count: (item: DraftPackage) => number) => draft.packages.filter(item => !item.runs).reduce((sum, item) => sum + count(item), 0);
  const codePackages = draft.flat ? 0 : draft.packages.length - runners.length;
  return { written, ...(blocked ? { blocked } : {}), keys, target, project: name, packages: codePackages, components: code(item => item.components.length), collections: code(item => item.groups.length), folders, programs: programs.length,
    elements: code(item => item.components.length + item.groups.length) + folders + codePackages,
    relationships: draft.relationships.length, typesOnly: draft.typesOnly.length, resources: draft.resources.length, mappings: mappings.length, ignored: draft.ignored, unread: unreadSummary(draft, unreadSet), overlay: overlay ? Object.keys(overlay.elements).length - unknown.length : 0, unknown,
    problems: draft.problems, pins: overlay && committed?._tag === "Some" ? changedPins(committed.value, overlay) : [] };
});

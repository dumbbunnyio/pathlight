import { expect, test } from "bun:test";
import { RGBA } from "@opentui/core";
import type { ActivityEvent } from "../src/activity";
import { agentLabel, nowCard, sessionSummary, ticker } from "../src/viewer/activity-view";

const text = (chunks: { text: string }[] | undefined) => (chunks ?? []).map(chunk => chunk.text).join("");

test("a subagent is labelled by its own name: the plugin's prefix and pathlight's own prefix dropped", () => {
  expect(agentLabel("pathlight:pathlight-tracer")).toBe("tracer");
  expect(agentLabel("pathlight:pathlight-namer")).toBe("namer");
  expect(agentLabel("Explore")).toBe("Explore");
  expect(agentLabel("some-plugin:reviewer")).toBe("reviewer");
});

test("the Now row and the header line show the label, not the first characters of a prefixed name", () => {
  const now = Date.now();
  const event: ActivityEvent = { version: 1, source: "claude", session: "s", call: "c1", tool: "Read", phase: "completed", operation: "read", paths: ["src/launcher.ts"], time: now - 1000, agent: "pathlight:pathlight-tracer" };
  const config = { version: 1 as const, project: "viewer", mappings: [{ glob: "src/launcher.ts", element: "launcher" }] };
  const row = text(nowCard({ error: "", bound: true, following: false, config, events: [event], element: "launcher", now, width: 40, flashes: new Map(), background: RGBA.fromHex("#000000") }).chunks);
  expect(row).toContain("·tracer");
  expect(row).not.toContain("pathlight:pa");
  expect(text(ticker(config, [{ ...event, phase: "started" }], id => id, now))).toContain("[tracer]");
});

test("the header line is live only: the verb, the label and the boxes while a call runs, no path or age, and nothing once it has an outcome", () => {
  const now = Date.now();
  const config = { version: 1 as const, project: "viewer", mappings: [{ glob: "src/launcher.ts", element: "launcher" }] };
  const event: ActivityEvent = { version: 1, source: "claude", session: "s", call: "c1", tool: "Edit", phase: "started", operation: "edit", paths: ["src/launcher.ts"], time: now - 5000 };
  const title = (id: string) => id === "launcher" ? "Backend server" : id;
  expect(text(ticker(config, [event], title, now))).toBe("now ■ edit in Backend server");
  expect(text(ticker(config, [{ ...event, agent: "Explore" }], title, now))).toBe("now ■ edit [Explore] in Backend server");
  expect(ticker(config, [{ ...event, phase: "completed", time: now - 1000 }], title, now)).toBeUndefined();
  expect(ticker(config, [{ ...event, phase: "failed", time: now - 1000 }], title, now)).toBeUndefined();
});

// While follow is on the news line says where it took you and the key that stops it; it is the only place follow speaks.
test("the news line names where follow went and how to stop it", async () => {
  const { followNews } = await import("../src/viewer/footer");
  expect(followNews("Checkout API").map(chunk => chunk.text).join("")).toBe("following Checkout API   a  stop");
});

// Phase 7r, decision 4: files a command named are listed apart from edits, and a file both edited and named stays an edit only.
test("the session summary lists files commands named apart from the edited ones, each file once", () => {
  const now = Date.now();
  const call = (call: string, operation: "edit" | "command", paths: string[], ago: number): ActivityEvent =>
    ({ version: 1, source: "claude", session: "s", call, tool: operation === "edit" ? "Edit" : "Bash", phase: "completed", operation, paths, time: now - ago });
  const config = { version: 1 as const, project: "p", mappings: [{ glob: "src/**", element: "app" }] };
  const summary = (events: ActivityEvent[]) => sessionSummary({ session: "claude:s", config, events, elementTitle: id => id, screenWidth: 140, ruleWidth: 80, now }).chunks;
  const made = summary([call("1", "edit", ["src/a.ts"], 5000), call("2", "edit", ["src/b.ts"], 4000), call("3", "command", ["src/b.ts", "src/c.ts", "src/d.ts"], 3000)]);
  // Each path's row starts with its list's glyph: ■ for an edit, ▸ for a command.
  const listOf = (path: string) => made.flatMap((chunk, index) => chunk.text.startsWith(path) ? [made[index - 1]!.text.trim()] : [])
    .map(glyph => glyph === "■" ? "edited" : glyph === "▸" ? "named" : "other");
  expect(["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"].map(listOf)).toEqual([["edited"], ["edited"], ["named"], ["named"]]);
  // A file is credited to its own box, not to the box of the first file its command named.
  const owners = sessionSummary({ session: "claude:s", now, elementTitle: id => id, screenWidth: 140, ruleWidth: 80,
    config: { version: 1, project: "p", mappings: [{ glob: "src/a.ts", element: "first" }, { glob: "src/b.ts", element: "second" }] },
    events: [call("1", "command", ["src/a.ts", "src/b.ts"], 1000)] }).chunks;
  const ownerOf = (path: string) => owners[owners.findIndex(chunk => chunk.text.startsWith(path)) + 1]!.text;
  expect(ownerOf("src/b.ts")).toContain("second");
  // With no command naming a file, there is no second list.
  const edits = summary([call("1", "edit", ["src/a.ts"], 5000)]);
  expect(edits.some(chunk => chunk.text.trim() === "▸")).toBe(false);
  expect(text(edits).trimEnd().split("\n").length).toBe(text(edits).split("\n").length);
});

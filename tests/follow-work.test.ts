import { expect, test } from "bun:test";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { run, toolActivity, writeActivity, mappingIn } from "./effects";

// Follow (`a`) selects the node of the running tool, and the user's own selection pauses it until `a` is pressed again.
test("follow selects the node being worked on, pauses when the user selects, and resumes on a, ignoring older work", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pathlight-follow-work-"));
  const socket = join("/tmp", `c4w-${process.pid}.sock`);
  const tmux = (...args: string[]) => run("tmux", ["-S", socket, ...args]);
  try {
    await cp("tests/fixtures/viewer", directory, { recursive: true });
    await writeFile(mappingIn(directory), JSON.stringify({ version: 1, project: "viewer", mappings: [
      { glob: "src/activity.ts", element: "activity" }, { glob: "src/launcher.ts", element: "launcher" }, { glob: "src/viewer.ts", element: "viewer" }] }));
    const pane = await tmux("-f", "/dev/null", "new-session", "-d", "-s", "follow-work", "-x", "140", "-y", "40", "-P", "-F", "#{pane_id}",
      process.execPath, resolve("src/cli.ts"), "view", "live", "--workspace", directory, "--session", "work", "--source", "claude");
    const until = async (text: string, absent = false) => {
      let output = "";
      for (let attempt = 0; attempt < 100; attempt++) {
        output = await tmux("capture-pane", "-p", "-t", pane);
        if (output.includes(text) !== absent) return output;
        await delay(50);
      }
      throw new Error(`${absent ? "Still has" : "Missing"} ${text}:\n${output}`);
    };
    // Reads end within milliseconds, so the call has usually completed by the time the viewer polls.
    const start = async (call: string, file: string) => {
      const input = { file_path: join(directory, file) };
      await writeActivity(directory, await toolActivity(directory, { source: "claude", session: "work" }, call, "Edit", input, "started"));
      await writeActivity(directory, await toolActivity(directory, { source: "claude", session: "work" }, call, "Edit", input, "completed"));
    };
    await until("Selected:");
    await delay(700);

    // Work from before follow was turned on is history, not something to jump to.
    await start("old", "src/activity.ts");
    await delay(700);
    await tmux("send-keys", "-t", pane, "a");
    await until("Following the work");
    await delay(700);
    expect((await tmux("capture-pane", "-p", "-t", pane)).match(/Selected: (\S+)/)?.[1]).not.toBe("activity");
    await start("one", "src/launcher.ts");
    await until("Selected: launcher");
    // Activity is open while it happens, even on a short pane.
    await tmux("resize-window", "-t", pane, "-x", "140", "-y", "26");
    await delay(400);
    expect(await tmux("capture-pane", "-p", "-t", pane)).toContain("launcher.ts");

    // The user selects something else: follow pauses and the next call does not move them.
    await tmux("send-keys", "-t", pane, "l");
    await until("Follow paused");
    const chosen = (await tmux("capture-pane", "-p", "-t", pane)).match(/Selected: (\S+)/)?.[1];
    expect(chosen).not.toBe("launcher");
    await start("two", chosen === "activity" ? "src/viewer.ts" : "src/activity.ts");
    await delay(700);
    expect((await tmux("capture-pane", "-p", "-t", pane)).match(/Selected: (\S+)/)?.[1]).toBe(chosen);
    // `a` resumes, and the newest running call is selected again.
    await tmux("send-keys", "-t", pane, "a");
    await until("Following the work");
    await start("three", chosen === "viewer" ? "src/launcher.ts" : "src/viewer.ts");
    await until(`Selected: ${chosen === "viewer" ? "launcher" : "viewer"}`);
    // Once more turns it off.
    await tmux("send-keys", "-t", pane, "a");
    await until("Follow off");
  } finally {
    await tmux("kill-server").catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);

// With follow on, work on a component this view does not draw but another does goes to that view (the one `w` would choose), with a notice and a
// visit `b` returns from; nothing moves until follow is turned on.
test("follow goes to the view that has the component being worked on, and b comes back", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pathlight-follow-view-"));
  const socket = join("/tmp", `c4fv-${process.pid}.sock`);
  const tmux = (...args: string[]) => run("tmux", ["-S", socket, ...args]);
  try {
    await cp("examples/parcel", directory, { recursive: true, filter: path => !path.includes(".cache") });
    await writeFile(join(directory, "api.ts"), "export {};\n");
    await writeFile(mappingIn(directory), JSON.stringify({ version: 1, project: "parcel", mappings: [{ glob: "api.ts", element: "parcel.commerce.api" }] }));
    const pane = await tmux("-f", "/dev/null", "new-session", "-d", "-s", "follow-view", "-x", "140", "-y", "40", "-P", "-F", "#{pane_id}",
      process.execPath, resolve("src/cli.ts"), "view", "index", "--workspace", directory, "--project", "parcel", "--session", "work", "--source", "claude");
    const until = async (test: (text: string) => boolean, what: string) => {
      let output = "";
      for (let attempt = 0; attempt < 100; attempt++) {
        output = await tmux("capture-pane", "-p", "-t", pane);
        if (test(output)) return output;
        await delay(50);
      }
      throw new Error(`Missing ${what}:\n${output}`);
    };
    const read = async (call: string) => {
      const input = { file_path: join(directory, "api.ts") };
      await writeActivity(directory, await toolActivity(directory, { source: "claude", session: "work" }, call, "Edit", input, "started"));
      await writeActivity(directory, await toolActivity(directory, { source: "claude", session: "work" }, call, "Edit", input, "completed"));
    };
    await until(text => text.includes("pathlight / Parcel / System context"), "the overview");
    await delay(700);
    // Follow off: the work is offered, never gone to.
    await read("before");
    await delay(900);
    expect(await tmux("capture-pane", "-p", "-t", pane)).toContain("pathlight / Parcel / System context");
    await tmux("send-keys", "-t", pane, "a");
    await until(text => text.includes("Following the work"), "follow on");
    await read("during");
    // The view and its selection are drawn in the same pass but may be captured a frame apart, and the footer names the old selection until then:
    // wait for the view with the API selected, which is the outcome.
    const there = await until(text => /pathlight \/ Parcel \/ (Service architecture|Checkout detail)/.test(text) && /Selected: parcel\.commerce\.api/.test(text), "the view with the API selected");
    expect(there).toMatch(/Selected: parcel\.commerce\.api/);
    expect(there).toContain("back 1");
    // Follow says where it took you on the news line, not in a toast: nothing the agent did reaches the footer, and the line lasts while follow is on.
    expect(there.split("\n")[1]).toMatch(/following Checkout API +a +stop/);
    expect(there).not.toContain("Went to");
    await delay(2_500);
    const later = await tmux("capture-pane", "-p", "-t", pane);
    expect(later.split("\n")[1]).toMatch(/following Checkout API +a +stop/);
    expect(later.trimEnd().split("\n").at(-1)).not.toContain("follow");
    await tmux("send-keys", "-t", pane, "b");
    await until(text => text.includes("pathlight / Parcel / System context") && !text.includes("back 1"), "the overview again");
  } finally {
    await tmux("kill-server").catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);

// Follow and replay use the arrow keys' camera rule (Phase 7r, decision 3): a fitted view stays fitted, a panned one moves only to bring the box on
// screen. Where each card is drawn is read off the screen: `│ <title> … │` on a card's middle row.
const cardsOn = (screen: string) => {
  const at = new Map<string, string>();
  screen.split("\n").forEach((line, row) => {
    for (const match of line.matchAll(/│ (Agent adapters|tmux launcher|LikeC4 catalog|PNG export) +│/g)) at.set(match[1]!, `${row}:${match.index}`);
  });
  return at;
};

// The fixture's `live` view at 140x40, bound to a recorded session, with what the camera tests read: the cards' places once the camera stands still,
// and an edit recorded on a file.
const cameraViewer = async (name: string) => {
  const directory = await mkdtemp(join(tmpdir(), `pathlight-${name}-`));
  const socket = join("/tmp", `c4${name}-${process.pid}.sock`);
  const tmux = (...args: string[]) => run("tmux", ["-S", socket, ...args]);
  await cp("tests/fixtures/viewer", directory, { recursive: true });
  await writeFile(mappingIn(directory), JSON.stringify({ version: 1, project: "viewer", mappings: [
    { glob: "src/activity.ts", element: "activity" }, { glob: "src/launcher.ts", element: "launcher" }, { glob: "src/viewer.ts", element: "viewer" }] }));
  const pane = await tmux("-f", "/dev/null", "new-session", "-d", "-s", name, "-x", "140", "-y", "40", "-P", "-F", "#{pane_id}",
    process.execPath, resolve("src/cli.ts"), "view", "live", "--workspace", directory, "--session", "work", "--source", "claude");
  const screen = () => tmux("capture-pane", "-p", "-t", pane);
  const until = async (text: string) => {
    for (let attempt = 0; attempt < 100; attempt++) { const output = await screen(); if (output.includes(text)) return output; await delay(50); }
    throw new Error(`Missing ${text}:\n${await screen()}`);
  };
  // The camera eases for a few hundred milliseconds: read it once it has stood still.
  const settled = async () => {
    let before = cardsOn(await screen());
    for (let attempt = 0; attempt < 40; attempt++) {
      await delay(100);
      const now = cardsOn(await screen());
      if (JSON.stringify([...now]) === JSON.stringify([...before])) return now;
      before = now;
    }
    return before;
  };
  let calls = 0;
  const edit = async (file: string) => {
    const call = `call-${++calls}`, input = { file_path: join(directory, file) };
    await writeActivity(directory, await toolActivity(directory, { source: "claude", session: "work" }, call, "Edit", input, "started"));
    await writeActivity(directory, await toolActivity(directory, { source: "claude", session: "work" }, call, "Edit", input, "completed"));
  };
  const keys = (...names: string[]) => tmux("send-keys", "-t", pane, ...names);
  const close = async () => {
    await tmux("kill-server").catch(() => {});
    await rm(socket, { force: true });
    await rm(directory, { recursive: true, force: true });
  };
  return { tmux, pane, screen, until, settled, edit, keys, close };
};

test("follow leaves a fitted view fitted, and moves a panned one only to bring the box on screen", async () => {
  const { tmux, pane, screen, until, settled, edit, close } = await cameraViewer("fc");
  try {
    await until("│ LikeC4 catalog");
    const fitted = await settled();
    expect(fitted.size, await screen()).toBe(4);

    // Fitted: the followed box is selected and nothing moves.
    await tmux("send-keys", "-t", pane, "a");
    await until("Following the work");
    await edit("src/launcher.ts");
    await until("Selected: launcher");
    expect([...await settled()]).toEqual([...fitted]);
    // Still fitted: a larger window refits the whole view.
    await tmux("resize-window", "-t", pane, "-x", "160", "-y", "44");
    await delay(300);
    const refitted = await settled();
    expect(refitted.size, await screen()).toBe(4);
    expect([...refitted]).not.toEqual([...fitted]);

    // Zoomed in with the box on screen: follow selects it and the camera stays.
    await tmux("send-keys", "-t", pane, "+");
    await until("Follow paused");
    const zoomed = await settled();
    expect(zoomed.has("tmux launcher"), await screen()).toBe(true);
    await tmux("send-keys", "-t", pane, "a");
    await until("Following the work");
    await edit("src/activity.ts");
    await until("Selected: activity");
    expect([...await settled()]).toEqual([...zoomed]);

    // Panned until the launcher is off screen: follow brings it back.
    for (let step = 0; step < 6; step++) await tmux("send-keys", "-t", pane, "Right");
    await until("Follow paused");
    expect((await settled()).has("tmux launcher"), await screen()).toBe(false);
    await tmux("send-keys", "-t", pane, "a");
    await until("Following the work");
    await edit("src/launcher.ts");
    await until("Selected: launcher");
    expect((await settled()).has("tmux launcher")).toBe(true);
  } finally {
    await close();
  }
}, 60_000);

// `w` on work in the view you are in uses the same rule: it selects the box and turns follow on, and moves the camera only to bring the box on screen.
test("w leaves a fitted view fitted, and moves a panned one only to bring the box on screen", async () => {
  const { screen, until, settled, edit, keys, close } = await cameraViewer("wc");
  try {
    await until("│ LikeC4 catalog");
    const fitted = await settled();
    expect(fitted.size, await screen()).toBe(4);

    // Fitted: `w` selects the box and nothing moves.
    await edit("src/launcher.ts");
    await until("✓ done");
    await keys("w");
    await until("Selected: launcher");
    expect([...await settled()]).toEqual([...fitted]);

    // Zoomed in with the box on screen: the camera stays.
    await keys("+");
    await until("Follow paused");
    const zoomed = await settled();
    expect(zoomed.has("tmux launcher"), await screen()).toBe(true);
    await edit("src/activity.ts");
    await delay(700);
    await keys("w");
    await until("Selected: activity");
    expect([...await settled()]).toEqual([...zoomed]);

    // Panned until the launcher is off screen: `w` brings it back.
    for (let step = 0; step < 6; step++) await keys("Right");
    await until("Follow paused");
    expect((await settled()).has("tmux launcher"), await screen()).toBe(false);
    await edit("src/launcher.ts");
    await delay(700);
    await keys("w");
    await until("Selected: launcher");
    expect((await settled()).has("tmux launcher")).toBe(true);
  } finally {
    await close();
  }
}, 60_000);

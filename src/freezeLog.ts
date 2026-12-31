// Fork: an optional record of where the interface stood still, for Settings > Support & About. Off until the viewer
// turns it on, kept in memory only, and never sent anywhere. It names screens and kinds of work, never titles.

import type { PublicStorage } from "./session/deviceIdentity.ts";

export const FREEZE_LOG_KEY = "talka.freezeLog";
/** A pause shorter than this is not worth a line. */
const NOTED_MS = 50;
/** How long after a press late frames still belong to it. */
const WATCH_MS = 1200;
const MAX_LINES = 40;

interface Span { readonly name: string; readonly from: number; readonly to: number }
interface Freeze { readonly from: number; readonly to: number }
export interface FreezeLine {
    /** Where, and which key: "home: back". */
    readonly where: string;
    count: number;
    /** Longest wait from a press to the next picture. */
    press: number;
    /** Longest pause between two pictures after it. */
    pause: number;
    /** What ran during the longest of them, in ms. */
    work: string;
}

let running = false;
let spans: Span[] = [];
let tasks: Freeze[] = [];
let lines = new Map<string, FreezeLine>();
/** The slowest answer to each kind of request, ids left out. */
let answers = new Map<string, number>();
let stopWatching: (() => void) | undefined;

let store: PublicStorage | undefined;
export const freezeLogOn = (): boolean => running;

/** Runs `work`, noting how long it took while the record is on. */
export function timed<T>(name: string, work: () => T): T {
    if (!running) return work();
    const from = performance.now();
    try { return work(); } finally {
        spans.push({ name, from, to: performance.now() });
        if (spans.length > 400) spans = spans.slice(-200);
    }
}

function screen(): string {
    const view = document.querySelector<HTMLElement>(".browse")?.dataset.view ?? "other";
    const kind = view.split(":")[0] ?? view;
    const page = kind === "item" ? "details" : kind;
    return document.querySelector(".browse.library-browse") === null ? page : `${page} browse`;
}

const KEYS: Record<number, string> = { 13: "select", 37: "left", 38: "up", 39: "right", 40: "down", 10009: "back" };

function describe(from: number, to: number): string {
    const parts = new Map<string, { ms: number; times: number }>();
    for (const span of spans) {
        const ms = Math.min(to, span.to) - Math.max(from, span.from);
        if (ms <= 0) continue;
        const part = parts.get(span.name) ?? { ms: 0, times: 0 };
        parts.set(span.name, { ms: part.ms + ms, times: part.times + 1 });
    }
    const script = tasks.reduce((sum, task) => sum + Math.max(0, Math.min(to, task.to) - Math.max(from, task.from)), 0);
    return [`main ${Math.round(script)}`, ...[...parts].filter(([, part]) => part.ms >= 5).sort((a, b) => b[1].ms - a[1].ms)
        .map(([name, part]) => `${name} ${Math.round(part.ms)}${part.times > 1 ? ` (${part.times}x)` : ""}`)].join(", ");
}

function note(where: string, kind: "press" | "pause", from: number, to: number): void {
    const ms = Math.round(to - from);
    if (ms < NOTED_MS) return;
    const line = lines.get(where) ?? { where, count: 0, press: 0, pause: 0, work: "" };
    line.count += 1;
    const worst = Math.max(line.press, line.pause);
    line[kind] = Math.max(line[kind], ms);
    lines.set(where, line);
    // The browser reports a long task only after it ended.
    if (ms > worst) window.setTimeout(() => { line.work = describe(from, to); }, 500);
    if (lines.size > MAX_LINES) lines = new Map([...lines].sort((a, b) => Math.max(b[1].press, b[1].pause) - Math.max(a[1].press, a[1].pause)).slice(0, MAX_LINES / 2));
}

function watch(): () => void {
    let until = 0, last = 0, frame = 0, where = "";
    const tick = (): void => {
        const now = performance.now();
        if (last !== 0) note(where, "pause", last, now);
        last = now;
        frame = now < until ? requestAnimationFrame(tick) : 0;
    };
    const onKey = (event: KeyboardEvent): void => {
        const key = KEYS[event.keyCode];
        // Select opens on release, everything else on the press.
        if (key === undefined || (key === "select") !== (event.type === "keyup")) return;
        const pressed = event.timeStamp, from = screen();
        where = `${from}: ${key}`;
        const at = where;
        until = performance.now() + WATCH_MS;
        requestAnimationFrame(() => {
            // After the frame's own style, layout and paint.
            const channel = new MessageChannel();
            channel.port1.onmessage = () => { channel.port1.close(); note(at, "press", pressed, performance.now()); };
            channel.port2.postMessage(0);
        });
        if (frame === 0) { last = 0; frame = requestAnimationFrame(tick); }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    let observer: PerformanceObserver | undefined;
    try {
        observer = new PerformanceObserver(list => {
            for (const entry of list.getEntries()) tasks.push({ from: entry.startTime, to: entry.startTime + entry.duration });
            if (tasks.length > 200) tasks = tasks.slice(-100);
        });
        observer.observe({ type: "longtask" });
    } catch { observer = undefined; }
    let network: PerformanceObserver | undefined;
    try {
        network = new PerformanceObserver(list => {
            for (const { name, duration } of list.getEntries()) {
                const path = /\/api\/v2(\/[^?#]*)/.exec(name)?.[1];
                if (path === undefined || /\.(webp|jpe?g|png|svg)$/.test(path) || path.startsWith("/artwork")) continue;
                const kind = path.split("/").map(part => /^[a-z-]*$/.test(part) ? part : "*").join("/");
                answers.set(kind, Math.max(answers.get(kind) ?? 0, Math.round(duration)));
            }
        });
        network.observe({ type: "resource" });
    } catch { network = undefined; }
    return () => {
        network?.disconnect();
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("keyup", onKey, true);
        observer?.disconnect();
        if (frame !== 0) cancelAnimationFrame(frame);
    };
}

export function setFreezeLog(on: boolean): void {
    if (on === running) return;
    running = on;
    try { if (on) store?.setItem(FREEZE_LOG_KEY, "1"); else store?.removeItem(FREEZE_LOG_KEY); } catch { /* The choice then lasts until the app closes. */ }
    stopWatching?.();
    stopWatching = undefined;
    spans = []; tasks = []; lines = new Map(); answers = new Map();
    if (on) stopWatching = watch();
}

/** Continues a record that was left on. */
export function resumeFreezeLog(storage: PublicStorage | undefined): void {
    store = storage;
    let on = false;
    try { on = store?.getItem(FREEZE_LOG_KEY) === "1"; } catch { /* Off. */ }
    if (on) setFreezeLog(true);
}

/** The worst places first. */
export const freezeLines = (limit = 12): readonly FreezeLine[] =>
    [...lines.values()].sort((a, b) => Math.max(b.press, b.pause) - Math.max(a.press, a.pause)).slice(0, limit);

/** The slowest answers from Silo, worst first. */
export const slowAnswers = (limit = 6): readonly (readonly [string, number])[] => [...answers].sort((a, b) => b[1] - a[1]).slice(0, limit);

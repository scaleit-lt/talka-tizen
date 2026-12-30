// Fork: when Home's card pictures reach the screen. Showing one makes the page style and paint its card again and the graphics chip take the
// picture in, on the same chip that draws the rows sliding. A screenful arriving during a move held up its frames, so pictures wait here for
// the gap after a move, the ones on screen first and a few at a time.

import { timed } from "../freezeLog.ts";

/** How long after a press the rows are still sliding (skylineScroll.ts `glide`, 200 ms), with a frame to spare. */
const MOVE_MS = 215;
/** Pictures shown together: one paint for all of them. */
const TOGETHER = 5;
/** While a key is held there is no gap, so what is on screen gets a small share at this pace. */
const HELD_MS = 700, HELD_TOGETHER = 2;
/** One picture that never finishes decoding must not hold up the rest. */
const DECODE_MS = 1500;

interface Waiting { readonly image: HTMLImageElement; readonly show: (seen: boolean) => void }

const waiting = new Map<HTMLImageElement, Waiting>();
/** The latest press, the first of the presses that followed one another without a gap, and the latest pictures shown. */
let pressed = -Infinity, began = -Infinity, shown = -Infinity, running = false;

const now = (): number => performance.now();
const rest = (ms: number): Promise<void> => new Promise(done => { window.setTimeout(done, ms); });
const frame = (): Promise<void> => new Promise(done => { requestAnimationFrame(() => done()); });

// From the start, so the move that comes before any picture has loaded counts too.
if (typeof window !== "undefined") window.addEventListener("keydown", () => {
    if (now() - pressed > MOVE_MS) began = now();
    pressed = now();
}, true);

/** Resolves once no row is sliding: at once unless a key was just pressed. While a key is held, after `limit` ms at the latest. */
export async function rowsStill(limit = Infinity): Promise<void> {
    const end = now() + limit;
    for (;;) {
        const left = Math.min(pressed + MOVE_MS, end) - now();
        if (left <= 0) return;
        await rest(left);
    }
}

/** Without a press for this long, nobody is moving about. */
const CALM_MS = 2000;

const calm = new Set<() => void>();
/** Runs what still waits for a calm moment, as the page it belongs to goes away. */
export function finishCalmWork(): void { for (const run of [...calm]) run(); }

/** Runs work that holds up the whole interface once nobody has pressed a key for a while, or as the app goes to the background. */
export function whenCalm(work: () => void): void {
    let done = false;
    const run = (): void => { if (done) return; done = true; calm.delete(run); document.removeEventListener("visibilitychange", hidden); timed("save", work); };
    const hidden = (): void => { if (document.hidden) run(); };
    document.addEventListener("visibilitychange", hidden);
    calm.add(run);
    const asked = now();
    const wait = (): void => {
        if (done) return;
        const left = Math.max(pressed, asked) + CALM_MS - now();
        if (left <= 0) run(); else window.setTimeout(wait, left);
    };
    wait();
}

let turn: Promise<unknown> = Promise.resolve();

/** Runs work that keeps a processor core busy (reading a large picture to shrink it) one piece at a time, each begun between moves. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(() => rowsStill()).then(work);
    turn = mine.catch(() => undefined);
    return mine;
}

/** Calls `show` when the picture may be drawn: with true when it is on screen, where it fades in. */
export function showWhenStill(image: HTMLImageElement, show: (seen: boolean) => void): void {
    waiting.set(image, { image, show });
    if (!running) { running = true; void run().finally(() => { running = false; }); }
}

/** The next pictures: those on screen, else the nearest, which are ready before the next move reaches them. */
function next(count: number, seenOnly: boolean): { readonly entry: Waiting; readonly seen: boolean }[] {
    const width = window.innerWidth, height = window.innerHeight;
    const ranked: { entry: Waiting; seen: boolean; away: number }[] = [];
    for (const entry of waiting.values()) {
        // Nothing draws a card that left the page.
        if (!entry.image.isConnected) { waiting.delete(entry.image); entry.show(false); continue; }
        const box = entry.image.getBoundingClientRect();
        const right = Math.max(0, box.left - width, -box.right), down = Math.max(0, box.top - height, -box.bottom);
        ranked.push({ entry, seen: right === 0 && down === 0 && box.width > 0, away: right + down });
    }
    ranked.sort((a, b) => a.away - b.away);
    const first = ranked[0];
    if (first === undefined) return [];
    return ranked.filter(each => each.seen === first.seen && (each.seen || !seenOnly)).slice(0, count);
}

/** Waits for the gap after a move, or while a key is held until the pictures on screen are due their share. True in a gap. */
async function gap(): Promise<boolean> {
    for (;;) {
        const moving = pressed + MOVE_MS - now(), due = Math.max(shown, began) + HELD_MS - now();
        if (moving <= 0) return true;
        if (due <= 0) return false;
        await rest(Math.min(moving, due));
    }
}

async function run(): Promise<void> {
    // The cards of one answer load together: rank them together.
    await frame();
    while (waiting.size > 0) {
        const still = await gap();
        const batch = next(still ? TOGETHER : HELD_TOGETHER, !still);
        if (batch.length === 0) { shown = now(); continue; }
        // Decoded beforehand, or the TV does it on the frame that shows the picture (screen.ts `onDecoded`). One by one, so a move meets
        // one busy core, not all of them, and none at all for pictures nobody sees yet.
        for (const { entry, seen } of batch) {
            waiting.delete(entry.image);
            if (!seen) await gap();
            await Promise.race([entry.image.decode().catch(() => undefined), rest(DECODE_MS)]);
        }
        await gap();
        await frame();
        for (const { entry, seen } of batch) entry.show(seen);
        shown = now();
        await frame();
    }
}

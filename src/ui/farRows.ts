// Fork: a long grid keeps every card it has loaded, and each repaint, page of titles and route change styled and laid out all of them again.
// Its cards sit in groups of rows here. A group well off screen keeps its box and skips what is inside it (CSS content-visibility), so a
// library scrolled through 600 titles costs what one of 60 does.

import { rowsStill } from "./artworkQueue.ts";
import { scrolledAside } from "./inlineAxis.ts";

/** Rows in one group: few, so waking one is little work. */
const ROWS = 2;
/** How far past the visible part groups stay drawn: further than one press or one held step moves. */
const MARGIN = "150% 0px";
/** Far groups are `content-visibility: auto`: `hidden` would refuse them focus. Near ones have neither, because it clips the focused card's glow. */
const FAR = "feed-rows-far";

interface Watch { readonly root: HTMLElement; readonly observer: IntersectionObserver; count: number }

const watches = new WeakMap<HTMLElement, Watch>();

/** Older engines draw every card, in one plain grid. */
export const restsFarRows = (): boolean => typeof IntersectionObserver !== "undefined" && CSS.supports("content-visibility", "auto");

/** Appends a card to the last group of rows, or to a new one when that is full. */
export function appendToRows(grid: HTMLElement, card: HTMLElement, columns: number): void {
    let rows = grid.lastElementChild;
    if (rows === null || rows.childElementCount >= ROWS * columns) {
        rows = document.createElement("div");
        rows.className = "feed-rows";
        grid.appendChild(rows);
    }
    else wake(rows);
    rows.appendChild(card);
}

function wake(rows: Element): void {
    if (!rows.classList.contains(FAR)) return;
    rows.classList.remove(FAR);
    (rows as HTMLElement).style.removeProperty("height");
}

/** The observer reports a frame late, so a far card that takes focus (the letter rail jumps) is drawn at once with those around it. */
function wakeAround(event: Event): void {
    const rows = event.target instanceof Element ? event.target.closest(".feed-rows") : null;
    for (const each of [rows?.previousElementSibling, rows, rows?.nextElementSibling]) if (each != null) wake(each);
}

/** Watches the grid's groups from the next frame, once it is on the page. Call it again whenever the grid is shown or grows. */
export function restFarRows(grid: HTMLElement): void {
    requestAnimationFrame(() => {
        const root = grid.closest<HTMLElement>(".skyline-content");
        if (!grid.isConnected || root === null) return;
        let watch = watches.get(grid);
        if (watch?.root !== root) {
            watch?.observer.disconnect();
            grid.addEventListener("focusin", wakeAround);
            const observer = new IntersectionObserver(entries => {
                for (const { target, isIntersecting, boundingClientRect: box } of entries) {
                    if (isIntersecting) wake(target);
                    // No height: the grid left the page and comes back as it was. The legacy shim gives no box at all.
                    else if (box?.height > 0 && !target.contains(document.activeElement) && !target.classList.contains(FAR)) {
                        (target as HTMLElement).style.height = `${box.height}px`;
                        target.classList.add(FAR);
                    }
                }
            }, { root, rootMargin: MARGIN });
            watch = { root, observer, count: 0 };
            watches.set(grid, watch);
        }
        for (; watch.count < grid.children.length; watch.count++) watch.observer.observe(grid.children[watch.count]!);
    });
}

interface Place { readonly height: number; readonly away: number }

/** Where Home's rows stood when their page was left. */
const places = new WeakMap<Element, Place>();
/** Screens from the visible part within which a row is drawn at once on return. */
const NEAR = 1;

/** Notes the page's rows as it is left, right after its scroll position was read, so this costs no layout of its own. */
export function noteRows(page: HTMLElement, viewport: HTMLElement): void {
    if (!restsFarRows()) return;
    const view = viewport.getBoundingClientRect();
    for (const rows of page.querySelectorAll<HTMLElement>(".home-section")) {
        if (rows.classList.contains(FAR)) continue;
        const box = rows.getBoundingClientRect();
        // Leaving the page loses a row's own scroll, which is put back on drawn rows only.
        const moved = scrolledAside(rows.querySelector(".browse-row"));
        places.set(rows, { height: moved ? 0 : box.height, away: Math.max(box.top - view.bottom, view.top - box.bottom) / Math.max(1, view.height) });
    }
}

/** A page coming back draws the rows around its old place first and the others one by one between moves. */
export function restOnReturn(kept: readonly HTMLElement[]): void {
    const resting: { rows: HTMLElement; away: number }[] = [];
    for (const rows of kept) {
        const place = rows.isConnected ? undefined : places.get(rows);
        if (place === undefined || place.height <= 0) continue;
        if (place.away > NEAR && !rows.classList.contains(FAR)) {
            rows.style.height = `${place.height}px`;
            rows.classList.add(FAR);
            rows.addEventListener("focusin", () => { wake(rows); }, { once: true });
        }
        if (rows.classList.contains(FAR)) resting.push({ rows, away: place.away });
    }
    if (resting.length === 0) return;
    resting.sort((a, b) => a.away - b.away);
    void (async () => {
        for (const { rows } of resting) {
            await rowsStill();
            await new Promise<void>(done => { requestAnimationFrame(() => { window.setTimeout(done, 0); }); });
            // Left again: the rows rest on until the next return.
            if (!rows.isConnected) return;
            wake(rows);
        }
    })();
}

/** Whether a row of cards is inside a group that is not drawn: reading its scroll would lay it out, and it stands at its start. */
export const restsNow = (row: Element): boolean => row.closest(`.${FAR}`) !== null;

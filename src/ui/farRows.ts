// Fork: a long grid keeps every card it has loaded, and each repaint, page of titles and route change styled and laid out all of them again.
// Its cards sit in groups of rows here. A group well off screen keeps its box and skips what is inside it (CSS content-visibility), so a
// library scrolled through 600 titles costs what one of 60 does.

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

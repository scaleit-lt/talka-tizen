import assert from "node:assert/strict";
import type { Locator } from "playwright";
import type { Tv } from "./tv.ts";

/** Fork: focus colours a Settings row and must not scale it, because a QE65QN95C drew the focused row stretched over its neighbours. */
export async function focusSettingsRow(row: Locator): Promise<void> {
    await row.focus();
    const style = await row.evaluate(node => {
        (node as HTMLElement).blur();
        const rest = node.getBoundingClientRect();
        (node as HTMLElement).focus();
        const moving = node.getAnimations().filter(animation => animation instanceof CSSTransition && /scale|transform/.test(animation.transitionProperty)).length;
        const focused = node.getBoundingClientRect();
        return { moving, transform: getComputedStyle(node).transform, grown: [focused.width - rest.width, focused.height - rest.height] };
    });
    assert.deepEqual(style, { moving: 0, transform: "matrix(1, 0, 0, 1, 0, 0)", grown: [0, 0] });
}

export async function holdSettingsRow(tv: Tv, row: Locator): Promise<void> {
    await tv.page.keyboard.down("Enter");
    assert.equal(await row.getAttribute("data-pressed"), "");
    const style = await row.evaluate(node => {
        const css = getComputedStyle(node);
        return { transform: css.transform, duration: css.transitionDuration, animations: node.getAnimations().length };
    });
    const scale = await row.evaluate(node => node.closest(".settings .settings-pane") ? .985 : .98);
    assert.deepEqual(style, { transform: `matrix(${scale}, 0, 0, ${scale}, 0, 0)`, duration: "0s", animations: 0 });
}

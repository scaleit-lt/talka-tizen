// Fork: Silo signs every artwork address, so reading Home again gives each picture a new address even when nothing on it changed. Taken as
// they are, those would build every card anew and load every picture again. Titles that differ in nothing else stay the ones on screen.

import type { HomeSection } from "../contracts/v2/catalog.ts";

/** An address this close to its end is replaced by the new one. */
const KEEP_MS = 30 * 60 * 1000;
const SIGNATURE = /^(exp|sig|x-amz-.*)$/i;

/** The address without its signature, and when that ends (ms since 1970; undefined when it does not say). */
function unsigned(address: string): { readonly bare: string; readonly ends: number | undefined } | undefined {
    const cut = address.indexOf("?");
    if (cut < 0 || !/[?&](exp|sig|x-amz-signature)=/i.test(address)) return undefined;
    const kept: string[] = [];
    let ends: number | undefined, dated = "", lasts = "";
    for (const part of address.slice(cut + 1).split("&")) {
        const at = part.indexOf("="), name = at < 0 ? part : part.slice(0, at), value = at < 0 ? "" : part.slice(at + 1);
        if (!SIGNATURE.test(name)) { kept.push(part); continue; }
        if (/^exp$/i.test(name)) ends = Number(value) * 1000;
        if (/^x-amz-date$/i.test(name)) dated = value;
        if (/^x-amz-expires$/i.test(name)) lasts = value;
    }
    const date = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(dated);
    if (date !== null) ends = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]), Number(date[4]), Number(date[5]), Number(date[6])) + Number(lasts) * 1000;
    return { bare: `${address.slice(0, cut)}?${kept.join("&")}`, ends };
}

/** What `value` says apart from signatures, and the earliest end of an address in it. */
function meaning(value: unknown): { readonly text: string; readonly ends: number } {
    let ends = Infinity;
    const text = JSON.stringify(value, (_key, child: unknown) => {
        const address = typeof child === "string" ? unsigned(child) : undefined;
        if (address === undefined) return child;
        // An address that does not say when it ends is not kept past an answer.
        ends = Math.min(ends, address.ends === undefined || Number.isNaN(address.ends) ? 0 : address.ends);
        return address.bare;
    });
    return { text, ends };
}

/** `next` with every row, and every title in a changed row, that says the same as in `shown` taken from there. */
export function steadyRows(shown: readonly HomeSection[] | undefined, next: readonly HomeSection[], now: number): readonly HomeSection[] {
    if (shown === undefined) return next;
    const rows = new Map(shown.map(section => [section.id, section]));
    let same = next.length === shown.length;
    const result = next.map((section, index) => {
        const old = rows.get(section.id);
        if (old === undefined) { same = false; return section; }
        const titles = new Map(old.items.map(card => [card.id, card]));
        const items = section.items.map(card => {
            const before = titles.get(card.id);
            if (before === undefined) return card;
            const was = meaning(before), is = meaning(card);
            return was.text === is.text && (JSON.stringify(before) === JSON.stringify(card) || was.ends - now > KEEP_MS) ? before : card;
        });
        const row = { ...section, items };
        const kept = items.length === old.items.length && items.every((card, at) => card === old.items[at]) && JSON.stringify({ ...row, items: 0 }) === JSON.stringify({ ...old, items: 0 });
        if (!kept || shown[index] !== old) same = false;
        return kept ? old : row;
    });
    return same ? shown : result;
}

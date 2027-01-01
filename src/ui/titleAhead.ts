import type { RequestSpec } from "../api/http.ts";

/** How long the remote rests on a card before its title is read. */
export const TITLE_REST_MS = 350;
/** An answer older than this is read again when the title is opened. */
const FRESH_MS = 60 * 1000;

interface Clock { now(): number; schedule(run: () => void, ms: number): () => void }

/**
 * Fork: the title under the remote, read while the remote rests on its card, so opening it does not wait for Silo. Holds one title.
 * Its answers go through the same reading code as before, once, and only for the opening: whatever may have changed the title drops them.
 */
export class TitleAhead {
    private id: string | undefined;
    private reads: AbortController | undefined;
    private version = 0;
    private complete = false;
    private readonly answers = new Map<string, { readonly body: Promise<unknown>; readonly at: number; readonly order: number }>();
    private cancel = (): void => undefined;
    private path: string | undefined;
    private begin = (): void => undefined;
    private readonly clock: Clock;
    private readonly fetch: (spec: RequestSpec<unknown>) => Promise<unknown>;
    private readonly changes: () => number;
    private readonly free: () => boolean;
    private readonly stamp: () => number;

    /** `changes` counts what was dropped from the cache; `free` is false while something else must go first; `stamp` orders a request among the flag reads. */
    constructor(clock: Clock, fetch: (spec: RequestSpec<unknown>) => Promise<unknown>, changes: () => number, free: () => boolean, stamp: () => number = () => 0) {
        this.clock = clock;
        this.fetch = fetch;
        this.changes = changes;
        this.free = free;
        this.stamp = stamp;
    }

    /** The remote is on this title's card. `next` names what its page reads after the title itself. */
    rest(id: string, title: () => RequestSpec<unknown>, next: (body: unknown) => RequestSpec<unknown> | undefined): void {
        if (this.id === id && this.version === this.changes()) return;
        this.drop();
        this.id = id;
        this.version = this.changes();
        this.path = title().path;
        this.begin = () => {
            this.cancel();
            this.begin = () => undefined;
            const reads = new AbortController();
            this.reads = reads;
            void this.ask(title(), reads.signal).then(async answer => {
                if (reads.signal.aborted) return;
                const more = next(answer);
                if (more !== undefined) await this.ask(more, reads.signal);
                if (!reads.signal.aborted) this.complete = true;
            }).catch(() => undefined);
        };
        const wait = (): void => {
            const due = this.clock.now() + TITLE_REST_MS;
            // After a sleep of the TV, waking it has work of its own, so the rest begins anew.
            this.cancel = this.clock.schedule(() => { if (this.free() && this.clock.now() - due <= 5000) this.begin(); else wait(); }, TITLE_REST_MS);
        };
        wait();
    }

    /** Home's header reads the focused title too: when that is the same request, both use one answer, asked for now. */
    share<T>(request: RequestSpec<T>): Promise<T> | undefined {
        if (this.id === undefined || this.path !== request.path || this.version !== this.changes()) return undefined;
        this.begin();
        return this.answers.get(request.path)?.body.then(body => request.decode(body));
    }

    /** Reads for a title being opened: the answer held or on its way when there is one, else Silo's. Each is used once. `served` gets the stamp of a held answer. */
    read<T>(request: RequestSpec<T>, otherwise: (request: RequestSpec<T>) => Promise<T>, served: (stamp: number) => void = () => undefined): Promise<T> {
        const held = this.answers.get(request.path);
        this.answers.delete(request.path);
        if (held === undefined || this.version !== this.changes() || this.clock.now() - held.at > FRESH_MS) return otherwise(request);
        return held.body.then(body => { served(held.order); return request.decode(body); }, () => otherwise(request));
    }

    /** Whether everything this title's page waits for is here, so it can be drawn without its loading page first. */
    holds(id: string): boolean {
        return this.complete && this.id === id && this.version === this.changes() && [...this.answers.values()].every(({ at }) => this.clock.now() - at <= FRESH_MS);
    }

    /** A title is being opened: nothing new is read, and what is on its way for it stays. */
    opening(id: string): void {
        this.cancel();
        if (this.id !== id) this.drop();
        this.id = undefined;
    }

    /** Another page comes on screen: what is held is only for the title it opens, if any. */
    arrive(id: string | undefined): void { if (this.id !== id) this.drop(); }

    /** The remote left the cards: a title not asked for yet is not asked for. */
    leave(): void { if (this.answers.size === 0) this.drop(); }

    drop(): void {
        this.cancel();
        this.reads?.abort();
        this.reads = undefined;
        this.id = undefined;
        this.begin = () => undefined;
        this.complete = false;
        this.answers.clear();
    }

    private ask(spec: RequestSpec<unknown>, signal: AbortSignal): Promise<unknown> {
        const order = this.stamp();
        const body = this.fetch({ ...spec, signal, decode: answer => answer });
        this.answers.set(spec.path, { body, at: this.clock.now(), order });
        return body;
    }
}

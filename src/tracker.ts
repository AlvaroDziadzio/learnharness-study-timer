/**
 * THE STUDY TRACKER: the client half of study time. It tells the backend two
 * things — "the learner is active in this chat (or flashcard review)" and
 * "the learner stopped" — and the backend keeps the intervals. Clock,
 * timers, focus and send are injected so the logic is testable under
 * node:test.
 *
 * One tracker per window activation (main.ts): windowId and the request
 * queue survive page changes; main.ts only points it at the current target.
 */

import { REVIEW_TIMER_KEY, type StudyInput } from "./contracts.ts";
import { isStudyInput, STUDY_PING_MS } from "./study-time.ts";

/** The input addressing a tracked target: a chat id, or REVIEW_TIMER_KEY
 *  for the flashcard review page. */
function targetInput(type: "active" | "stop", id: string, windowId: string): StudyInput {
	return id === REVIEW_TIMER_KEY ? { type, source: "review", windowId } : { type, chatId: id, windowId };
}

export type StudySendResult = { ok: true } | { ok: false; error?: string };

export interface StudyTrackerDeps {
	setInterval: (fn: () => void, ms: number) => unknown;
	clearInterval: (handle: unknown) => void;
	setTimeout: (fn: () => void, ms: number) => unknown;
	hasFocus: () => boolean;
	randomId: () => string;
	send: (input: StudyInput, opts: { bypassQueue: boolean }) => Promise<StudySendResult>;
}

export function createStudyTracker(deps: StudyTrackerDeps) {
	const windowId = deps.randomId();
	let chatId: string | null = null;
	let started = false;
	/** An "active" went out for the current chat and no "stop" since. */
	let active = false;
	let inputSince = false;
	/** "active" was refused chat_not_started: retry on every tick. */
	let retry = false;
	/** chat_not_found for this chat id: silent until the id changes. */
	let silenced: string | null = null;
	let last: { screenX: number; screenY: number } | null = null;
	let queue: Promise<unknown> = Promise.resolve();

	function dispatch(input: StudyInput, bypassQueue: boolean): Promise<StudySendResult> {
		const run = async (): Promise<StudySendResult> => {
			try {
				return await deps.send(input, { bypassQueue });
			} catch {
				return { ok: false };
			}
		};
		if (bypassQueue) return run();
		const result = queue.then(run);
		queue = result;
		return result;
	}

	function sendActive(): void {
		if (!chatId || !started || silenced === chatId) return;
		const id = chatId;
		active = true;
		inputSince = false;
		void dispatch(targetInput("active", id, windowId), false).then((res) => {
			if (res.ok) {
				if (chatId === id) retry = false;
			} else if (res.error === "chat_not_started") {
				if (chatId === id) retry = true;
			} else if (res.error === "chat_not_found") {
				silenced = id;
			}
		});
	}

	function sendStop(bypassQueue: boolean): void {
		if (!chatId || !active) return;
		active = false;
		void dispatch(targetInput("stop", chatId, windowId), bypassQueue);
	}

	function checkFocus(): void {
		if (active && !deps.hasFocus()) sendStop(false);
	}

	const timer = deps.setInterval(() => {
		if (!chatId || !started) return;
		checkFocus();
		if (!deps.hasFocus()) return;
		if (retry || inputSince) sendActive();
	}, STUDY_PING_MS);

	return {
		windowId,
		setChat(nextId: string | null, nextStarted: boolean): void {
			if (nextId !== chatId) {
				sendStop(false);
				chatId = nextId;
				started = nextStarted;
				active = false;
				inputSince = false;
				retry = false;
				silenced = null;
				if (chatId && started && deps.hasFocus()) sendActive();
				return;
			}
			const wasStarted = started;
			started = nextStarted;
			if (!wasStarted && started && deps.hasFocus()) sendActive();
		},
		focus(): void {
			if (chatId && started) sendActive();
		},
		blur(): void {
			deps.setTimeout(checkFocus, 0);
		},
		visibility(hidden: boolean): void {
			if (hidden) sendStop(false);
			else if (deps.hasFocus() && chatId && started) sendActive();
		},
		unload(): void {
			sendStop(true);
		},
		checkFocus,
		input(event: { type: string; screenX?: number; screenY?: number }): void {
			if (isStudyInput(event, last)) inputSince = true;
			if (event.type === "pointermove" && typeof event.screenX === "number" && typeof event.screenY === "number") {
				last = { screenX: event.screenX, screenY: event.screenY };
			}
		},
		/** Resolves once every request sent so far has settled. */
		settled(): Promise<void> {
			return queue.then(() => {}, () => {});
		},
		noteInput(): void {
			inputSince = true;
		},
		dispose(): void {
			deps.clearInterval(timer);
			sendStop(false);
		},
	};
}

export type StudyTracker = ReturnType<typeof createStudyTracker>;

/** What the app page at `pathname` tracks: a session (`/chat/<id>`), the
 *  Flashcards plugin's pages (review), or nothing. A session is reported as
 *  started; the backend's chat_not_started refusal drives the retry. */
export function routeTarget(pathname: string): { id: string | null; started: boolean } {
	const chat = /^\/chat\/([A-Za-z0-9_-]+)\/?$/.exec(pathname);
	if (chat) return { id: chat[1]!, started: true };
	if (/^\/plugins\/flashcards(\/|$)/.test(pathname)) return { id: REVIEW_TIMER_KEY, started: true };
	return { id: null, started: false };
}

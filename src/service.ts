/**
 * Study-time service: applies the pure timer transitions (study-time.ts) to
 * the open-timer file and the interval history, and answers the history
 * summary. Every operation starts by closing stale timers, so no background
 * sweeper is needed. Synchronous throughout, so operations never interleave.
 */

import {
	applyActive,
	applyStop,
	chatHasStarted,
	closeAllOpen,
	closeAtLastPing,
	closeStale,
	studyTimerKey,
	summarizeStudy,
} from "./study-time.ts";
import type { OpenStudyTimers, StudyInput, StudyInterval, StudyRangeKey, StudyResult, StudySummary } from "./contracts.ts";
import type { StudySettings } from "./settings.ts";
import type { StudyStore } from "./store.ts";

export interface StudyServiceDeps {
	store: StudyStore;
	settings: () => StudySettings;
	/** The saved session's native messages, or null when it does not exist. */
	getChatMessages: (chatId: string) => readonly { role: string }[] | null;
}

export function createStudyService({ store, settings, getChatMessages }: StudyServiceDeps) {
	/** Append what closed (history first), then rewrite open.json if it changed. */
	function persist(before: OpenStudyTimers, after: OpenStudyTimers, closed: StudyInterval[]): void {
		store.appendIntervals(closed);
		if (after !== before) store.writeOpen(after);
		for (const i of closed) {
			console.info(`[study-timer] ${i.chatId ?? i.source} ${Math.round((Date.parse(i.end) - Date.parse(i.start)) / 1000)}s ${i.endReason}`);
		}
	}

	function recordStudy(input: StudyInput, now = new Date()): StudyResult {
		const idleMs = settings().idleMinutes * 60_000;
		const original = store.readOpen();
		const stale = closeStale(original, now, idleMs);
		let open = stale.open;
		const closed = [...stale.closed];
		let result: StudyResult = { ok: true };

		if (input.type === "closeAll") {
			const step = closeAllOpen(open, now, "stop");
			open = step.open;
			closed.push(...step.closed);
		} else if (input.type === "stop") {
			const step = applyStop(open, { chatId: studyTimerKey(input), windowId: input.windowId }, now);
			open = step.open;
			closed.push(...step.closed);
		} else if ("source" in input) {
			// Flashcard review: no chat to check.
			const step = applyActive(open, { chatId: studyTimerKey(input), windowId: input.windowId }, now);
			open = step.open;
			closed.push(...step.closed);
		} else {
			const existing = Object.hasOwn(open.timers, input.chatId) ? open.timers[input.chatId] : undefined;
			if (existing && existing.windowId === input.windowId) {
				const step = applyActive(open, input, now);
				open = step.open;
				closed.push(...step.closed);
			} else {
				// A different page's timer is closed even if this request is refused.
				const took = closeAtLastPing(open, input.chatId);
				open = took.open;
				closed.push(...took.closed);
				const messages = getChatMessages(input.chatId);
				if (!messages) {
					result = { ok: false, error: "chat_not_found" };
				} else if (!chatHasStarted(messages)) {
					result = { ok: false, error: "chat_not_started" };
				} else {
					const step = applyActive(open, input, now);
					open = step.open;
					closed.push(...step.closed);
				}
			}
		}

		persist(original, open, closed);
		if (!result.ok) console.info(`[study-timer] refused ${input.type} ${result.error}`);
		return result;
	}

	function studyHistory(tz: string, range: StudyRangeKey, now = new Date()): StudySummary {
		const { idleMinutes, weekStart } = settings();
		const original = store.readOpen();
		const stale = closeStale(original, now, idleMinutes * 60_000);
		persist(original, stale.open, stale.closed);
		return summarizeStudy({ intervals: store.readIntervals(), tz, weekStart, range, now, idleMinutes });
	}

	/** Plugin deactivation: close every open timer now. Never throws. */
	function closeAllOnDeactivate(now = new Date()): void {
		try {
			const original = store.readOpen();
			const stale = closeStale(original, now, settings().idleMinutes * 60_000);
			const all = closeAllOpen(stale.open, now, "stop");
			persist(original, all.open, [...stale.closed, ...all.closed]);
		} catch (err) {
			console.error("[study-timer] deactivation close failed:", err);
		}
	}

	return { recordStudy, studyHistory, closeAllOnDeactivate };
}

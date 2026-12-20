/**
 * Study Timer backend: records study intervals and answers the history
 * summary for the frontend. Operations:
 *
 *   record   StudyInput            → StudyResult
 *   history  { tz, range }         → StudySummary
 *   sessions                       → { id, title }[] (labels for the per-chat bars)
 *   get-settings                   → StudySettings
 *   set-settings Partial<settings> → StudySettings
 *
 * Every file operation is synchronous, so handlers never interleave.
 */

import type { PluginBackendContext } from "learnharness-plugin-api";
import { STUDY_RANGE_KEYS, type StudyRangeKey } from "./contracts.ts";
import { createStudyService } from "./service.ts";
import { parseSettingsPatch } from "./settings.ts";
import { createSettingsStore, createStudyStore } from "./store.ts";
import { isValidTimeZone, parseStudyInput } from "./study-time.ts";

type Context = Pick<PluginBackendContext, "dataDirectory" | "signal" | "handle" | "cleanup"> & {
	learning: Pick<PluginBackendContext["learning"], "getSession" | "listSessions">;
};

export function activate(ctx: Context): void {
	const settingsStore = createSettingsStore(ctx.dataDirectory);
	const service = createStudyService({
		store: createStudyStore(ctx.dataDirectory),
		settings: () => settingsStore.read(),
		getChatMessages(chatId) {
			try {
				return ctx.learning.getSession(chatId)?.messages ?? null;
			} catch {
				return null; // an id the host refuses is no session
			}
		},
	});

	function requireActive(): void {
		if (ctx.signal.aborted) throw new Error("Study Timer is disabled.");
	}

	ctx.handle("record", (input) => {
		requireActive();
		return service.recordStudy(parseStudyInput(input));
	});

	ctx.handle("history", (input) => {
		requireActive();
		const r = (input ?? {}) as { tz?: unknown; range?: unknown };
		if (typeof r.tz !== "string" || !isValidTimeZone(r.tz)) throw new Error("Invalid time zone.");
		if (typeof r.range !== "string" || !(STUDY_RANGE_KEYS as readonly string[]).includes(r.range)) throw new Error("Invalid range.");
		return service.studyHistory(r.tz, r.range as StudyRangeKey);
	});

	ctx.handle("sessions", () => {
		requireActive();
		return ctx.learning.listSessions().map((s) => ({ id: s.id, title: s.title }));
	});

	ctx.handle("get-settings", () => {
		requireActive();
		return settingsStore.read();
	});

	ctx.handle("set-settings", (input) => {
		requireActive();
		const next = { ...settingsStore.read(), ...parseSettingsPatch(input) };
		settingsStore.write(next);
		return next;
	});

	ctx.cleanup(() => service.closeAllOnDeactivate());
}

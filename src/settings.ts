/**
 * Study Timer settings: the idle limit and the first day of the week. The
 * host does not store plugin settings, so the backend keeps them in
 * settings.json beside the history (store.ts). Browser-safe.
 */

export interface StudySettings {
	idleMinutes: number;
	weekStart: "monday" | "sunday";
}

export const DEFAULT_SETTINGS: StudySettings = { idleMinutes: 5, weekStart: "monday" };

export const IDLE_MINUTES_MIN = 1;
export const IDLE_MINUTES_MAX = 60;

export function idleMinutesError(value: number): string | undefined {
	if (!Number.isInteger(value) || value < IDLE_MINUTES_MIN || value > IDLE_MINUTES_MAX) {
		return `Enter a whole number from ${IDLE_MINUTES_MIN} to ${IDLE_MINUTES_MAX}.`;
	}
	return undefined;
}

/** Merge a stored record over `base`, clamp-never-reject: a finite
 *  idleMinutes rounds and clamps to 1–60; anything else invalid drops. */
export function sanitizeSettings(raw: unknown, base: StudySettings = DEFAULT_SETTINGS): StudySettings {
	const out = { ...base };
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return out;
	const r = raw as Record<string, unknown>;
	if (typeof r.idleMinutes === "number" && Number.isFinite(r.idleMinutes)) {
		out.idleMinutes = Math.min(IDLE_MINUTES_MAX, Math.max(IDLE_MINUTES_MIN, Math.round(r.idleMinutes)));
	}
	if (r.weekStart === "monday" || r.weekStart === "sunday") out.weekStart = r.weekStart;
	return out;
}

/** Strict check for a change request: every given field must be valid. */
export function parseSettingsPatch(raw: unknown): Partial<StudySettings> {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected a settings object.");
	const r = raw as Record<string, unknown>;
	const out: Partial<StudySettings> = {};
	for (const key of Object.keys(r)) {
		if (key === "idleMinutes") {
			const value = r.idleMinutes;
			if (typeof value !== "number" || idleMinutesError(value)) throw new Error(idleMinutesError(Number(value)) ?? "Invalid idle limit.");
			out.idleMinutes = value;
		} else if (key === "weekStart") {
			if (r.weekStart !== "monday" && r.weekStart !== "sunday") throw new Error("Week start must be monday or sunday.");
			out.weekStart = r.weekStart;
		} else {
			throw new Error(`Unknown setting: ${key}`);
		}
	}
	return out;
}

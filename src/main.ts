/**
 * Study Timer frontend: one tracker per window, pointed at whatever the
 * current page tracks (routeTarget), plus the sidebar action, the history
 * page and the settings rows.
 */

import type { PluginFrontendContext, PluginSettingsSchema } from "learnharness-plugin-api";
import type { StudyInput } from "./contracts.ts";
import { DEFAULT_SETTINGS, IDLE_MINUTES_MAX, IDLE_MINUTES_MIN, idleMinutesError, type StudySettings } from "./settings.ts";
import { createStudyTracker, routeTarget, type StudySendResult } from "./tracker.ts";
import { mountHistory } from "./view.ts";

async function send(ctx: PluginFrontendContext, input: StudyInput): Promise<StudySendResult> {
	try {
		const res = await ctx.call<{ ok: true } | { ok: false; error?: string }>("record", input);
		return res.ok ? { ok: true } : { ok: false, error: res.error };
	} catch {
		return { ok: false };
	}
}

function startTracking(ctx: PluginFrontendContext): { dispose: () => void; flush: () => Promise<void> } {
	let current: string | null = null;
	let currentStarted = false;
	// The host has no navigation event: re-read the page on every tick and
	// every learner event, before the tracker acts on it.
	function sync(): void {
		const next = routeTarget(ctx.app.pathname());
		if (next.id === current && next.started === currentStarted) return;
		current = next.id;
		currentStarted = next.started;
		tracker.setChat(next.id, next.started);
	}
	const tracker = createStudyTracker({
		setInterval: (fn, ms) => window.setInterval(() => { sync(); fn(); }, ms),
		clearInterval: (h) => window.clearInterval(h as number),
		setTimeout: (fn, ms) => window.setTimeout(fn, ms),
		hasFocus: () => document.hasFocus(),
		randomId: () => crypto.randomUUID(),
		send: (input) => send(ctx, input),
	});

	const onInput = (e: Event) => {
		sync();
		tracker.input(e as unknown as { type: string; screenX?: number; screenY?: number });
	};
	const onFocus = () => { sync(); tracker.focus(); };
	const onBlur = () => tracker.blur();
	const onVisibility = () => { sync(); tracker.visibility(document.hidden); };
	const onPageHide = () => tracker.unload();
	const onPageShow = (e: PageTransitionEvent) => {
		if (e.persisted && document.hasFocus()) { sync(); tracker.focus(); }
	};
	const onPopState = () => sync();
	const inputEvents = ["keydown", "pointerdown", "wheel", "touchmove", "pointermove"] as const;
	for (const type of inputEvents) window.addEventListener(type, onInput, { capture: true, passive: true });
	window.addEventListener("focus", onFocus);
	window.addEventListener("blur", onBlur);
	document.addEventListener("visibilitychange", onVisibility);
	window.addEventListener("pagehide", onPageHide);
	window.addEventListener("pageshow", onPageShow);
	window.addEventListener("popstate", onPopState);
	sync();

	const dispose = () => {
		for (const type of inputEvents) window.removeEventListener(type, onInput, { capture: true });
		window.removeEventListener("focus", onFocus);
		window.removeEventListener("blur", onBlur);
		document.removeEventListener("visibilitychange", onVisibility);
		window.removeEventListener("pagehide", onPageHide);
		window.removeEventListener("pageshow", onPageShow);
		window.removeEventListener("popstate", onPopState);
		tracker.dispose();
	};
	// Before the history loads: apply the current page (a stop for the page
	// just left) and wait for it to land, so that time is included.
	const flush = () => {
		sync();
		return tracker.settled();
	};
	return { dispose, flush };
}

function registerSettingsRows(ctx: PluginFrontendContext): void {
	let handle: { update(schema: PluginSettingsSchema): void; dispose(): void } | null = null;
	const rows = (value: StudySettings): PluginSettingsSchema["rows"] => [
		{
			key: "idleMinutes",
			type: "number",
			label: "Idle limit (minutes)",
			description: `Study time pauses after this many minutes without input (${IDLE_MINUTES_MIN}–${IDLE_MINUTES_MAX}).`,
			value: value.idleMinutes,
			min: IDLE_MINUTES_MIN,
			max: IDLE_MINUTES_MAX,
			step: 1,
			validate: idleMinutesError,
			async onChange(idleMinutes: number) { apply(await ctx.call<StudySettings>("set-settings", { idleMinutes })); },
		},
		{
			key: "weekStart",
			type: "dropdown",
			label: "Week starts on",
			description: "The first day of \"This week\" and of each column in the 52-week grid.",
			value: value.weekStart,
			options: [{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }],
			async onChange(weekStart: string) { apply(await ctx.call<StudySettings>("set-settings", { weekStart })); },
		},
	];
	function apply(value: StudySettings): void {
		if (ctx.signal.aborted) return;
		if (handle) handle.update({ rows: rows(value) });
		else handle = ctx.registerSettings({ rows: rows(value) });
	}
	ctx.call<StudySettings>("get-settings").then(apply, () => apply(DEFAULT_SETTINGS));
	ctx.cleanup(() => handle?.dispose());
}

export function activate(ctx: PluginFrontendContext): void {
	const tracking = startTracking(ctx);
	ctx.cleanup(tracking.dispose);
	ctx.registerView({ id: "history", name: "Study time", mount: (container, signal) => mountHistory(ctx, container, signal, tracking.flush) });
	ctx.registerAction({ id: "open-study-time", name: "Study time", run: () => ctx.app.openView("history") });
	ctx.placeAction({ id: "study-time-sidebar", actionId: "open-study-time", location: "sidebar" });
	registerSettingsRows(ctx);
}

/**
 * THE STUDY TIME PAGE: cards, a per-chat bar chart, a time-of-day histogram
 * and a 52-week contribution grid, as plain DOM on the app's theme
 * variables (no chart library). renderBody is a pure render (summary in,
 * elements out); mountHistory owns the fetches and the range control.
 */

import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { StudyRangeKey, StudySummary } from "./contracts.ts";
import { formatStudyDuration } from "./study-time.ts";

const RANGES: { key: StudyRangeKey; label: string }[] = [
	{ key: "week", label: "This week" },
	{ key: "month", label: "This month" },
	{ key: "last7", label: "Last 7 days" },
	{ key: "last30", label: "Last 30 days" },
	{ key: "all", label: "All time" },
];

type State = "loading" | "ready" | "error";

const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthLabel = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });
const weekdayLabel = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });

function utcDate(date: string): Date {
	return new Date(`${date}T00:00:00Z`);
}

function minutesLabel(n: number): string {
	return n === 1 ? "1 minute" : `${n} minutes`;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
	const node = doc.createElement(tag);
	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;
	return node;
}

function grid(doc: Document, g: StudySummary["grid"]): HTMLElement {
	const columns = Math.ceil(g.days.length / 7);
	// One grid for labels and cells: columns share the width (cells are square,
	// so row heights follow), which keeps the grid inside its container.
	const root = el(doc, "div", "st-grid");
	root.style.gridTemplateColumns = `auto repeat(${columns}, minmax(0, 1fr))`;
	for (let c = 0; c < columns; c++) {
		const first = g.days[c * 7];
		const prev = c > 0 ? g.days[(c - 1) * 7] : undefined;
		if (!first || (prev && prev.date.slice(5, 7) === first.date.slice(5, 7))) continue;
		const label = el(doc, "span", "st-grid-month", monthLabel.format(utcDate(first.date)));
		label.style.gridRow = "1";
		label.style.gridColumn = String(c + 2);
		root.append(label);
	}
	for (const r of [0, 2, 4]) {
		const day = g.days[r];
		if (!day) continue;
		const label = el(doc, "span", "st-grid-weekday", weekdayLabel.format(utcDate(day.date)));
		label.style.gridRow = String(r + 2);
		label.style.gridColumn = "1";
		root.append(label);
	}
	g.days.forEach((d, i) => {
		const cell = el(doc, "div", "st-grid-cell");
		cell.dataset.level = String(d.level);
		cell.title = `${dayLabel.format(utcDate(d.date))} · ${formatStudyDuration(d.ms)}`;
		cell.style.gridRow = String((i % 7) + 2);
		cell.style.gridColumn = String(Math.floor(i / 7) + 2);
		if (d.level > 0) cell.style.opacity = String(d.level * 0.25);
		root.append(cell);
	});
	return root;
}

function section(doc: Document, title: string, body: HTMLElement): HTMLElement {
	const s = el(doc, "section");
	s.append(el(doc, "h3", "st-heading", title), body);
	return s;
}

/** Everything below the range control. */
export function renderBody(doc: Document, summary: StudySummary, titles: ReadonlyMap<string, string>): HTMLElement {
	const root = el(doc, "div", "st-body");
	const perChat = summary.range.perChat;
	const maxChat = Math.max(0, ...perChat.map((c) => c.ms));
	const hours = summary.range.hours;
	const maxHour = Math.max(0, ...hours);

	if (perChat.length === 0) {
		root.append(section(doc, "By chat", el(doc, "p", "st-note", "No study time in this period.")));
	} else {
		const list = el(doc, "div", "st-bars");
		for (const c of perChat) {
			const label = "source" in c ? "Flashcard review" : (titles.get(c.chatId) ?? "deleted chat");
			const row = el(doc, "div", "st-bar-row");
			const name = el(doc, "span", "st-bar-label", label);
			name.title = label;
			const track = el(doc, "div", "st-bar-track");
			const fill = el(doc, "div", "st-bar-fill");
			fill.style.width = `${(c.ms / maxChat) * 100}%`;
			track.append(fill);
			row.append(name, track, el(doc, "span", "st-bar-value", formatStudyDuration(c.ms)));
			list.append(row);
		}
		root.append(section(doc, "By chat", list));
	}

	if (maxHour === 0) {
		root.append(section(doc, "Time of day", el(doc, "p", "st-note", "No study time in this period.")));
	} else {
		const wrap = el(doc, "div");
		const bars = el(doc, "div", "st-hours");
		hours.forEach((ms, h) => {
			const bar = el(doc, "div", "st-hour-bar");
			bar.title = `${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00 · ${formatStudyDuration(ms)}`;
			bar.style.height = `${(ms / maxHour) * 100}%`;
			bars.append(bar);
		});
		// each label sits under its own bar's left edge (hour / 24)
		const axis = el(doc, "div", "st-hours-axis");
		for (const h of [0, 6, 12, 18]) {
			const tick = el(doc, "span", undefined, String(h));
			tick.style.left = `${(h / 24) * 100}%`;
			axis.append(tick);
		}
		wrap.append(bars, axis);
		root.append(section(doc, "Time of day", wrap));
	}

	root.append(section(doc, "Last 52 weeks", grid(doc, summary.grid)));
	return root;
}

export function mountHistory(ctx: PluginFrontendContext, container: HTMLElement, signal: AbortSignal, beforeLoad: () => Promise<void>): () => void {
	const doc = container.ownerDocument;
	const page = el(doc, "div", "st-page");
	const explanation = el(doc, "p", "st-note");
	const cards = el(doc, "div", "st-cards");
	const rangeHost = el(doc, "div", "st-range");
	const content = el(doc, "div");
	page.append(explanation, cards, rangeHost, content);
	container.append(page);

	let range: StudyRangeKey = "week";
	let summary: StudySummary | null = null;
	let titles: ReadonlyMap<string, string> = new Map();
	let state: State = "loading";
	let request = 0;

	const rangeControl = ctx.ui.mountSegmentedControl(rangeHost, {
		label: "Range",
		value: range,
		options: RANGES.map((r) => ({ value: r.key, label: r.label })),
		onChange: (value) => {
			range = value as StudyRangeKey;
			rangeControl.update({ value });
			void load(false);
		},
	}, { signal });

	function render(): void {
		const idle = summary ? minutesLabel(summary.idleMinutes) : "N minutes";
		explanation.textContent = `Counts time in a chat or on the Flashcards pages while the window is focused and you are typing, clicking, scrolling or moving the mouse. Pauses after ${idle} without input.`;
		cards.replaceChildren();
		content.replaceChildren();
		page.classList.toggle("st-loading", state === "loading" && summary !== null);
		const empty = summary !== null && summary.cards.totalMs === 0;
		cards.hidden = rangeHost.hidden = summary === null || empty || state === "error";
		if (state === "error") {
			content.append(el(doc, "p", "st-note", "Could not load study time."));
		} else if (!summary) {
			content.append(el(doc, "p", "st-note", "Loading…"));
		} else if (empty) {
			content.append(el(doc, "p", "st-note", `No study time yet. Time spent in a chat appears here after you leave the chat, switch windows, or go ${idle} without input.`));
		} else {
			for (const [label, ms] of [["Today", summary.cards.todayMs], ["This week", summary.cards.weekMs], ["Total", summary.cards.totalMs]] as const) {
				const card = el(doc, "div", "st-card");
				card.append(el(doc, "div", "st-card-label", label), el(doc, "div", "st-card-value", formatStudyDuration(ms)));
				cards.append(card);
			}
			content.append(renderBody(doc, summary, titles));
		}
	}

	async function load(withTitles: boolean): Promise<void> {
		const mine = ++request;
		state = "loading";
		render();
		try {
			await beforeLoad();
			const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
			const [next, sessions] = await Promise.all([
				ctx.call<StudySummary>("history", { tz, range }),
				withTitles ? ctx.call<{ id: string; title: string }[]>("sessions") : Promise.resolve(null),
			]);
			if (signal.aborted || mine !== request) return; // left, or a newer range is selected
			if (sessions) titles = new Map(sessions.map((s) => [s.id, s.title]));
			summary = next;
			state = "ready";
		} catch {
			if (signal.aborted || mine !== request) return;
			state = "error";
		}
		render();
	}

	const offResync = ctx.onResync(() => void load(true));
	void load(true);
	return () => {
		offResync();
		rangeControl.dispose();
		page.remove();
	};
}

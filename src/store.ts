/**
 * Study-time persistence, under the plugin's data directory: the append-only
 * history intervals.jsonl, the working state open.json and settings.json. Synchronous
 * node:fs, so one operation's read-modify-write cannot interleave with
 * another's in the single server process.
 *
 * The JSONL reader tolerates torn lines: lines that fail to parse or fail
 * the shape check are skipped, so a crash mid-append never fails a read.
 * De-duplication is the summary's job (dedupeIntervals).
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { REVIEW_TIMER_KEY, type OpenStudyTimers, type StudyInterval } from "./contracts.ts";
import { DEFAULT_SETTINGS, sanitizeSettings, type StudySettings } from "./settings.ts";

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const END_REASONS = ["stop", "idle", "shutdown"];

export interface StudyStore {
	readIntervals(): StudyInterval[];
	appendIntervals(list: StudyInterval[]): void;
	readOpen(): OpenStudyTimers;
	writeOpen(open: OpenStudyTimers): void;
}

function isValidInterval(v: unknown): v is StudyInterval {
	if (v === null || typeof v !== "object") return false;
	const r = v as Record<string, unknown>;
	return (
		r.v === 1 &&
		// A chat interval, or a review one (no chatId).
		(r.source === "review" ? r.chatId === undefined : typeof r.chatId === "string" && ID_PATTERN.test(r.chatId)) &&
		typeof r.start === "string" &&
		!Number.isNaN(Date.parse(r.start)) &&
		typeof r.end === "string" &&
		!Number.isNaN(Date.parse(r.end)) &&
		typeof r.endReason === "string" &&
		END_REASONS.includes(r.endReason)
	);
}

/** Write via a temporary sibling and rename, so a crash never leaves a
 *  half-written file. */
export function writeFileAtomicSync(file: string, content: string): void {
	const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
	try {
		fs.writeFileSync(tmp, content, "utf-8");
		fs.renameSync(tmp, file);
	} catch (err) {
		fs.rmSync(tmp, { force: true });
		throw err;
	}
}

export function createStudyStore(directory: string): StudyStore {
	const intervalsFile = path.join(directory, "intervals.jsonl");
	const openFile = path.join(directory, "open.json");

	function readIntervals(): StudyInterval[] {
		let raw: string;
		try {
			raw = fs.readFileSync(intervalsFile, "utf-8");
		} catch {
			return [];
		}
		const out: StudyInterval[] = [];
		let skipped = 0;
		for (const line of raw.split("\n")) {
			if (!line.trim()) continue;
			let parsed: unknown;
			try {
				parsed = JSON.parse(line);
			} catch {
				skipped++;
				continue;
			}
			if (isValidInterval(parsed)) {
				const owner = parsed.source === "review" ? { source: "review" as const } : { chatId: parsed.chatId };
				out.push({ v: 1, ...owner, start: parsed.start, end: parsed.end, endReason: parsed.endReason });
			}
			else skipped++;
		}
		if (skipped) console.warn(`[study-timer] skipped ${skipped} unreadable line(s) in intervals.jsonl`);
		return out;
	}

	function appendIntervals(list: StudyInterval[]): void {
		if (!list.length) return;
		fs.mkdirSync(directory, { recursive: true });
		let prefix = "";
		try {
			const size = fs.statSync(intervalsFile).size;
			if (size > 0) {
				const fd = fs.openSync(intervalsFile, "r");
				try {
					const last = Buffer.alloc(1);
					fs.readSync(fd, last, 0, 1, size - 1);
					if (last[0] !== 0x0a) prefix = "\n"; // torn last line: don't merge with the next record
				} finally {
					fs.closeSync(fd);
				}
			}
		} catch {
			/* no file yet */
		}
		fs.appendFileSync(intervalsFile, prefix + list.map((i) => `${JSON.stringify(i)}\n`).join(""), "utf-8");
	}

	function readOpen(): OpenStudyTimers {
		const empty: OpenStudyTimers = { v: 1, timers: {} };
		let parsed: unknown;
		try {
			parsed = JSON.parse(fs.readFileSync(openFile, "utf-8"));
		} catch {
			return empty;
		}
		if (parsed === null || typeof parsed !== "object") return empty;
		const r = parsed as { v?: unknown; timers?: unknown };
		if (r.v !== 1 || r.timers === null || typeof r.timers !== "object" || Array.isArray(r.timers)) return empty;
		const timers: OpenStudyTimers["timers"] = {};
		for (const [chatId, entry] of Object.entries(r.timers as Record<string, unknown>)) {
			if ((!ID_PATTERN.test(chatId) && chatId !== REVIEW_TIMER_KEY) || entry === null || typeof entry !== "object") continue;
			const e = entry as Record<string, unknown>;
			if (
				typeof e.start !== "string" ||
				Number.isNaN(Date.parse(e.start)) ||
				typeof e.lastPing !== "string" ||
				Number.isNaN(Date.parse(e.lastPing)) ||
				typeof e.windowId !== "string" ||
				!ID_PATTERN.test(e.windowId)
			) {
				continue;
			}
			Object.defineProperty(timers, chatId, {
				value: { start: e.start, lastPing: e.lastPing, windowId: e.windowId },
				enumerable: true,
				writable: true,
				configurable: true,
			});
		}
		return { v: 1, timers };
	}

	function writeOpen(open: OpenStudyTimers): void {
		fs.mkdirSync(directory, { recursive: true });
		writeFileAtomicSync(openFile, JSON.stringify(open));
	}

	return { readIntervals, appendIntervals, readOpen, writeOpen };
}

export function createSettingsStore(directory: string) {
	const file = path.join(directory, "settings.json");
	return {
		read(): StudySettings {
			try {
				return sanitizeSettings(JSON.parse(fs.readFileSync(file, "utf-8")));
			} catch {
				return { ...DEFAULT_SETTINGS };
			}
		},
		write(settings: StudySettings): void {
			fs.mkdirSync(directory, { recursive: true });
			writeFileAtomicSync(file, JSON.stringify(settings));
		},
	};
}

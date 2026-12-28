// SponsorBlock for Spicetify - skips crowdsourced sponsor segments in Spotify podcasts.
// SPDX-License-Identifier: GPL-3.0-only
//
// Adapted from:
//  - Spot-SponsorBlock  https://github.com/Spot-SponsorBlock/Spot-SponsorBlock-Extension
//  - EeveeSpotify       https://github.com/SideloadLabs/EeveeSpotifyReincarnated
//  - vitrine            https://github.com/My-Name-Is-Jeff/vitrine
// Segment data: https://sponsor.ajay.app

(async function SponsorBlock() {
	"use strict";

	while (
		!(window.Spicetify?.Player?.origin && Spicetify.LocalStorage && Spicetify.PopupModal && Spicetify.Menu && Spicetify.Playbar && document.body)
	) {
		await new Promise((r) => setTimeout(r, 200));
	}
	if (window.__sponsorBlockLoaded) return;
	window.__sponsorBlockLoaded = true;

	// ---------------------------------------------------------------- constants

	const VERSION = "1.0.2";
	const CLIENT = `Spicetify-SponsorBlock/${VERSION}`;
	const DEFAULT_SERVER = "https://sponsor.ajay.app";
	const POLL_MS = 250;
	const SEEK_TIMEOUT_MS = 2500;
	const RETRY_MS = 30000;
	const CHAIN_GAP = 0.3; // seconds between two segments still skipped in one go
	const MIN_GAIN = 0.8; // never seek to save less than this
	const DURATION_TOLERANCE = 5; // seconds, see timingsUncertain()
	// Podcasts with dynamic ads give each listener a different file, so segments
	// sent from them are wrong for everyone else. Off until they are detected.
	const SUBMISSIONS_ENABLED = false;

	const isFrench = (Spicetify.Locale?._locale || navigator.language || "en").toLowerCase().startsWith("fr");
	const L = (en, fr) => (isFrench ? fr : en);

	const CATEGORIES = {
		sponsor: { name: L("Sponsor", "Sponsor"), color: "#00d400", action: "auto" },
		selfpromo: { name: L("Self-promotion", "Autopromotion"), color: "#ffff00", action: "auto" },
		interaction: { name: L("Interaction reminder", "Rappel d'interaction"), color: "#cc00ff", action: "auto" },
		intro: { name: L("Intro", "Intro"), color: "#00ffff", action: "off" },
		outro: { name: L("Outro / credits", "Outro / crédits"), color: "#0202ed", action: "off" },
		preview: { name: L("Preview / recap", "Aperçu / récap"), color: "#008fd6", action: "off" },
		hook: { name: L("Hook / greetings", "Accroche / salutations"), color: "#009088", action: "off" },
		filler: { name: L("Filler / tangent", "Digression / blague"), color: "#7300ff", action: "off" },
	};
	const ACTIONS = {
		off: L("Off", "Désactivé"),
		show: L("Show only", "Afficher"),
		manual: L("Ask", "Demander"),
		auto: L("Auto skip", "Passer"),
	};

	// ------------------------------------------------------------------ storage

	const KEY = "sponsorblock:";
	const load = (key, fallback) => {
		try {
			return JSON.parse(Spicetify.LocalStorage.get(KEY + key)) ?? fallback;
		} catch {
			return fallback;
		}
	};
	const save = (key, value) => Spicetify.LocalStorage.set(KEY + key, JSON.stringify(value));

	const defaultOptions = () => ({
		enabled: true,
		showOverlay: true,
		showToast: true,
		respectManualSeek: false,
		skipMine: true,
		minDuration: 1,
		toastSeconds: 6,
		server: DEFAULT_SERVER,
		actions: Object.fromEntries(Object.entries(CATEGORIES).map(([k, c]) => [k, c.action])),
		colors: Object.fromEntries(Object.entries(CATEGORIES).map(([k, c]) => [k, c.color])),
	});
	const mergeOptions = (saved) => {
		const d = defaultOptions();
		return { ...d, ...saved, actions: { ...d.actions, ...saved.actions }, colors: { ...d.colors, ...saved.colors } };
	};

	let options = mergeOptions(load("options", {}));
	const hidden = new Set(load("hidden", [])); // UUIDs never skipped on this device
	const votes = load("votes", {}); // UUID -> "up" | "down"
	const mine = load("mine", {}); // episode ID -> own submitted segments
	const drafts = load("drafts", {}); // episode ID -> { start, end, category }

	const newUserID = () => {
		const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
		return Array.from(crypto.getRandomValues(new Uint32Array(36)), (n) => chars[n % chars.length]).join("");
	};
	// Acts as a password for submissions and votes. Created on first use only.
	const userID = () => {
		let id = load("userID", null);
		if (typeof id !== "string" || id.length < 32) save("userID", (id = newUserID()));
		return id;
	};

	// ---------------------------------------------------------------------- API

	const apiURL = (path, query = {}) => {
		const url = new URL(options.server.trim());
		url.pathname = path;
		url.search = new URLSearchParams(query).toString();
		return url;
	};

	async function request(url, init = {}) {
		const res = await fetch(url, { cache: "no-store", ...init, signal: AbortSignal.timeout(10000) });
		const text = await res.text();
		if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 300)}` : ""}`), { status: res.status });
		return text;
	}

	const enabledCategories = () => Object.keys(CATEGORIES).filter((c) => options.actions[c] !== "off");

	// Only the first 5 hex digits of the hashed episode ID are sent, so the
	// server cannot tell which episode is playing.
	async function fetchSegments(episodeID, categories) {
		const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(episodeID));
		const prefix = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 5);
		let text;
		try {
			text = await request(apiURL(`/api/skipSegments/${prefix}`, { service: "Spotify", categories: JSON.stringify(categories) }), {
				headers: { "X-CLIENT-NAME": CLIENT },
			});
		} catch (e) {
			if (e.status === 404) return [];
			throw e;
		}
		return JSON.parse(text)
			.filter((v) => v.videoID === episodeID)
			.flatMap((v) => v.segments)
			.filter((s) => s.actionType === "skip" && s.segment?.length === 2 && s.segment[1] > s.segment[0])
			.map((s) => ({ start: s.segment[0], end: s.segment[1], category: s.category, uuid: s.UUID, videoDuration: s.videoDuration || 0 }));
	}

	const submitSegment = async (episodeID, { start, end, category }, videoDuration) => {
		if (!SUBMISSIONS_ENABLED) throw new Error(L("Submissions are paused.", "Les envois sont en pause."));
		const text = await request(apiURL("/api/skipSegments"), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				service: "Spotify",
				videoID: episodeID,
				userID: userID(),
				userAgent: CLIENT,
				videoDuration,
				segments: [{ segment: [start, end], category, actionType: "skip" }],
			}),
		});
		try {
			return JSON.parse(text)[0].UUID;
		} catch {
			return undefined;
		}
	};

	// The vote endpoint's CORS preflight rejects X-CLIENT-NAME, so no custom
	// header here: that keeps it a "simple" request.
	const sendVote = (uuid, extra) => request(apiURL("/api/voteOnSponsorTime", { UUID: uuid, userID: userID(), ...extra }), { method: "POST" });

	// ------------------------------------------------------------------- player

	function readPlayer() {
		const s = Spicetify.Player.origin?._state;
		const uri = s?.item?.uri;
		if (!uri?.startsWith("spotify:episode:")) return null;
		// Spicetify.Player.getProgress() ignores the playback speed, which
		// drifts quickly on podcasts played at 1.5x.
		const elapsed = s.isPaused || s.isBuffering ? 0 : Math.max(0, Date.now() - s.timestamp) * (s.speed || 1);
		const duration = (s.duration || 0) / 1000;
		const position = (s.positionAsOfTimestamp + elapsed) / 1000;
		return {
			episodeID: uri.split(":")[2],
			playing: !s.isPaused,
			speed: s.speed || 1,
			duration,
			position: duration ? Math.min(position, duration) : position,
		};
	}

	// ------------------------------------------------------------------- engine

	let episodeID = null;
	let duration = 0;
	let serverSegments = [];
	let segments = [];
	let loadedKey = null;
	let loadToken = 0;
	let retryAt = 0;
	let status = "idle"; // idle | loading | ready | error
	let last = null; // { position, at, playing, speed }
	let pending = null; // our own seek waiting to land
	let prompt = null; // segment currently offered for manual skip
	const allowed = new Set(); // undone: play through once
	const dismissed = new Set(); // user seeked inside on purpose
	const prompted = new Set();

	const changed = () => {
		drawOverlay();
		refreshPanel?.();
	};

	function rebuildSegments() {
		const own = (episodeID && mine[episodeID]) || [];
		const extra = own.filter(
			(m) =>
				!serverSegments.some((s) => {
					const overlap = Math.min(s.end, m.end) - Math.max(s.start, m.start);
					const union = Math.max(s.end, m.end) - Math.min(s.start, m.start);
					return s.uuid === m.uuid || overlap / union >= 0.8;
				})
		);
		segments = [...serverSegments, ...extra.map((m) => ({ ...m, mine: true, videoDuration: 0 }))].sort((a, b) => a.start - b.start);
		changed();
	}

	function resetEpisode(id) {
		episodeID = id;
		duration = 0;
		serverSegments = [];
		loadedKey = null;
		loadToken++;
		retryAt = 0;
		status = "idle";
		last = pending = null;
		allowed.clear();
		dismissed.clear();
		prompted.clear();
		if (prompt) hideToast();
		prompt = null;
		rebuildSegments();
	}

	async function loadSegments() {
		const id = episodeID;
		const categories = enabledCategories();
		const key = `${options.server}|${categories}`;
		if (loadedKey === key || Date.now() < retryAt) return;
		loadedKey = key;
		const token = ++loadToken;
		status = "loading";
		try {
			const result = categories.length ? await fetchSegments(id, categories) : [];
			if (token !== loadToken) return;
			serverSegments = result;
			status = "ready";
		} catch (e) {
			if (token !== loadToken) return;
			console.warn("[SponsorBlock] could not load segments", e);
			loadedKey = null;
			retryAt = Date.now() + RETRY_MS;
			status = "error";
		}
		rebuildSegments();
	}

	// Dynamically inserted ads shift every timestamp. If the episode was not the
	// same length for the submitter, ask instead of skipping real content.
	const timingsUncertain = (s) => s.videoDuration > 0 && duration > 0 && Math.abs(s.videoDuration - duration) > DURATION_TOLERANCE;

	function actionFor(s) {
		const action = options.actions[s.category] ?? "off";
		if (s.mine && !options.skipMine) return action === "off" ? "off" : "show";
		return action === "auto" && timingsUncertain(s) ? "manual" : action;
	}

	const skippable = (s) =>
		s.end - s.start >= options.minDuration && !hidden.has(s.uuid) && !allowed.has(s.uuid) && !dismissed.has(s.uuid);

	function seek(target, uuids = []) {
		const from = last?.position ?? 0;
		pending = { target, from, uuids, at: Date.now(), deadline: Date.now() + SEEK_TIMEOUT_MS };
		Spicetify.Player.origin.seekTo(Math.round(target * 1000));
	}

	// Merge overlapping or touching auto-skipped segments into a single seek.
	function chainFrom(first) {
		const chain = [first];
		let end = first.end;
		for (const s of segments) {
			if (s !== first && s.start <= end + CHAIN_GAP && s.end > end && actionFor(s) === "auto" && skippable(s)) {
				chain.push(s);
				end = s.end;
			}
		}
		return { chain, end };
	}

	// Landing exactly on the end of the episode can stall it: stop just before.
	const landing = (end) => (duration > 1 ? Math.min(end + 0.05, duration - 0.5) : end + 0.05);

	function autoSkip(first, position) {
		const { chain, end } = chainFrom(first);
		const target = landing(end);
		if (target - position < MIN_GAIN) return false;
		const uuids = chain.map((s) => s.uuid);
		seek(target, uuids);
		if (options.showToast) {
			const names = [...new Set(chain.map((s) => CATEGORIES[s.category].name))].join(" + ");
			showToast(`${L("Skipped:", "Passé :")} ${names} (${Math.round(target - position)}s)`, options.toastSeconds, [
				[L("Undo", "Annuler"), () => undoSkip(chain)],
				...(first.mine
					? []
					: [
							["👍", () => vote(first, "up"), L("Upvote", "Voter pour")],
							["👎", () => vote(first, "down"), L("Downvote and never skip again", "Voter contre et ne plus passer")],
						]),
			]);
		}
		return true;
	}

	function undoSkip(chain) {
		if (!chain.every((s) => segments.some((x) => x.uuid === s.uuid))) return; // another episode
		for (const s of chain) allowed.add(s.uuid);
		seek(chain[0].start);
	}

	function offerSkip(s) {
		prompt = s;
		prompted.add(s.uuid);
		const uncertain = timingsUncertain(s) ? L(" - timings may be off", " - minutage incertain") : "";
		showToast(`${CATEGORIES[s.category].name} (${Math.round(s.end - s.start)}s)${uncertain}`, 0, [
			[L("Skip", "Passer"), () => prompt === s && seek(landing(s.end), [s.uuid])],
		]);
	}

	// Returns false while our own seek has not landed yet.
	function settleSeek(p, now) {
		if (!pending) return true;
		const drift = ((now - pending.at) / 1000) * p.speed;
		const near = (origin) => p.position >= origin - 1 && p.position <= origin + drift + 1.5;
		// Both can match on a very short jump: trust the closest one.
		const closer = Math.abs(p.position - pending.target - drift) <= Math.abs(p.position - pending.from - drift);
		if (near(pending.target) && (closer || !near(pending.from))) {
			pending = null;
			last = null; // not a manual seek
			return true;
		}
		if (near(pending.from)) {
			if (now < pending.deadline) return false;
			// Spotify refused the seek: let it play rather than retry forever.
			for (const id of pending.uuids) allowed.add(id);
			pending = null;
			last = null;
			return true;
		}
		pending = null; // the user went somewhere else meanwhile
		onManualSeek(p.position);
		last = null;
		return true;
	}

	function onManualSeek(position) {
		allowed.clear();
		prompted.clear();
		dismissed.clear();
		if (options.respectManualSeek) {
			for (const s of segments) if (position >= s.start && position < s.end) dismissed.add(s.uuid);
		}
	}

	function tick() {
		const p = options.enabled ? readPlayer() : null;
		if (!p) {
			if (episodeID) resetEpisode(null);
			return;
		}
		if (p.episodeID !== episodeID) resetEpisode(p.episodeID);
		if (Math.abs(p.duration - duration) > 0.5) {
			duration = p.duration;
			changed();
		}
		loadSegments();
		attachOverlay();

		const now = Date.now();
		if (!settleSeek(p, now)) return;
		if (last) {
			const expected = last.position + (last.playing ? ((now - last.at) / 1000) * last.speed : 0);
			if (Math.abs(p.position - expected) > 2) onManualSeek(p.position);
		}
		last = { position: p.position, at: now, playing: p.playing, speed: p.speed };

		for (const s of segments) if (allowed.has(s.uuid) && p.position >= s.end) allowed.delete(s.uuid);
		if (prompt && (p.position < prompt.start || p.position >= prompt.end)) {
			prompt = null;
			hideToast();
		}
		if (!p.playing) return;

		const current = segments.filter((s) => p.position >= s.start && p.position < s.end - 0.25 && skippable(s));
		for (const s of current) if (actionFor(s) === "auto" && autoSkip(s, p.position)) return;
		const ask = current.find((s) => actionFor(s) === "manual" && !prompted.has(s.uuid));
		if (ask) offerSkip(ask);
	}

	// ------------------------------------------------------------ user actions

	async function vote(s, direction) {
		const undo = direction === "undo";
		try {
			await sendVote(s.uuid, { type: undo ? 20 : direction === "up" ? 1 : 0 });
			if (undo) delete votes[s.uuid];
			else votes[s.uuid] = direction;
			save("votes", votes);
			setHidden(s.uuid, direction === "down");
			showToast(undo ? L("Vote removed", "Vote retiré") : L("Vote sent, thanks!", "Vote envoyé, merci !"), 2.5);
		} catch (e) {
			showToast(`${L("Vote failed:", "Échec du vote :")} ${e.message}`, 5);
		}
	}

	async function voteCategory(s, category) {
		try {
			await sendVote(s.uuid, { category });
			showToast(L("Category vote sent", "Vote de catégorie envoyé"), 2.5);
		} catch (e) {
			showToast(`${L("Vote failed:", "Échec du vote :")} ${e.message}`, 5);
		}
	}

	function setHidden(uuid, value) {
		if (value) hidden.add(uuid);
		else hidden.delete(uuid);
		save("hidden", [...hidden]);
		changed();
	}

	function setDraft(id, draft) {
		if (draft) drafts[id] = draft;
		else delete drafts[id];
		save("drafts", drafts);
		changed();
	}

	// ---------------------------------------------------------------------- DOM

	function h(tag, props = {}, ...children) {
		const el = document.createElement(tag);
		for (const [k, v] of Object.entries(props)) {
			if (k === "style") el.style.cssText = v;
			else if (k in el) el[k] = v;
			else el.setAttribute(k, v);
		}
		el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
		return el;
	}

	document.head.append(
		h("style", {
			textContent: `
.sb-layer { position: absolute; inset: 0; pointer-events: none; }
.sb-bar { position: absolute; top: 0; height: 100%; min-width: 2px; opacity: .75; border-radius: 1px; }
.sb-marker { position: absolute; top: -4px; bottom: -4px; width: 3px; background: #1ed760; box-shadow: 0 0 3px #000; }
.sb-toast { position: fixed; left: 50%; bottom: 110px; transform: translateX(-50%); z-index: 9000; display: flex; align-items: center; gap: 8px; max-width: 90vw; padding: 8px 8px 8px 16px; border-radius: 12px; background: #1f1f1f; color: #fff; box-shadow: 0 8px 24px rgba(0,0,0,.5); font-size: 14px; }
.sb-toast button, .sb-panel button { border: 0; border-radius: 16px; padding: 6px 12px; background: rgba(255,255,255,.12); color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
.sb-toast button:hover, .sb-panel button:hover { background: rgba(255,255,255,.22); }
.sb-panel { color: var(--spice-text, #fff); font-size: 14px; }
.sb-panel button { background: rgba(var(--spice-rgb-text, 255,255,255), .12); }
.sb-panel button:disabled { opacity: .4; cursor: default; }
.sb-panel button.sb-primary { background: #1ed760; color: #000; }
.sb-panel h3 { margin: 20px 0 8px; font-size: 16px; font-weight: 700; }
.sb-panel p { margin: 4px 0; color: var(--spice-subtext, #b3b3b3); overflow-wrap: anywhere; }
.sb-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 6px 0; }
.sb-grow { flex: 1; min-width: 140px; }
.sb-dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.sb-panel select, .sb-panel input:not([type=checkbox]):not([type=color]) { padding: 6px 8px; border: 1px solid rgba(128,128,128,.5); border-radius: 4px; background: var(--spice-main, #121212); color: inherit; font: inherit; }
.sb-panel input[type=number], .sb-panel input.sb-time { width: 90px; }
.sb-panel input[type=color] { width: 32px; height: 24px; padding: 0; border: 0; background: none; }
.sb-error { color: #ff6b6b !important; }`,
		})
	);

	const formatTime = (sec) => {
		const cs = Math.round(Math.max(0, sec) * 100);
		const hours = Math.floor(cs / 360000);
		const minutes = Math.floor((cs % 360000) / 6000);
		const rest = ((cs % 6000) / 100).toFixed(2).padStart(5, "0");
		return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
	};
	const shortTime = (sec) => formatTime(Math.round(sec)).slice(0, -3);
	const parseTime = (text) => {
		const parts = text.trim().replace(",", ".").split(":");
		if (parts.length > 3 || !parts.every((x) => /^\d+(\.\d+)?$/.test(x))) return NaN;
		return parts.reduce((total, x) => total * 60 + Number(x), 0);
	};

	// -------------------------------------------------------------------- toast

	let toast = null;
	let toastTimer = 0;
	function hideToast() {
		clearTimeout(toastTimer);
		toast?.remove();
		toast = null;
	}
	function showToast(message, seconds, buttons = []) {
		hideToast();
		toast = h(
			"div",
			{ className: "sb-toast", role: "status" },
			h("span", { style: "margin-right:8px" }, message),
			buttons.map(([label, onclick, title]) =>
				h("button", {
					type: "button",
					textContent: label,
					title: title || label,
					onclick: () => {
						hideToast();
						onclick();
					},
				})
			),
			h("button", { type: "button", textContent: "✕", title: L("Close", "Fermer"), onclick: hideToast })
		);
		document.body.append(toast);
		if (seconds) toastTimer = setTimeout(hideToast, seconds * 1000);
	}

	// ------------------------------------------------------------ progress bar

	const BAR = '[data-testid="playback-progressbar"]';
	const TRACK = `${BAR} [data-testid="progress-bar-background"]`;

	function drawOverlay() {
		for (const el of document.querySelectorAll(".sb-layer")) el.remove();
		if (!options.enabled || !options.showOverlay || !episodeID || !duration) return;
		const visible = segments.filter((s) => options.actions[s.category] !== "off" && !hidden.has(s.uuid) && s.start < duration);
		const draft = SUBMISSIONS_ENABLED && drafts[episodeID];
		if (!visible.length && !draft) return;
		for (const track of document.querySelectorAll(TRACK)) {
			const layer = h("div", { className: "sb-layer" });
			for (const s of visible) {
				const left = (s.start / duration) * 100;
				const width = (Math.min(s.end, duration) / duration) * 100 - left;
				layer.append(h("div", { className: "sb-bar", style: `left:${left}%;width:${width}%;background:${options.colors[s.category]}` }));
			}
			if (draft) layer.append(h("div", { className: "sb-marker", style: `left:${(draft.start / duration) * 100}%` }));
			// Right after the track, so Spotify's handle stays on top.
			track.insertBefore(layer, track.children[1] ?? null);
		}
	}

	// Spotify re-creates the bar on some view changes.
	function attachOverlay() {
		const layers = document.querySelectorAll(".sb-layer").length;
		if (layers && layers !== document.querySelectorAll(TRACK).length) drawOverlay();
		else if (!layers && (segments.length || (SUBMISSIONS_ENABLED && drafts[episodeID]))) drawOverlay();
	}

	// Right click on the bar opens the panel, without also starting a seek.
	document.addEventListener(
		"pointerdown",
		(e) => {
			if (e.button === 2 && episodeID && e.target.closest?.(BAR)) e.stopPropagation();
		},
		true
	);
	document.addEventListener(
		"contextmenu",
		(e) => {
			if (!episodeID || !e.target.closest?.(BAR)) return;
			e.preventDefault();
			e.stopPropagation();
			openPanel();
		},
		true
	);

	// -------------------------------------------------------------------- panel

	let refreshPanel = null;

	function openPanel() {
		const episodeBox = h("div");
		const root = h("div", { className: "sb-panel" }, episodeBox, settingsView());
		root.addEventListener("keydown", (e) => e.key !== "Escape" && e.stopPropagation());
		let formOpen = false;
		const render = () => {
			if (formOpen) return; // do not wipe what the user is typing
			episodeBox.replaceChildren(
				...episodeView((draft) => {
					formOpen = true;
					const close = () => {
						formOpen = false;
						render();
					};
					episodeBox.replaceChildren(submitView(episodeID, duration, draft, close));
				})
			);
		};
		render();
		refreshPanel = () => (root.isConnected ? render() : (refreshPanel = null));
		Spicetify.PopupModal.display({ title: "SponsorBlock", content: root, isLarge: true });
	}

	const button = (label, onclick, props = {}) => h("button", { type: "button", textContent: label, onclick, ...props });

	const categorySelect = (value, onchange, placeholder) =>
		h(
			"select",
			{ onchange: (e) => onchange(e.target.value, e.target) },
			placeholder && h("option", { value: "", textContent: placeholder }),
			Object.entries(CATEGORIES).map(([k, c]) => h("option", { value: k, textContent: c.name, selected: k === value }))
		);

	function episodeView(openForm) {
		if (!episodeID) return [h("p", {}, L("Play a podcast episode to see its segments.", "Lance un épisode de podcast pour voir ses segments."))];
		const draft = drafts[episodeID];
		const id = episodeID;
		const now = () => readPlayer()?.position ?? 0;
		const message = {
			loading: L("Loading segments...", "Chargement des segments..."),
			error: L("Server unreachable, retrying shortly.", "Serveur injoignable, nouvel essai sous peu."),
		}[status];
		return [
			h("h3", { style: "margin-top:0" }, `${L("This episode", "Cet épisode")} (${segments.length})`),
			message && h("p", {}, message),
			!message && !segments.length && h("p", {}, L("No segment yet.", "Aucun segment pour l'instant.")),
			...segments.map(segmentRow),
			!SUBMISSIONS_ENABLED &&
				h(
					"p",
					{},
					L(
						"Submitting segments is paused: on podcasts with dynamic ads, the timings would be wrong for other listeners.",
						"L'envoi de segments est en pause : sur les podcasts avec pubs dynamiques, le minutage serait faux pour les autres auditeurs."
					)
				),
			SUBMISSIONS_ENABLED &&
				h(
					"div",
					{ className: "sb-row" },
					draft
						? [
								button(L("Set END here", "Marquer la FIN ici"), () => openForm({ ...draft, end: Math.max(now(), draft.start + 1) }), { className: "sb-primary" }),
								button(L("Move start here", "Déplacer le début ici"), () => setDraft(id, { ...draft, start: now() })),
								button(L("Discard", "Abandonner"), () => setDraft(id, null)),
								h("span", {}, `${L("Start:", "Début :")} ${formatTime(draft.start)}`),
							]
						: button(L("Mark segment START here", "Marquer le DÉBUT d'un segment ici"), () => setDraft(id, { start: now(), category: "sponsor" }), {
								className: "sb-primary",
							})
				),
		].filter(Boolean);
	}

	function segmentRow(s) {
		const voted = votes[s.uuid];
		const isHidden = hidden.has(s.uuid);
		return h(
			"div",
			{ className: "sb-row" },
			h("span", { className: "sb-dot", style: `background:${options.colors[s.category]}` }),
			h(
				"span",
				{ className: "sb-grow" },
				`${CATEGORIES[s.category]?.name ?? s.category} · ${shortTime(s.start)} → ${shortTime(s.end)}`,
				s.mine && ` · ${L("mine", "le mien")}`,
				timingsUncertain(s) && ` · ${L("timings uncertain", "minutage incertain")}`
			),
			button("▶", () => (allowed.add(s.uuid), seek(s.start)), { title: L("Listen to it", "L'écouter") }),
			!s.mine && [
				button(voted === "up" ? "👍 ✓" : "👍", () => vote(s, voted === "up" ? "undo" : "up"), { title: L("Upvote", "Voter pour") }),
				button(voted === "down" ? "👎 ✓" : "👎", () => vote(s, voted === "down" ? "undo" : "down"), { title: L("Downvote", "Voter contre") }),
				categorySelect(
					null,
					(category, el) => {
						el.value = "";
						if (category && category !== s.category) voteCategory(s, category);
					},
					L("Fix category", "Corriger la catégorie")
				),
			],
			button(isHidden ? L("Unhide", "Réafficher") : L("Hide", "Masquer"), () => setHidden(s.uuid, !isHidden))
		);
	}

	function submitView(id, total, draft, close) {
		const value = { ...draft };
		const error = h("p", { className: "sb-error" });
		const timeRow = (label, key) => {
			const input = h("input", { className: "sb-time", value: formatTime(value[key]) });
			const set = (sec) => {
				value[key] = Math.min(Math.max(0, sec), total);
				input.value = formatTime(value[key]);
			};
			input.onchange = () => {
				const sec = parseTime(input.value);
				set(Number.isNaN(sec) ? value[key] : sec);
			};
			return h(
				"div",
				{ className: "sb-row" },
				h("span", { style: "width:50px" }, label),
				input,
				[-5, -1, -0.1, 0.1, 1, 5].map((d) => button(`${d > 0 ? "+" : ""}${d}`, () => set(value[key] + d))),
				button(L("Now", "Maintenant"), () => {
					const p = readPlayer();
					if (p?.episodeID === id) set(p.position);
				})
			);
		};
		const submit = button(
			L("Submit to SponsorBlock", "Envoyer à SponsorBlock"),
			async () => {
				const [start, end] = [value.start, value.end].sort((a, b) => a - b);
				if (end - start < 1) {
					error.textContent = L("The segment must last at least 1 second.", "Le segment doit durer au moins 1 seconde.");
					return;
				}
				submit.disabled = true;
				error.textContent = "";
				const segment = { start, end, category: value.category };
				try {
					const uuid = await submitSegment(id, segment, total);
					(mine[id] ??= []).push({ ...segment, uuid: uuid || `local:${newUserID()}` });
					save("mine", mine);
					delete drafts[id];
					save("drafts", drafts);
					rebuildSegments();
					showToast(L("Segment submitted, thanks!", "Segment envoyé, merci !"), 3);
					close();
				} catch (e) {
					error.textContent = e.message;
					submit.disabled = false;
				}
			},
			{ className: "sb-primary" }
		);
		return h(
			"div",
			{},
			h("h3", { style: "margin-top:0" }, L("Submit a segment", "Proposer un segment")),
			timeRow(L("Start", "Début"), "start"),
			timeRow(L("End", "Fin"), "end"),
			h("div", { className: "sb-row" }, h("span", { style: "width:50px" }, L("Type", "Type")), categorySelect(value.category, (c) => (value.category = c))),
			h("p", {}, L("This is public and shared with every SponsorBlock user.", "C'est public et partagé avec tous les utilisateurs de SponsorBlock.")),
			error,
			h("div", { className: "sb-row" }, submit, button(L("Back", "Retour"), close))
		);
	}

	function settingsView() {
		const box = h("div");
		const update = () => {
			save("options", options);
			changed();
		};
		const toggle = (key, label) =>
			h(
				"label",
				{ className: "sb-row" },
				h("input", {
					type: "checkbox",
					checked: options[key],
					onchange: (e) => {
						options[key] = e.target.checked;
						update();
					},
				}),
				label
			);
		const number = (key, label, min, max, step) =>
			h(
				"label",
				{ className: "sb-row" },
				h("span", { className: "sb-grow" }, label),
				h("input", {
					type: "number",
					min,
					max,
					step,
					value: options[key],
					onchange: (e) => {
						options[key] = Math.min(max, Math.max(min, Number(e.target.value) || min));
						e.target.value = options[key];
						update();
					},
				})
			);
		const server = h("input", {
			className: "sb-grow",
			value: options.server,
			onchange: () => {
				let url = null;
				try {
					url = new URL(server.value.trim());
				} catch {}
				if (url?.protocol === "https:") options.server = url.origin;
				server.value = options.server;
				update();
			},
		});
		const render = () =>
			box.replaceChildren(
				h("h3", {}, L("Settings", "Réglages")),
				toggle("enabled", L("Enable SponsorBlock", "Activer SponsorBlock")),
				toggle("showOverlay", L("Show segments on the progress bar", "Afficher les segments sur la barre de lecture")),
				toggle("showToast", L("Notify after a skip (undo, vote)", "Notifier après un saut (annuler, voter)")),
				toggle("respectManualSeek", L("Do not skip when I seek into a segment", "Ne pas passer si je me place moi-même dans un segment")),
				toggle("skipMine", L("Also skip my own submissions", "Passer aussi mes propres segments")),
				h("h3", {}, L("Categories", "Catégories")),
				...Object.entries(CATEGORIES).map(([key, c]) =>
					h(
						"div",
						{ className: "sb-row" },
						h("input", {
							type: "color",
							value: options.colors[key],
							"aria-label": c.name,
							onchange: (e) => {
								options.colors[key] = e.target.value;
								update();
							},
						}),
						h("span", { className: "sb-grow" }, c.name),
						h(
							"select",
							{
								"aria-label": c.name,
								onchange: (e) => {
									options.actions[key] = e.target.value;
									update();
								},
							},
							Object.entries(ACTIONS).map(([a, label]) => h("option", { value: a, textContent: label, selected: options.actions[key] === a }))
						)
					)
				),
				h("h3", {}, L("Advanced", "Avancé")),
				number("minDuration", L("Ignore segments shorter than (s)", "Ignorer les segments plus courts que (s)"), 0, 30, 0.5),
				number("toastSeconds", L("Notification duration (s)", "Durée des notifications (s)"), 1, 30, 1),
				h("label", { className: "sb-row" }, h("span", {}, L("Server", "Serveur")), server),
				h(
					"div",
					{ className: "sb-row" },
					button(L("Copy my private ID", "Copier mon identifiant privé"), () => {
						Spicetify.Platform.ClipboardAPI.copy(userID());
						showToast(L("Copied. Keep it secret, it works like a password.", "Copié. Garde-le secret, c'est comme un mot de passe."), 4);
					}),
					button(`${L("Unhide all segments", "Réafficher tous les segments")} (${hidden.size})`, () => {
						hidden.clear();
						save("hidden", []);
						changed();
						render();
					}),
					button(L("Reset settings", "Réinitialiser les réglages"), () => {
						options = defaultOptions();
						server.value = options.server;
						update();
						render();
					})
				),
				h("p", {}, L("Data: SponsorBlock community (sponsor.ajay.app).", "Données : communauté SponsorBlock (sponsor.ajay.app)."))
			);
		render();
		return box;
	}

	// -------------------------------------------------------------------- start

	const ICON =
		'<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0 2 2v5c0 4 2.5 7.400 6 9 3.500-1.600 6-5 6-9V2L8 0zm0 1.600 4.500 1.500V7c0 3.100-1.800 5.800-4.500 7.300C5.300 12.800 3.500 10.100 3.500 7V3.100L8 1.600z"/><path d="M6.200 4.800v5.400L10.600 7.500z"/></svg>';
	new Spicetify.Menu.Item("SponsorBlock", false, openPanel, ICON).register();
	new Spicetify.Playbar.Button("SponsorBlock", ICON, openPanel);

	// Chromium throttles page timers of minimized windows, worker timers are not.
	try {
		const code = `setInterval(() => postMessage(0), ${POLL_MS})`;
		new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" }))).onmessage = tick;
	} catch {
		// Falls back to the timer below.
	}
	setInterval(tick, POLL_MS);
	tick();
})();

// ==UserScript==
// @name         X/Bluesky Percentages + Golden Highlight (Likes/Time + Repost Ratio)
// @namespace    https://example.com/combined-percentages-highlight
// @version      3.1.0
// @description  Show reposts/likes and likes/views percentages on X & Bluesky. On X, highlight top ~10% of posts with golden border based on likes per hour and repost-to-like ratio; borders persist once earned (500-tweet store).
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://bsky.app/*
// @grant        GM_addStyle
// @run-at       document-end
// ==/UserScript==

(function() {
    "use strict";

    // ---------- Configuration ----------
    const MAX_STORED = 500; // max tweets kept for scoring (persistent store)
    const HIGHLIGHT_RATIO = 0.1; // highlight top 10% (1/10) of posts
    const HIGHLIGHT_COLOR = "#FFD700"; // golden border

    // ---------- Helper: parse "1.2K", "3.4M", "567" → number ----------
    function parseCount(str) {
        if (!str) return 0;
        str = String(str).trim().replace(/\u00A0/g, "").replace(/,/g, "");
        const m = /^([\d,.]*\d)([KkMmBb])?$/.exec(str);
        if (!m) {
            const v = parseFloat(str);
            return Number.isFinite(v) ? v : 0;
        }
        const num = parseFloat(m[1]);
        const suffix = (m[2] || "").toUpperCase();
        switch (suffix) {
            case "K":
                return num * 1e3;
            case "M":
                return num * 1e6;
            case "B":
                return num * 1e9;
            default:
                return num;
        }
    }

    function formatPercent(raw) {
        if (!isFinite(raw) || raw < 0) return "—";
        if (raw >= 100) return Math.round(raw) + "%";
        if (raw >= 10) return Math.round(raw) + "%";
        return (Math.round(raw * 10) / 10).toFixed(1) + "%";
    }

    const isBluesky = window.location.hostname.includes("bsky.app");
    const isTwitter = window.location.hostname.includes("x.com") ||
        window.location.hostname.includes("twitter.com");

    // ---------- Percentage Display (original script 1) ----------
    function findSharedContainer(repostEl) {
        let el = repostEl;
        while (el && el !== document.documentElement) {
            if (el.querySelector) {
                if (isBluesky) {
                    if (
                        el.querySelector('[data-testid="repostCount"]') &&
                        el.querySelector('[data-testid="likeCount"]')
                    ) {
                        return el;
                    }
                } else if (isTwitter) {
                    const hasRetweet =
                        el.querySelector('[data-testid="retweet"]') ||
                        el.querySelector('[data-testid="unretweet"]');
                    const hasLike = el.querySelector('[data-testid="like"]') ||
                        el.querySelector('[data-testid="unlike"]');
                    if (hasRetweet && hasLike) return el;
                }
            }
            el = el.parentElement;
        }
        return null;
    }

    function getTwitterCounts(container) {
        const retweetBtn = container.querySelector('[data-testid="retweet"]') ||
            container.querySelector('[data-testid="unretweet"]');
        const likeBtn = container.querySelector('[data-testid="like"]') ||
            container.querySelector('[data-testid="unlike"]');
        if (!retweetBtn || !likeBtn) return null;
        const retweetCountEl = retweetBtn.querySelector(
            'span[data-testid="app-text-transition-container"] span span',
        );
        const likeCountEl = likeBtn.querySelector(
            'span[data-testid="app-text-transition-container"] span span',
        );
        if (!retweetCountEl || !likeCountEl) return null;
        return {
            repostEl: retweetCountEl,
            repostText: retweetCountEl.textContent,
            likeEl: likeCountEl,
            likeText: likeCountEl.textContent,
        };
    }

    function getViewsElement(container) {
        const viewLink = container.querySelector(
            'a[aria-label*="views"][aria-label*="View post analytics"]',
        );
        if (!viewLink) return null;
        return viewLink.querySelector(
            'span[data-testid="app-text-transition-container"] span',
        );
    }

    function setPercentageSpan(
        parentElement,
        referenceEl,
        percentText,
        customClass,
        sourceId,
    ) {
        let span = referenceEl.parentElement?.querySelector(
            `.${customClass}[data-source-id="${sourceId}"]`,
        );
        if (!span) {
            span = document.createElement("span");
            span.className = customClass;
            span.setAttribute("data-source-id", sourceId);
            span.style.marginLeft = "4px";
            span.style.fontSize = "13px";
            span.style.fontWeight = "400";
            span.style.opacity = "0.7";
            span.style.userSelect = "none";
            span.style.color = "inherit";
            span.textContent = `(${percentText})`;
            if (referenceEl.parentElement) {
                if (referenceEl.nextSibling) {
                    referenceEl.parentElement.insertBefore(
                        span,
                        referenceEl.nextSibling,
                    );
                } else {
                    referenceEl.parentElement.appendChild(span);
                }
            }
        } else {
            span.textContent = `(${percentText})`;
        }
    }

    const UID_SYMBOL = Symbol("metrics-uid");
    let uidCounter = 1;
    function getElementUniqueId(el) {
        if (!el) return "unknown";
        if (!el[UID_SYMBOL]) el[UID_SYMBOL] = String(uidCounter++);
        return el[UID_SYMBOL];
    }

    function processTweetMetrics(repostEl) {
        try {
            if (!repostEl || !(repostEl instanceof Element)) return;
            let container, likeEl, repostText, likeText;
            if (isBluesky) {
                container = findSharedContainer(repostEl);
                if (!container) return;
                likeEl = container.querySelector('[data-testid="likeCount"]');
                if (!likeEl) return;
                repostText = repostEl.textContent || "";
                likeText = likeEl.textContent || "";
                const repostNum = parseCount(repostText);
                const likeNum = parseCount(likeText);
                const percent = likeNum === 0
                    ? "—"
                    : formatPercent((repostNum / likeNum) * 100);
                setPercentageSpan(
                    repostEl.parentElement,
                    repostEl,
                    percent,
                    "repost-like-percentage",
                    getElementUniqueId(repostEl),
                );
            } else if (isTwitter) {
                container = findSharedContainer(repostEl);
                if (!container) return;
                const counts = getTwitterCounts(container);
                if (!counts) return;
                repostText = counts.repostText;
                likeText = counts.likeText;
                likeEl = counts.likeEl;
                const repostNum = parseCount(repostText);
                const likeNum = parseCount(likeText);
                const repostPercent = likeNum === 0
                    ? "—"
                    : formatPercent((repostNum / likeNum) * 100);
                setPercentageSpan(
                    repostEl.parentElement,
                    repostEl,
                    repostPercent,
                    "repost-like-percentage",
                    getElementUniqueId(repostEl),
                );
                const viewsEl = getViewsElement(container);
                if (viewsEl) {
                    const viewsText = viewsEl.textContent || "";
                    const viewsNum = parseCount(viewsText);
                    const likesNum = parseCount(likeText);
                    const likesPercent = viewsNum === 0
                        ? "—"
                        : formatPercent((likesNum / viewsNum) * 100);
                    setPercentageSpan(
                        likeEl.parentElement,
                        likeEl,
                        likesPercent,
                        "likes-views-percentage",
                        getElementUniqueId(likeEl),
                    );
                }
            }
        } catch (err) {
            console.error("Percentage worker error:", err);
        }
    }

    // ---------- Tweet Scoring + Highlight (based on likes per hour + repost/like ratio) ----------
    // Persistent store keyed by tweet id: once a tweet earns a highlight it
    // keeps it until it is pruned (only when the store exceeds MAX_STORED).
    const tweetStore = new Map(); // key: tweetId, value: { id, article, metrics, timestamp, rawScore, lastSeen }

    function getTweetId(article) {
        const statusLink = article.querySelector('a[href*="/status/"]');
        if (!statusLink) return null;
        const match = statusLink.href.match(/\/status\/(\d+)/);
        return match ? match[1] : null;
    }

    function getTweetMetrics(article) {
        function getMetricFromButton(buttonSelector, labelKeyword) {
            const btn = article.querySelector(buttonSelector);
            if (!btn) return 0;
            const aria = btn.getAttribute("aria-label");
            if (aria && aria.includes(labelKeyword)) {
                const match = aria.match(/([\d,.KMB]+)\s*Likes?/i);
                if (match) return parseCount(match[1]);
            }
            const text = btn.innerText.trim();
            if (text) return parseCount(text);
            return 0;
        }
        const likes = getMetricFromButton('button[data-testid="like"]', "Like");
        const reposts = getMetricFromButton(
            'button[data-testid="retweet"]',
            "Repost",
        );
        const replies = getMetricFromButton(
            'button[data-testid="reply"]',
            "Reply",
        );
        let views = 0;
        const viewsLink = article.querySelector('a[href$="/analytics"]');
        if (viewsLink) views = parseCount(viewsLink.innerText.trim());
        return { likes, reposts, replies, views };
    }

    function getTweetTimestamp(article) {
        const timeEl = article.querySelector("time");
        if (!timeEl) return null;
        const datetime = timeEl.getAttribute("datetime");
        if (!datetime) return null;
        const ts = Date.parse(datetime);
        return isNaN(ts) ? null : new Date(ts);
    }

    // Compute raw score: likes per hour * (1 + repost/like ratio)
    function computeRawScore(metrics, timestamp) {
        const now = Date.now();
        const hoursSince = timestamp
            ? Math.max(0.1, (now - timestamp.getTime()) / (1000 * 3600))
            : 24;
        const likes = metrics.likes;
        const reposts = metrics.reposts;
        const likesPerHour = likes / hoursSince;
        const repostRatio = reposts / (likes + 1);
        return likesPerHour * (1 + repostRatio);
    }

    function computeStats(values) {
        if (values.length === 0) return { mean: 0, std: 0 };
        const mean = values.reduce((a, b) => a + b, 0) / values.length;
        if (values.length === 1) return { mean, std: 0 };
        const squaredDiffs = values.map((v) => (v - mean) ** 2);
        const variance = squaredDiffs.reduce((a, b) => a + b, 0) /
            (values.length - 1);
        return { mean, std: Math.sqrt(variance) };
    }

    // IDs that have ever earned a top-10% highlight — a border, once earned,
    // is never removed (even if the tweet later falls out of the top set).
    const stickyHighlightIds = new Set();

    function applyScoresAndHighlights() {
        if (tweetStore.size === 0) return;
        const entries = [...tweetStore.values()];
        const rawScores = entries.map((e) => e.rawScore);
        const { mean, std } = computeStats(rawScores);
        const entriesWithZ = entries.map((entry) => {
            let z = (std === 0) ? 0 : (entry.rawScore - mean) / std;
            return { entry, z };
        });
        const zValues = entriesWithZ.map((e) => e.z);
        const minZ = Math.min(...zValues);
        const maxZ = Math.max(...zValues);
        const rangeZ = maxZ - minZ;
        for (const item of entriesWithZ) {
            let score;
            if (rangeZ === 0) score = 50;
            else score = ((item.z - minZ) / rangeZ) * 100;
            item.score = Math.min(100, Math.max(0, Math.round(score)));
            item.entry.score = item.score;
        }
        entriesWithZ.sort((a, b) => b.score - a.score);
        const topCount = Math.ceil(entriesWithZ.length * HIGHLIGHT_RATIO);
        for (const item of entriesWithZ.slice(0, topCount)) {
            stickyHighlightIds.add(item.entry.id);
        }
        // Apply badges/highlights to currently-connected articles only,
        // looked up by id (avoids stale/recycled article references).
        const articles = document.querySelectorAll(
            'article[data-testid="tweet"], article[role="article"]',
        );
        for (const article of articles) {
            const id = getTweetId(article);
            if (!id) continue;
            const entry = tweetStore.get(id);
            if (!entry) continue;
            let badge = article.querySelector(".x-engagement-badge");
            if (!badge) {
                badge = document.createElement("div");
                badge.className = "x-engagement-badge";
                const timestampLink = article.querySelector("a time")?.closest(
                    "a",
                );
                if (timestampLink && timestampLink.parentElement) {
                    timestampLink.parentElement.insertBefore(
                        badge,
                        timestampLink.nextSibling,
                    );
                } else {
                    const userInfo = article.querySelector(
                        '[data-testid="User-Name"]',
                    );
                    if (userInfo) userInfo.appendChild(badge);
                }
            }
            badge.textContent = `${entry.score}`;
            if (stickyHighlightIds.has(id)) {
                article.classList.add("x-top-posts-highlight");
            }
        }
    }

    function updateTweetStore() {
        const articles = Array.from(
            document.querySelectorAll(
                'article[data-testid="tweet"], article[role="article"]',
            ),
        );
        if (articles.length === 0) return;
        const now = Date.now();
        for (const article of articles) {
            const id = getTweetId(article);
            if (!id) continue;
            const metrics = getTweetMetrics(article);
            if (
                metrics.views === 0 && metrics.likes === 0 &&
                metrics.reposts === 0 && metrics.replies === 0
            ) continue;
            const timestamp = getTweetTimestamp(article);
            const rawScore = computeRawScore(metrics, timestamp);
            const existing = tweetStore.get(id);
            if (existing) {
                existing.metrics = metrics;
                existing.timestamp = timestamp;
                existing.rawScore = rawScore;
                existing.lastSeen = now;
            } else {
                tweetStore.set(id, {
                    id,
                    metrics,
                    timestamp,
                    rawScore,
                    lastSeen: now,
                });
            }
        }
        // Prune least-recently-seen entries only when over the cap; borders
        // earned by pruned tweets stay on any still-connected article.
        if (tweetStore.size > MAX_STORED) {
            const sorted = [...tweetStore.values()].sort(
                (a, b) => a.lastSeen - b.lastSeen,
            );
            const overflow = tweetStore.size - MAX_STORED;
            for (const entry of sorted.slice(0, overflow)) {
                tweetStore.delete(entry.id);
            }
        }
        if (tweetStore.size > 0) applyScoresAndHighlights();
    }

    function cleanUpOrphanedStyles() {
        // Badges only; highlight borders are sticky and intentionally kept.
        const allBadges = document.querySelectorAll(".x-engagement-badge");
        for (const badge of allBadges) {
            if (!badge.closest("article")?.isConnected) badge.remove();
        }
    }

    // ---------- Mutation observer for both features ----------
    function debounce(func, delay) {
        let timer;
        return function() {
            clearTimeout(timer);
            timer = setTimeout(func, delay);
        };
    }

    function processAllRepostElements() {
        if (isBluesky) {
            document.querySelectorAll('[data-testid="repostCount"]').forEach(
                processTweetMetrics,
            );
        } else if (isTwitter) {
            const retweetBtns = document.querySelectorAll(
                '[data-testid="retweet"], [data-testid="unretweet"]',
            );
            retweetBtns.forEach((btn) => {
                const countEl = btn.querySelector(
                    'span[data-testid="app-text-transition-container"] span span',
                );
                if (countEl) processTweetMetrics(countEl);
            });
        }
    }

    let scheduled = null;
    function scheduleProcessAll(delay = 120) {
        if (scheduled) clearTimeout(scheduled);
        scheduled = setTimeout(() => {
            scheduled = null;
            processAllRepostElements();
        }, delay);
    }

    const mutationObserver = new MutationObserver(() => {
        scheduleProcessAll();
        if (isTwitter) {
            cleanUpOrphanedStyles();
            updateTweetStore();
        }
    });

    function startObserver() {
        if (!document.body) {
            window.addEventListener("DOMContentLoaded", startObserver, {
                once: true,
            });
            return;
        }
        mutationObserver.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: [
                "data-testid",
                "class",
                "aria-pressed",
                "aria-label",
            ],
        });
        scheduleProcessAll(50);
        if (isTwitter) updateTweetStore();
    }

    // ---------- Add CSS ----------
    GM_addStyle(`
        .x-engagement-badge {
            display: inline-block;
            margin-left: 8px;
            padding: 2px 8px;
            background-color: #1d9bf0;
            color: white;
            font-size: 11px;
            font-weight: bold;
            border-radius: 20px;
            line-height: 1.4;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            white-space: nowrap;
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
            vertical-align: middle;
        }
        article.x-top-posts-highlight {
            border: 3px solid ${HIGHLIGHT_COLOR} !important;
            border-radius: 16px !important;
            transition: border 0.1s ease;
        }
    `);

    startObserver();
    window.addEventListener("focus", () => scheduleProcessAll(50));
})();

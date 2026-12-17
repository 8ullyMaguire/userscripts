// ==UserScript==
// @name         X/Twitter & Bluesky Reposts-to-Likes Percentage
// @namespace    https://example.com/repost-like-percentage
// @version      2.1.0
// @description  Show reposts as a percentage of likes on X/Twitter (x.com) and Bluesky (bsky.app) by appending a parenthesized percentage next to the repost count.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://bsky.app/*
// @grant        none
// ==/UserScript==

(function() {
    "use strict";

    /* ----- Utilities ----- */

    function parseCount(text) {
        if (!text) return 0;
        const s = String(text).trim().replace(/\u00A0/g, "").replace(/,/g, "");
        const m = /^([\d,.]*\d)([KkMmBb])?$/.exec(s);
        if (!m) {
            const v = parseFloat(s);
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

    // Detect which platform we're on
    const isBluesky = window.location.hostname.includes("bsky.app");
    const isTwitter = window.location.hostname.includes("x.com") ||
        window.location.hostname.includes("twitter.com");

    // Find container that has both repost and like elements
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
                    // For X/Twitter, look for the action bar container.
                    // 2026-12 X UI ("XDS"): actions live under
                    // [data-engagement-action="retweet|like"] buttons with
                    // no data-testid; legacy selectors kept as fallback.
                    const hasRetweet =
                        el.querySelector('[data-engagement-action="retweet"]') ||
                        el.querySelector('[data-testid="retweet"]') ||
                        el.querySelector('[data-testid="unretweet"]');
                    const hasLike =
                        el.querySelector('[data-engagement-action="like"]') ||
                        el.querySelector('[data-testid="like"]') ||
                        el.querySelector('[data-testid="unlike"]');
                    if (hasRetweet && hasLike) {
                        return el;
                    }
                }
            }
            el = el.parentElement;
        }
        return null;
    }

    // Get the count elements for X/Twitter
    function getTwitterCounts(container) {
        const retweetBtn = container.querySelector('[data-engagement-action="retweet"] button') ||
            container.querySelector('[data-testid="retweet"]') ||
            container.querySelector('[data-testid="unretweet"]');
        const likeBtn = container.querySelector('[data-engagement-action="like"] button') ||
            container.querySelector('[data-testid="like"]') ||
            container.querySelector('[data-testid="unlike"]');

        if (!retweetBtn || !likeBtn) return null;

        // Find the count spans within these buttons.
        // New UI: <span class="x-animated-count-visual">8</span>
        // Legacy UI: span[data-testid="app-text-transition-container"] span span
        const retweetCountEl = retweetBtn.querySelector(".x-animated-count-visual") ||
            retweetBtn.querySelector(
                'span[data-testid="app-text-transition-container"] span span',
            );
        const likeCountEl = likeBtn.querySelector(".x-animated-count-visual") ||
            likeBtn.querySelector(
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

    function processRepostElement(repostEl) {
        try {
            if (!repostEl || !(repostEl instanceof Element)) return;

            let repostText, likeText, likeEl, container;

            if (isBluesky) {
                container = findSharedContainer(repostEl);
                if (!container) return;
                likeEl = container.querySelector('[data-testid="likeCount"]');
                if (!likeEl) return;
                repostText = repostEl.textContent || "";
                likeText = likeEl.textContent || "";
            } else if (isTwitter) {
                container = findSharedContainer(repostEl);
                if (!container) return;
                const counts = getTwitterCounts(container);
                if (!counts) return;
                repostText = counts.repostText;
                likeText = counts.likeText;
                likeEl = counts.likeEl;
            } else {
                return;
            }

            const repostNum = parseCount(repostText);
            const likeNum = parseCount(likeText);

            let percentText;
            if (likeNum === 0) {
                percentText = "—";
            } else {
                const raw = (repostNum / likeNum) * 100;
                percentText = formatPercent(raw);
            }

            const APP_CLASS = "repost-like-percentage";
            let span = repostEl.parentElement &&
                repostEl.parentElement.querySelector(
                    `.${APP_CLASS}[data-source-id="${getElementUniqueId(repostEl)
                    }"]`,
                );

            if (!span) {
                span = document.createElement("span");
                span.className = APP_CLASS;
                span.setAttribute(
                    "data-source-id",
                    getElementUniqueId(repostEl),
                );
                span.style.marginLeft = "4px";
                span.style.fontSize = "13px";
                span.style.fontWeight = "400";
                span.style.opacity = "0.7";
                span.style.userSelect = "none";
                span.style.color = "inherit";
                span.textContent = `(${percentText})`;

                // Append after the repost count element
                if (repostEl.parentElement) {
                    if (repostEl.nextSibling) {
                        repostEl.parentElement.insertBefore(
                            span,
                            repostEl.nextSibling,
                        );
                    } else {
                        repostEl.parentElement.appendChild(span);
                    }
                }
            } else {
                span.textContent = `(${percentText})`;
            }
        } catch (err) {
            console.error("Repost->Like percentage worker error:", err);
        }
    }

    const UID_SYMBOL = Symbol("repost-uid");
    let uidCounter = 1;
    function getElementUniqueId(el) {
        if (!el) return "unknown";
        if (!el[UID_SYMBOL]) {
            el[UID_SYMBOL] = String(uidCounter++);
        }
        return el[UID_SYMBOL];
    }

    function processAllRepostElements() {
        let repostEls;
        if (isBluesky) {
            repostEls = document.querySelectorAll(
                '[data-testid="repostCount"]',
            );
        } else if (isTwitter) {
            // For Twitter, find retweet buttons and their count elements
            const retweetBtns = document.querySelectorAll(
                '[data-engagement-action="retweet"] button, ' +
                '[data-testid="retweet"], [data-testid="unretweet"]',
            );
            repostEls = [];
            retweetBtns.forEach((btn) => {
                const countEl = btn.querySelector(".x-animated-count-visual") ||
                    btn.querySelector(
                        'span[data-testid="app-text-transition-container"] span span',
                    );
                if (countEl) repostEls.push(countEl);
            });
        } else {
            return;
        }
        repostEls.forEach(processRepostElement);
    }

    let scheduled = null;
    function scheduleProcessAll(delay = 120) {
        if (scheduled) clearTimeout(scheduled);
        scheduled = setTimeout(() => {
            scheduled = null;
            processAllRepostElements();
        }, delay);
    }

    const observer = new MutationObserver((mutations) => {
        let relevant = false;
        for (const m of mutations) {
            if (
                m.type === "childList" &&
                (m.addedNodes.length || m.removedNodes.length)
            ) {
                relevant = true;
                break;
            }
            if (m.type === "characterData" || m.type === "attributes") {
                relevant = true;
                break;
            }
        }
        if (relevant) {
            scheduleProcessAll();
        }
    });

    function startObserver() {
        if (!document.body) {
            window.addEventListener("DOMContentLoaded", startObserver, {
                once: true,
            });
            return;
        }
        observer.observe(document.body, {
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
    }

    startObserver();
    window.addEventListener("focus", () => scheduleProcessAll(50));
})();

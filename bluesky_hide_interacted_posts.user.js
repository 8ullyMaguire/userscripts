// ==UserScript==
// @name         Bluesky Hide Interacted, Old, Low-Like, and Low-Ratio Posts (Feed Only)
// @namespace    http://tampermonkey.net/
// @version      2.4
// @description  Hides liked/reposted, old, low-like, and low repost/like ratio posts on main timeline.
// @author       You
// @match        https://bsky.app/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    "use strict";

    // ========== CONFIGURATION ==========
    const OLDER_THAN_HOURS = 12; // 0 = disable age hiding
    const MIN_LIKES = 20; // Hide posts with fewer than this many likes
    const MIN_REPOST_RATIO = 0.2; // Hide if reposts / likes < this ratio (e.g., 0.2 = 20%)
    const DEBUG = true; // logs hidden posts to console
    // ==================================

    // Only run on the main feed (root path)
    function isMainFeed() {
        return window.location.pathname === "/";
    }

    // Verify an element is a real post (not the infinite‑scroll sentinel)
    function isRealPost(element) {
        return element.querySelector('[data-testid="likeBtn"]') !== null;
    }

    function isLiked(post) {
        const likeBtn = post.querySelector('[data-testid="likeBtn"]');
        if (!likeBtn) return false;
        return (likeBtn.getAttribute("aria-label") || "").includes("Unlike");
    }

    function isReposted(post) {
        const repostBtn = post.querySelector('[data-testid="repostBtn"]');
        if (!repostBtn) return false;
        const svg = repostBtn.querySelector("svg");
        if (svg) {
            const fill = svg.querySelector("path")?.getAttribute("fill") || "";
            return fill.toLowerCase() === "#0ac266";
        }
        return false;
    }

    function isOlderThanHours(post, hours) {
        if (hours <= 0) return false;
        const timeLink = post.querySelector('a[href*="/post/"][aria-label]');
        if (!timeLink) return false;
        const timestamp = Date.parse(timeLink.getAttribute("aria-label"));
        if (isNaN(timestamp)) return false;
        return (Date.now() - timestamp) / (1000 * 60 * 60) > hours;
    }

    // Convert count text like "1.5K", "1K", "123" to number
    function parseCount(text) {
        if (!text) return 0;
        text = text.trim().toUpperCase();
        let multiplier = 1;
        if (text.endsWith("K")) {
            multiplier = 1000;
            text = text.slice(0, -1);
        }
        let numeric = parseFloat(text.replace(/[^0-9.]/g, ""));
        if (isNaN(numeric)) return 0;
        return Math.floor(numeric * multiplier);
    }

    function getLikeCount(post) {
        const elem = post.querySelector('[data-testid="likeCount"]');
        return elem ? parseCount(elem.textContent) : 0;
    }

    function getRepostCount(post) {
        const elem = post.querySelector('[data-testid="repostCount"]');
        return elem ? parseCount(elem.textContent) : 0;
    }

    function hasLowLikes(post, minLikes) {
        if (minLikes <= 0) return false;
        return getLikeCount(post) < minLikes;
    }

    function hasLowRepostRatio(post, minRatio) {
        if (minRatio <= 0) return false;
        const likes = getLikeCount(post);
        const reposts = getRepostCount(post);
        if (likes === 0) return true; // No likes → ratio is 0, which is below any positive minRatio
        const ratio = reposts / likes;
        return ratio < minRatio;
    }

    function hideIfNeeded(post) {
        if (!isRealPost(post)) return false;

        let liked = false,
            reposted = false,
            old = false,
            lowLikes = false,
            lowRatio = false;
        liked = isLiked(post);
        reposted = isReposted(post);
        old = isOlderThanHours(post, OLDER_THAN_HOURS);
        lowLikes = hasLowLikes(post, MIN_LIKES);
        lowRatio = hasLowRepostRatio(post, MIN_REPOST_RATIO);

        if (liked || reposted || old || lowLikes || lowRatio) {
            if (DEBUG) {
                const reasons = [];
                if (liked) reasons.push("liked");
                if (reposted) reasons.push("reposted");
                if (old) reasons.push(`older than ${OLDER_THAN_HOURS}h`);
                if (lowLikes) {
                    reasons.push(
                        `likes (${getLikeCount(post)} < ${MIN_LIKES})`,
                    );
                }
                if (lowRatio) {
                    const likes = getLikeCount(post);
                    const reposts = getRepostCount(post);
                    const ratio = likes === 0
                        ? 0
                        : (reposts / likes).toFixed(2);
                    reasons.push(
                        `repost/like ratio (${reposts}/${likes} = ${ratio} < ${MIN_REPOST_RATIO})`,
                    );
                }
                console.log(
                    "[Bluesky Hide] Hiding post:",
                    post,
                    "Reasons:",
                    reasons.join(", "),
                );
            }
            post.style.display = "none";
            return true;
        }
        return false;
    }

    function hideExistingPosts() {
        if (!isMainFeed()) return;
        document.querySelectorAll('div[data-testid^="feedItem-by-"]').forEach(
            hideIfNeeded,
        );
    }

    function watchForNewPosts() {
        if (!isMainFeed()) return;
        const observer = new MutationObserver((mutations) => {
            if (!isMainFeed()) return;
            for (const mutation of mutations) {
                for (const node of mutation.addedNodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;
                    if (
                        node.matches &&
                        node.matches('div[data-testid^="feedItem-by-"]')
                    ) {
                        setTimeout(() => hideIfNeeded(node), 50);
                    }
                    const posts = node.querySelectorAll
                        ? node.querySelectorAll(
                            'div[data-testid^="feedItem-by-"]',
                        )
                        : [];
                    for (const post of posts) {
                        setTimeout(() => hideIfNeeded(post), 50);
                    }
                }
            }
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (isMainFeed()) {
        setTimeout(() => {
            hideExistingPosts();
            watchForNewPosts();
        }, 500);
    }
})();

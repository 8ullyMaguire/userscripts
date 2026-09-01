// ==UserScript==
// @name         Bluesky Feed Speed Highlighter
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Highlights viral/fast-growing posts on Bluesky based on a rolling speed window.
// @author       Generated
// @match        *://bsky.app/*
// @grant        GM_setValue
// @grant        GM_getValue
// ==/UserScript==

(function() {
    'use strict';

    // --- CONFIGURATION ---
    const MAX_WINDOW_SIZE = 500;       // Number of recent posts to consider
    const PERCENTILE_THRESHOLD = 0.90; // 0.90 = top 10% (90th percentile)
    const MIN_SAMPLES = 20;            // Minimum posts seen before we start highlighting
    const MIN_SPEED_TO_HIGHLIGHT = 1.0; // Minimum likes per hour to be eligible

    // --- STATE MANAGEMENT ---
    let seenSpeeds = JSON.parse(GM_getValue('seenSpeeds', '[]'));
    let highlightedPosts = new Set(JSON.parse(GM_getValue('highlightedPosts', '[]')));
    let saveCounter = 0;

    function saveState() {
        saveCounter++;
        // Save occasionally to avoid heavy disk IO on every single post
        if (saveCounter >= 10 || highlightedPosts.size % 10 === 0) {
            GM_setValue('seenSpeeds', JSON.stringify(seenSpeeds));
            GM_setValue('highlightedPosts', JSON.stringify(Array.from(highlightedPosts)));
            saveCounter = 0;
        }
    }

    // Save on tab close to prevent data loss
    window.addEventListener('beforeunload', () => {
        GM_setValue('seenSpeeds', JSON.stringify(seenSpeeds));
        GM_setValue('highlightedPosts', JSON.stringify(Array.from(highlightedPosts)));
    });

    // --- CSS INJECTION ---
    const style = document.createElement('style');
    style.textContent = `
        [data-testid^="feedItem-by-"].bsky-speed-highlight {
            border: 2px solid gold !important;
            border-radius: 12px !important;
            box-shadow: 0 0 15px rgba(255, 215, 0, 0.4) !important;
            transition: border 0.3s ease-in-out, box-shadow 0.3s ease-in-out !important;
            position: relative;
            z-index: 10;
        }
    `;
    document.head.appendChild(style);

    // --- UTILITIES ---
    function parseCount(text) {
        if (!text) return 0;
        text = text.trim().replace(/,/g, '');
        const match = text.match(/^([0-9.]+)\s*([KMB])?$/i);
        if (match) {
            let num = parseFloat(match[1]);
            if (match[2]) {
                const suffix = match[2].toUpperCase();
                if (suffix === 'K') num *= 1000;
                else if (suffix === 'M') num *= 1000000;
                else if (suffix === 'B') num *= 1000000000;
            }
            return isNaN(num) ? 0 : Math.round(num);
        }
        return 0;
    }

    function applyHighlight(postEl, postId) {
        if (highlightedPosts.has(postId)) {
            if (!postEl.classList.contains('bsky-speed-highlight')) {
                postEl.classList.add('bsky-speed-highlight');
            }
            return;
        }

        postEl.classList.add('bsky-speed-highlight');
        highlightedPosts.add(postId);
        saveState();
    }

    function processPost(postEl) {
        if (postEl.getAttribute('data-bsky-speed-processed') === 'true') return;
        postEl.setAttribute('data-bsky-speed-processed', 'true');

        const postLink = postEl.querySelector('a[href*="/post/"]');
        if (!postLink) return;
        const postId = postLink.getAttribute('href');

        // If already highlighted from previous session or previous evaluation, just apply the class
        if (highlightedPosts.has(postId)) {
            applyHighlight(postEl, postId);
            return;
        }

        const likeCountEl = postEl.querySelector('[data-testid="likeCount"]');
        let likes = likeCountEl ? parseCount(likeCountEl.innerText) : 0;

        // Time link usually has data-tooltip, but fallback to the post link itself
        const timeLink = postEl.querySelector('a[data-tooltip]') || postLink;

        let tooltip = timeLink.getAttribute('data-tooltip') || timeLink.getAttribute('aria-label');
        let ageHours = null;

        if (tooltip) {
            const dateStr = tooltip.replace(' at ', ' ');
            const parsed = new Date(dateStr);
            if (!isNaN(parsed.getTime())) {
                ageHours = (Date.now() - parsed.getTime()) / (1000 * 60 * 60);
            }
        }

        if (ageHours === null) {
            // Fallback: parse relative time from link text (e.g. "1h", "2d", "Aug 17")
            const textContent = timeLink.innerText.trim();
            const relMatch = textContent.match(/([0-9]+)\s*([smhd])/i);
            if (relMatch) {
                const val = parseInt(relMatch[1], 10);
                const unit = relMatch[2].toLowerCase();
                if (unit === 's') ageHours = val / 3600;
                else if (unit === 'm') ageHours = val / 60;
                else if (unit === 'h') ageHours = val;
                else if (unit === 'd') ageHours = val * 24;
            } else {
                const parsed = new Date(textContent.replace('· ', ''));
                if (!isNaN(parsed.getTime())) {
                     ageHours = (Date.now() - parsed.getTime()) / (1000 * 60 * 60);
                }
            }
        }

        if (ageHours === null || ageHours < 0.01) return; // Ignore if too new to avoid Infinity

        const speed = likes / ageHours;

        // Add to rolling window
        seenSpeeds.push(speed);
        if (seenSpeeds.length > MAX_WINDOW_SIZE) {
            seenSpeeds.shift();
        }

        if (seenSpeeds.length >= MIN_SAMPLES) {
            const sortedSpeeds = [...seenSpeeds].sort((a, b) => a - b);
            let idx = Math.floor(sortedSpeeds.length * PERCENTILE_THRESHOLD);
            if (idx >= sortedSpeeds.length) idx = sortedSpeeds.length - 1;
            const threshold = sortedSpeeds[idx];

            if (speed >= threshold && speed >= MIN_SPEED_TO_HIGHLIGHT) {
                applyHighlight(postEl, postId);
            } else {
                saveState(); // Save window updates even if not highlighted
            }
        } else {
            saveState();
        }
    }

    // --- OBSERVER ---
    const observer = new MutationObserver(() => {
        const posts = document.querySelectorAll('[data-testid^="feedItem-by-"]');
        posts.forEach(processPost);
    });

    observer.observe(document.body, { childList: true, subtree: true });

    // Initial run for any already loaded posts
    const initialPosts = document.querySelectorAll('[data-testid^="feedItem-by-"]');
    initialPosts.forEach(processPost);

})();

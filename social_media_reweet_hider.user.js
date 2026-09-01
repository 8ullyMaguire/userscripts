// ==UserScript==
// @name         Social Media Retweet/Repost Hider
// @namespace    https://github.com/yourname/social-retweet-hider
// @version      2.0.0
// @description  Hides retweets/reposts on X (Twitter) and Bluesky with a floating toggle. Original tweets/posts and quote reposts are preserved.
// @author       You
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://bsky.app/*
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-start
// @license MIT
// @downloadURL  https://update.greasyfork.org/scripts/575436/Social%20Media%20Retweet%2FRepost%20Hider.user.js
// @updateURL    https://update.greasyfork.org/scripts/575436/Social%20Media%20Retweet%2FRepost%20Hider.meta.js
// ==/UserScript==

(function () {
    'use strict';

    const host = window.location.hostname;
    const isTwitter = host.includes('twitter.com') || host.includes('x.com');
    const isBluesky = host.includes('bsky.app');

    // -- State --
    let hideRetweets = GM_getValue('hideRetweets', true);

    // -- Style injection --
    const style = document.createElement('style');
    style.id = 'rt-hider-style';
    (document.head || document.documentElement).appendChild(style);

    function updateStyle() {
        style.textContent = hideRetweets
            ? `[data-rt-hidden="true"] { display: none !important; }`
            : '';
    }

    // -- Detect & flag reposts --
    function processItems() {
        const cells = document.querySelectorAll('div[data-testid="cellInnerDiv"]');
        cells.forEach(cell => {
            if (cell.dataset.rtChecked === '1') return;

            let isRepost = false;

            if (isTwitter) {
                const socialContext = cell.querySelector('[data-testid="socialContext"]');
                if (socialContext && /reposted/i.test(socialContext.textContent)) {
                    isRepost = true;
                }
            } else if (isBluesky) {
                // Bluesky reposts have a link with aria-label starting with "Reposted by"
                const repostLink = cell.querySelector('a[aria-label^="Reposted by"]');
                if (repostLink) {
                    isRepost = true;
                }
            }

            if (isRepost) {
                cell.setAttribute('data-rt-hidden', 'true');
            }
            cell.dataset.rtChecked = '1';
        });
    }

    function unhideAll() {
        document.querySelectorAll('[data-rt-hidden="true"]').forEach(el => {
            el.removeAttribute('data-rt-hidden');
        });
    }

    // -- Toggle UI --
    function createToggle() {
        if (document.getElementById('rt-hider-toggle')) return;

        const btn = document.createElement('div');
        btn.id = 'rt-hider-toggle';
        btn.style.cssText = `
            position: fixed;
            bottom: 20px;
            right: 20px;
            z-index: 99999;
            background: rgba(15, 20, 25, 0.92);
            color: #fff;
            padding: 8px 14px;
            border-radius: 999px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
            font-size: 13px;
            font-weight: 500;
            cursor: pointer;
            user-select: none;
            display: flex;
            align-items: center;
            gap: 8px;
            border: 1px solid rgba(239, 243, 244, 0.2);
            box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
            opacity: 0.85;
            transition: opacity 0.15s, transform 0.15s;
        `;

        const dot = document.createElement('span');
        dot.style.cssText = `
            width: 8px;
            height: 8px;
            border-radius: 50%;
            transition: background 0.15s;
        `;

        const label = document.createElement('span');

        btn.appendChild(dot);
        btn.appendChild(label);

        function render() {
            dot.style.background = hideRetweets ? '#1d9bf0' : '#71767b';
            label.textContent = hideRetweets ? 'Reposts hidden' : 'Reposts shown';
        }
        render();

        btn.addEventListener('mouseenter', () => {
            btn.style.opacity = '1';
            btn.style.transform = 'translateY(-1px)';
        });
        btn.addEventListener('mouseleave', () => {
            btn.style.opacity = '0.85';
            btn.style.transform = 'translateY(0)';
        });

        btn.addEventListener('click', () => {
            hideRetweets = !hideRetweets;
            GM_setValue('hideRetweets', hideRetweets);
            render();
            updateStyle();
            if (hideRetweets) {
                // Re-scan to catch any posts loaded while toggle was off
                document.querySelectorAll('[data-testid="cellInnerDiv"]').forEach(c => {
                    delete c.dataset.rtChecked;
                });
                processItems();
            } else {
                unhideAll();
            }
        });

        document.body.appendChild(btn);
    }

    // -- Init & observe --
    function init() {
        updateStyle();
        createToggle();
        processItems();

        let scheduled = false;
        const observer = new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                processItems();
                if (!document.getElementById('rt-hider-toggle')) createToggle();
            });
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.body) {
        init();
    } else {
        document.addEventListener('DOMContentLoaded', init);
    }
})();

// ==UserScript==
// @name         X (Twitter) Retweet Hider
// @namespace    https://github.com/yourname/x-retweet-hider
// @version      1.0.0
// @description  Hides retweets/reposts on X with a floating toggle. Original tweets and quote tweets are preserved.
// @author       You
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-start
// @license MIT
// @downloadURL https://update.greasyfork.org/scripts/575436/X%20%28Twitter%29%20Retweet%20Hider.user.js
// @updateURL https://update.greasyfork.org/scripts/575436/X%20%28Twitter%29%20Retweet%20Hider.meta.js
// ==/UserScript==

(function () {
    'use strict';

    // -- State --
    let hideRetweets = GM_getValue('hideRetweets', true);

    // -- Style injection (hides flagged cells) --
    const style = document.createElement('style');
    style.id = 'rt-hider-style';
    (document.head || document.documentElement).appendChild(style);

    function updateStyle() {
        style.textContent = hideRetweets
            ? `[data-rt-hidden="true"] { display: none !important; }`
            : '';
    }

    // -- Detect & flag retweets --
    // X marks reposts with a "socialContext" element above the tweet
    // containing text like "John Doe reposted". Pinned tweets use the
    // same element with "Pinned" text — those we leave alone.
    // Quote tweets have NO socialContext on the outer article, so they
    // pass through untouched (which is what we want — quotes are original content).
    function processTweets() {
        const articles = document.querySelectorAll('article[data-testid="tweet"]');
        articles.forEach(article => {
            const cell = article.closest('[data-testid="cellInnerDiv"]') || article;
            if (cell.dataset.rtChecked === '1') return;

            const socialContext = article.querySelector('[data-testid="socialContext"]');
            if (socialContext) {
                const text = socialContext.textContent || '';
                // English: "reposted". Add localized variants here if needed.
                if (/reposted/i.test(text)) {
                    cell.setAttribute('data-rt-hidden', 'true');
                }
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
            label.textContent = hideRetweets ? 'Retweets hidden' : 'Retweets shown';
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
                // Re-scan to flag any tweets seen while toggle was off
                document.querySelectorAll('[data-testid="cellInnerDiv"]').forEach(c => {
                    delete c.dataset.rtChecked;
                });
                processTweets();
            } else {
                unhideAll();
            }
        });

        document.body.appendChild(btn);
    }

    // -- Init + observe --
    function init() {
        updateStyle();
        createToggle();
        processTweets();

        let scheduled = false;
        const observer = new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                processTweets();
                // Toggle can get unmounted on some route changes — re-add if missing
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

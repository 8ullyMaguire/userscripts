// ==UserScript==
// @name         Bluesky - Bigger Action Buttons
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Increases clickable area of reply, repost, like, share, bookmark & more buttons
// @author       You
// @match        https://bsky.app/*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // --- Customisation ---
    // Increase these values to make buttons even larger
    const EXTRA_PADDING = 10;   // additional padding in pixels (total = 5 + EXTRA_PADDING)
    // ---------------------

    // Original padding on these buttons is 5px (from style="padding:5px")
    const ORIGINAL_PADDING = 5;
    const newPadding = ORIGINAL_PADDING + EXTRA_PADDING;
    const marginAdjust = -EXTRA_PADDING; // negative to keep visual position

    // Build CSS rule
    const css = `
        /* Target all action buttons by their data-testid.
           Bluesky dropped data-testid="repostBtn"; the repost button is the
           button wrapping [data-testid="repostCount"], matched with :has(). */
        button[data-testid="replyBtn"],
        button[data-testid="repostBtn"],
        button:has([data-testid="repostCount"]),
        button[data-testid="likeBtn"],
        button[data-testid="postShareBtn"],
        button[data-testid="postDropdownBtn"],
        button[data-testid="postBookmarkBtn"] {
            padding: ${newPadding}px !important;
            margin: ${marginAdjust}px !important;
        }
    `;

    // Inject style into page
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
})();

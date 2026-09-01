// ==UserScript==
// @name         SpaceBattles Thread Views/Words Ratio
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  Adds a Views/Words ratio field to SpaceBattles thread listings
// @author       You
// @match        https://forums.spacebattles.com/*
// @match        https://forums.sufficientvelocity.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=spacebattles.com
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // Wait for page to load
    window.addEventListener('load', function() {
        // Give a small delay to ensure all elements are rendered
        setTimeout(addViewsWordsRatio, 1000);
    });

    // Run when new content is loaded (for infinite scroll/pagination)
    const observer = new MutationObserver(function(mutations) {
        mutations.forEach(function(mutation) {
            if (mutation.addedNodes.length > 0) {
                setTimeout(addViewsWordsRatio, 500);
            }
        });
    });

    observer.observe(document.body, { childList: true, subtree: true });

    function addViewsWordsRatio() {
        // Find all thread items
        const threadItems = document.querySelectorAll('.structItem.structItem--thread');

        threadItems.forEach(function(threadItem) {
            // Skip if we've already added the ratio to this item
            if (threadItem.querySelector('.structItem-ratio')) {
                return;
            }

            // Find the views and words elements
            const viewsElement = threadItem.querySelector('.structItem-cell--meta .pairs--justified.structItem-minor dd');
            const wordsElement = threadItem.querySelector('.structItem-parts a[href*="threadmarks"]');

            if (!viewsElement || !wordsElement) return;

            // Extract numbers
            const viewsText = viewsElement.textContent.trim();
            const wordsText = wordsElement.textContent.trim();

            // Parse numbers (handle K, M suffixes)
            const views = parseNumber(viewsText);
            const words = parseNumber(wordsText.replace('Words: ', ''));

            if (views > 0 && words > 0) {
                // Calculate ratio
                const ratio = (views / words).toFixed(2);

                // Create ratio element
                const ratioElement = document.createElement('dl');
                ratioElement.className = 'pairs pairs--justified structItem-minor structItem-ratio';

                ratioElement.innerHTML = `
                    <dt>Views/Words</dt>
                    <dd>${ratio}</dd>
                `;

                // Insert after the views element
                const metaCell = threadItem.querySelector('.structItem-cell--meta');
                if (metaCell) {
                    metaCell.appendChild(ratioElement);
                }
            }
        });
    }

    function parseNumber(text) {
        text = text.toLowerCase().trim();

        if (text.includes('m')) {
            return parseFloat(text) * 1000000;
        } else if (text.includes('k')) {
            return parseFloat(text) * 1000;
        } else {
            return parseFloat(text.replace(/[^\d.]/g, ''));
        }
    }
})();

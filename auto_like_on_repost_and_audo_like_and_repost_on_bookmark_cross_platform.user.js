// ==UserScript==
// @name         Auto Like on Repost & Auto Like+Repost on Bookmark (Cross‑Platform)
// @namespace    https://greasyfork.org/en/users/948789
// @version      2.4.1
// @description  On X, Bluesky, and Mastodon: like when you repost, and like+repost when you bookmark.
// @match        https://*.x.com/*
// @match        https://*.twitter.com/*
// @match        https://*.bsky.app/*
// @include      /^https:\/\/[^/]*mastodon[^/]*\//
// @match        https://*/@*/*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // ---------- Platform detection ----------
    function getPlatform() {
        const host = window.location.host;
        if (host.includes('x.com') || host.includes('twitter.com')) return 'twitter';
        if (host.includes('bsky.app')) return 'bluesky';
        if (document.querySelector('.status__wrapper, .status')) return 'mastodon';
        return null;
    }

    const platform = getPlatform();
    if (!platform) return;

    // ---------- Helper ----------
    function clickElement(el) {
        if (el && !el.disabled) el.click();
    }

    // ---------- Platform logic ----------
    const actions = {

        twitter: {
            getPostContainer(button) {
                return button.closest('article[role="article"], article');
            },
            isLiked(post) {
                if (post.querySelector('[data-testid="unlike"]')) return true;
                const btn = post.querySelector('[data-engagement-action="like"] button');
                return !!btn && btn.getAttribute('aria-pressed') === 'true';
            },
            isReposted(post) {
                if (post.querySelector('[data-testid="unretweet"]')) return true;
                const btn = post.querySelector('[data-engagement-action="retweet"] button');
                return !!btn && btn.getAttribute('aria-pressed') === 'true';
            },
            like(post) {
                const likeBtn = post.querySelector('[data-engagement-action="like"] button') ||
                    post.querySelector('[data-testid="like"]');
                if (likeBtn && likeBtn.getAttribute('aria-pressed') !== 'true') clickElement(likeBtn);
            },
            retweet(post) {
                if (this.isReposted(post)) return;
                const retweetBtn = post.querySelector('[data-engagement-action="retweet"] button') ||
                    post.querySelector('[data-testid="retweet"]');
                if (!retweetBtn) return;
                clickElement(retweetBtn);

                // 2026-12 X UI ("XDS"): the repost button opens a menu with
                // a "Repost" item (language-independent: it is the item
                // whose icon is <use href="#icon-repost">) and a "Quote" item.
                let tries = 0;
                const findConfirm = () => {
                    const menu = document.querySelector('[role="menu"]');
                    if (menu) {
                        const items = [...menu.querySelectorAll('[role="menuitem"]')];
                        const repostItem = items.find(i =>
                            i.querySelector('use[href="#icon-repost"], use[href="#icon-repost-fill"]')) ||
                            items.find(i => /^(repost|retweet|republicar)$/i.test((i.innerText || '').trim()));
                        if (repostItem) return repostItem;
                    }
                    return document.querySelector('[data-testid="retweetConfirm"]');
                };
                const timer = setInterval(() => {
                    const confirm = findConfirm();
                    if (confirm) {
                        clearInterval(timer);
                        confirm.click();
                    } else if (++tries > 30) {
                        clearInterval(timer);
                    }
                }, 100);
            },
            setupObserver() {
                const observer = new MutationObserver((mutations) => {
                    for (const m of mutations) {
                        if (m.type !== 'attributes') continue;
                        const target = m.target;
                        const actionHost = target.closest('[data-engagement-action]');

                        if (m.attributeName === 'aria-pressed' && actionHost) {
                            const newVal = target.getAttribute('aria-pressed');
                            if (newVal !== 'true' || m.oldValue === 'true') continue;
                            const post = target.closest('article');
                            if (!post) continue;
                            const action = actionHost.getAttribute('data-engagement-action');
                            if (action === 'retweet') {
                                if (!this.isLiked(post)) this.like(post);
                            } else if (action === 'bookmark') {
                                if (!this.isLiked(post)) this.like(post);
                                if (!this.isReposted(post)) this.retweet(post);
                            }
                            continue;
                        }

                        if (m.attributeName === 'data-testid') {
                            // Legacy DOM fallback.
                            const oldVal = m.oldValue;
                            const newVal = target.getAttribute('data-testid');
                            const post = target.closest('article');
                            if (!post) continue;

                            if (oldVal === 'retweet' && newVal === 'unretweet') {
                                if (!this.isLiked(post)) this.like(post);
                            }
                            else if (oldVal === 'bookmark' && newVal === 'removeBookmark') {
                                if (!this.isLiked(post)) this.like(post);
                                this.retweet(post);
                            }
                        }
                    }
                });
                observer.observe(document.body, {
                    attributes: true,
                    attributeOldValue: true,
                    attributeFilter: ['data-testid', 'aria-pressed'],
                    subtree: true
                });
                return observer;
            }
        },

        bluesky: {
            repostButton(post) {
                // Bluesky's current DOM no longer puts data-testid="repostBtn"
                // on the repost button; it is the button wrapping repostCount.
                return post.querySelector('[data-testid="repostBtn"]') ||
                    post.querySelector('[data-testid="repostCount"]')?.closest('button') ||
                    null;
            },
            getPostContainer(button) {
                return button.closest('[data-testid="feedItem"], [data-testid^="feedItem-by-"]');
            },
            isLiked(post) {
                const btn = post.querySelector('[data-testid="likeBtn"]');
                return btn && btn.getAttribute('aria-pressed') === 'true';
            },
            isReposted(post) {
                const btn = this.repostButton(post);
                return !!btn && btn.getAttribute('aria-pressed') === 'true';
            },
            isBookmarked(post) {
                const btn = post.querySelector('[data-testid="postBookmarkBtn"]');
                return btn && btn.getAttribute('aria-pressed') === 'true';
            },
            setupObserver() {
                const observer = new MutationObserver((mutations) => {
                    for (const m of mutations) {
                        if (m.type === 'attributes' && m.attributeName === 'aria-pressed') {
                            const btn = m.target;
                            const newVal = btn.getAttribute('aria-pressed');
                            if (newVal !== 'true') continue; // only act when pressed

                            const post = this.getPostContainer(btn);
                            if (!post) return;

                            // Determine which button was pressed
                            const isRepost = btn.matches('[data-testid="repostBtn"]') ||
                                !!btn.querySelector('[data-testid="repostCount"]');
                            const isBookmark = btn.matches('[data-testid="postBookmarkBtn"]');

                            if (isRepost && !this.isLiked(post)) {
                                this.like(post);
                            }
                            else if (isBookmark) {
                                if (!this.isLiked(post)) this.like(post);
                                if (!this.isReposted(post)) {
                                    const repostBtn = this.repostButton(post);
                                    if (repostBtn) clickElement(repostBtn);
                                }
                            }
                        }
                    }
                });

                // Watch all existing and future repost & bookmark buttons.
                // The repost button is located through its repostCount child
                // because Bluesky dropped data-testid="repostBtn".
                const tracked = new WeakSet();
                const trackTargets = () => {
                    const targets = new Set(
                        document.querySelectorAll('[data-testid="repostBtn"], [data-testid="postBookmarkBtn"]')
                    );
                    document.querySelectorAll('[data-testid="repostCount"]').forEach(c => {
                        const b = c.closest('button');
                        if (b) targets.add(b);
                    });
                    targets.forEach(el => {
                        if (tracked.has(el)) return;
                        tracked.add(el);
                        observer.observe(el, { attributes: true, attributeFilter: ['aria-pressed'] });
                    });
                };
                trackTargets();

                // Also observe dynamically added buttons
                const docObserver = new MutationObserver((mutations) => {
                    for (const m of mutations) {
                        if (m.addedNodes && m.addedNodes.length) {
                            trackTargets();
                            break;
                        }
                    }
                });
                docObserver.observe(document.body, { childList: true, subtree: true });

                return observer;
            },
            like(post) {
                const likeBtn = post.querySelector('[data-testid="likeBtn"]');
                if (likeBtn) clickElement(likeBtn);
            }
        },

        mastodon: {
            getPostContainer(button) {
                return button.closest('article.status, .status__wrapper');
            },
            isLiked(post) {
                const btn = post.querySelector('button[aria-label="Favorite"]');
                return !btn;
            },
            isReposted(post) {
                const btn = post.querySelector('button[aria-label*="Boost"]');
                return btn && btn.getAttribute('aria-label').includes('Undo');
            },
            isBookmarked(post) {
                const btn = post.querySelector('button[aria-label="Bookmark"]');
                return !btn;
            },
            attachListeners() {
                document.addEventListener('click', (e) => {
                    const target = e.target.closest('button[aria-label*="Boost"], button[aria-label*="Bookmark"]');
                    if (!target) return;
                    const post = this.getPostContainer(target);
                    if (!post) return;

                    const label = target.getAttribute('aria-label') || '';
                    const isRepost = label.includes('Boost');
                    const isBookmark = label.includes('Bookmark');
                    setTimeout(() => {
                        if (isRepost && this.isReposted(post) && !this.isLiked(post)) {
                            const likeBtn = post.querySelector('button[aria-label="Favorite"]');
                            if (likeBtn) clickElement(likeBtn);
                        }
                        if (isBookmark && this.isBookmarked(post)) {
                            if (!this.isLiked(post)) {
                                const likeBtn = post.querySelector('button[aria-label="Favorite"]');
                                if (likeBtn) clickElement(likeBtn);
                            }
                            if (!this.isReposted(post)) {
                                const boostBtn = post.querySelector('button[aria-label*="Boost"]');
                                if (boostBtn) clickElement(boostBtn);
                            }
                        }
                    }, 200);
                });
            }
        }
    };

    // ---------- Start ----------
    if (platform === 'twitter') {
        actions.twitter.setupObserver();
    } else if (platform === 'bluesky') {
        actions.bluesky.setupObserver();
    } else if (platform === 'mastodon') {
        actions.mastodon.attachListeners();
    }

})();

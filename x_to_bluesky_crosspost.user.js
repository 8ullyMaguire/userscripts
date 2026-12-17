// ==UserScript==
// @name         XtoB – Auto Crosspost Twitter/X → Bluesky
// @version      1.10.0
// @description  Auto-crossposts to Bluesky when you POST/REPOST on Twitter/X. Quote tweets post the quoted tweet first, then the quote as a Bluesky quote. High-quality images & videos via GraphQL. Fixed for Firefox.
// @author       jorvex609
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @connect      bsky.social
// @connect      *.bsky.social
// @connect      video.bsky.app
// @connect      twimg.com
// @connect      *.twimg.com
// @connect      video.twimg.com
// @connect      x.com
// @connect      *.x.com
// @connect      twitter.com
// @connect      *.twitter.com
// ==/UserScript==

(function () {
    'use strict';

    // ========== CONFIG ==========
    const DEFAULT_CONFIG = {
        mode: 'auto',               // 'auto' | 'button'
        blueskyHandle: '',
        blueskyAppPassword: '',
        blueskyEndpoint: 'https://bsky.social/xrpc',
        maxPostLength: 300,
        maxImages: 4,
        includeAuthor: true,
        includeOriginalLink: true
    };

    let config = { ...DEFAULT_CONFIG, ...GM_getValue('xToBConfig', {}) };
    let repostedTweets = JSON.parse(GM_getValue('repostedTweets', '{}'));
    let postedNewTweets = JSON.parse(GM_getValue('postedNewTweets', '{}'));
    // Bluesky strongRefs (uri + cid) of crossposted tweets, keyed by status:<id>,
    // so a quote tweet can reference the parent's Bluesky post.
    let postedRefs = JSON.parse(GM_getValue('postedRefs', '{}'));

    // ========== GM FETCH (CORS-safe) ==========
    function gmFetch(url, options = {}) {
        return new Promise((resolve, reject) => {
            const method = (options.method || 'GET').toUpperCase();
            const headers = options.headers || {};
            const data = options.data || null;
            const responseType = options.responseType || 'text';

            GM_xmlhttpRequest({
                method,
                url,
                headers,
                data,
                responseType,
                onload: (resp) => {
                    const ok = resp.status >= 200 && resp.status < 300;
                    resolve({
                        ok,
                        status: resp.status,
                        statusText: resp.statusText,
                        headers: {
                            get: (name) => {
                                const h = resp.responseHeaders || '';
                                const m = h.match(new RegExp(`^${name}:\\s*(.+)$`, 'im'));
                                return m ? m[1].trim() : null;
                            }
                        },
                        response: resp.response,
                        responseText: resp.responseText,
                        blob: async () => {
                            if (responseType === 'blob' && resp.response instanceof Blob) {
                                return resp.response;
                            }
                            return new Blob([resp.response || resp.responseText || ''], {
                                type: (resp.responseHeaders || '').match(/content-type:\s*([^\n;]+)/i)?.[1] || 'application/octet-stream'
                            });
                        },
                        json: async () => {
                            if (responseType === 'json' && typeof resp.response === 'object') {
                                return resp.response;
                            }
                            const text = resp.responseText || (typeof resp.response === 'string' ? resp.response : '');
                            return JSON.parse(text);
                        },
                        text: async () => resp.responseText || (typeof resp.response === 'string' ? resp.response : '')
                    });
                },
                onerror: (err) => reject(new Error(`GM_xmlhttpRequest failed: ${err.error || err}`)),
                ontimeout: () => reject(new Error('GM_xmlhttpRequest timed out'))
            });
        });
    }

    function notify(title, text, timeout = 4000) {
        try { GM_notification({ title, text: String(text).slice(0, 120), timeout }); } catch (_) {}
        console.log(`XtoB: ${title} – ${text}`);
    }

    function hashCode(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return hash;
    }

    // ========== BLUESKY ==========
    async function getSession() {
        let session = GM_getValue('blueskySession', null);
        if (session?.accessJwt && session.timestamp && (Date.now() - session.timestamp) < 50 * 60 * 1000) {
            return session;
        }

        const creds = getCredentials();
        if (!creds) return null;

        const resp = await gmFetch(`${config.blueskyEndpoint}/com.atproto.server.createSession`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            data: JSON.stringify({ identifier: creds.handle, password: creds.password }),
            responseType: 'json'
        });

        if (!resp.ok) {
            const err = await resp.text();
            throw new Error(`Bluesky login failed: ${resp.status} ${err}`);
        }

        const data = await resp.json();
        data.timestamp = Date.now();
        GM_setValue('blueskySession', data);
        return data;
    }

    function getCredentials() {
        let handle = GM_getValue('blueskyHandle', config.blueskyHandle) || '';
        let password = GM_getValue('blueskyPassword', config.blueskyAppPassword) || '';

        if (!handle || !password) {
            handle = prompt('Bluesky handle (e.g. user.bsky.social):', handle) || '';
            password = prompt('Bluesky app password (create at bsky.app/settings/app-passwords):', '') || '';
            if (handle && password) {
                GM_setValue('blueskyHandle', handle);
                GM_setValue('blueskyPassword', password);
                config.blueskyHandle = handle;
                config.blueskyAppPassword = password;
                GM_setValue('xToBConfig', config);
            } else {
                return null;
            }
        }
        return { handle, password };
    }

    async function uploadBlob(session, blob) {
        const resp = await gmFetch(`${config.blueskyEndpoint}/com.atproto.repo.uploadBlob`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${session.accessJwt}`,
                'Content-Type': blob.type || 'application/octet-stream'
            },
            data: blob,
            responseType: 'json'          // IMPORTANT: response is JSON
        });

        if (!resp.ok) {
            const err = await resp.text();
            throw new Error(`Upload failed: ${resp.status} ${err}`);
        }
        const json = await resp.json();
        return json.blob;
    }

    async function createBlueskyPost(session, text, images = [], videoBlob = null, quoteRef = null) {
        const record = {
            $type: 'app.bsky.feed.post',
            text,
            createdAt: new Date().toISOString()
        };

        // Link facets
        const facets = [];
        const urlRegex = /(https?:\/\/[^\s]+)/g;
        let match;
        while ((match = urlRegex.exec(text)) !== null) {
            const byteStart = new TextEncoder().encode(text.substring(0, match.index)).length;
            const byteEnd = new TextEncoder().encode(text.substring(0, match.index + match[0].length)).length;
            facets.push({
                index: { byteStart, byteEnd },
                features: [{ $type: 'app.bsky.richtext.facet#link', uri: match[0] }]
            });
        }
        if (facets.length) record.facets = facets;

        let mediaEmbed = null;
        if (videoBlob) {
            mediaEmbed = {
                $type: 'app.bsky.embed.video',
                video: videoBlob,
                alt: ''
            };
        } else if (images.length) {
            mediaEmbed = {
                $type: 'app.bsky.embed.images',
                images: images.map(img => ({ alt: '', image: img }))
            };
        }

        if (quoteRef) {
            const quoteEmbed = {
                $type: 'app.bsky.embed.record',
                record: { uri: quoteRef.uri, cid: quoteRef.cid }
            };
            record.embed = mediaEmbed
                ? {
                    $type: 'app.bsky.embed.recordWithMedia',
                    record: quoteEmbed,
                    media: mediaEmbed
                }
                : quoteEmbed;
        } else if (mediaEmbed) {
            record.embed = mediaEmbed;
        }

        const resp = await gmFetch(`${config.blueskyEndpoint}/com.atproto.repo.createRecord`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${session.accessJwt}`
            },
            data: JSON.stringify({
                repo: session.did,
                collection: 'app.bsky.feed.post',
                record
            }),
            responseType: 'json'
        });

        if (!resp.ok) {
            const err = await resp.text();
            throw new Error(`Post failed: ${resp.status} ${err}`);
        }
        return await resp.json();
    }

    // ========== GRAPHQL MEDIA EXTRACTION (high quality) ==========
    async function fetchTweetJson(statusId) {
        const host = location.hostname;
        const base_url = `https://${host}/i/api/graphql/2ICDjqPd81tulZcYrtpTuQ/TweetResultByRestId`;

        const variables = {
            tweetId: statusId,
            with_rux_injections: false,
            includePromotedContent: true,
            withCommunity: true,
            withQuickPromoteEligibilityTweetFields: true,
            withBirdwatchNotes: true,
            withVoice: true,
            withV2Timeline: true
        };

        const features = {
            articles_preview_enabled: true,
            c9s_tweet_anatomy_moderator_badge_enabled: true,
            communities_web_enable_tweet_community_results_fetch: false,
            creator_subscriptions_quote_tweet_preview_enabled: false,
            creator_subscriptions_tweet_preview_api_enabled: false,
            freedom_of_speech_not_reach_fetch_enabled: true,
            graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
            longform_notetweets_consumption_enabled: false,
            longform_notetweets_inline_media_enabled: true,
            longform_notetweets_rich_text_read_enabled: false,
            premium_content_api_read_enabled: false,
            profile_label_improvements_pcf_label_in_post_enabled: true,
            responsive_web_edit_tweet_api_enabled: false,
            responsive_web_enhance_cards_enabled: false,
            responsive_web_graphql_exclude_directive_enabled: false,
            responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
            responsive_web_graphql_timeline_navigation_enabled: false,
            responsive_web_grok_analysis_button_from_backend: false,
            responsive_web_grok_analyze_button_fetch_trends_enabled: false,
            responsive_web_grok_analyze_post_followups_enabled: false,
            responsive_web_grok_image_annotation_enabled: false,
            responsive_web_grok_share_attachment_enabled: false,
            responsive_web_grok_show_grok_translated_post: false,
            responsive_web_jetfuel_frame: false,
            responsive_web_media_download_video_enabled: false,
            responsive_web_twitter_article_tweet_consumption_enabled: true,
            rweb_tipjar_consumption_enabled: true,
            rweb_video_screen_enabled: false,
            standardized_nudges_misinfo: true,
            tweet_awards_web_tipping_enabled: false,
            tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
            tweetypie_unmention_optimization_enabled: false,
            verified_phone_label_enabled: false,
            view_counts_everywhere_api_enabled: true
        };

        const url = `${base_url}?variables=${encodeURIComponent(JSON.stringify(variables))}&features=${encodeURIComponent(JSON.stringify(features))}`;

        const cookies = Object.fromEntries(
            document.cookie.split(';').map(c => {
                const [k, ...v] = c.trim().split('=');
                return [k, v.join('=')];
            })
        );

        const headers = {
            'authorization': 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA',
            'x-twitter-active-user': 'yes',
            'x-twitter-client-language': cookies.lang || 'en',
            'x-csrf-token': cookies.ct0 || ''
        };
        if (cookies.ct0?.length === 32) headers['x-guest-token'] = cookies.gt;

        const resp = await gmFetch(url, { headers, responseType: 'json' });
        if (!resp.ok) throw new Error(`Tweet JSON fetch failed: ${resp.status}`);

        const data = await resp.json();
        const result = data?.data?.tweetResult?.result;
        return result?.tweet || result;
    }

    function mediaFromLegacyTweet(tweet) {
        const medias = tweet.extended_entities?.media || [];
        const images = [];
        let videoUrl = null;

        for (const media of medias) {
            if (media.type === 'photo') {
                images.push(media.media_url_https + ':orig');
            } else if ((media.type === 'video' || media.type === 'animated_gif') && !videoUrl) {
                const variants = (media.video_info?.variants || [])
                    .filter(v => v.content_type === 'video/mp4')
                    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
                if (variants.length) videoUrl = variants[0].url;
            }
        }
        return { images, videoUrl };
    }

    function parseTweetResult(result, fallbackStatusId = null, depth = 2) {
        if (!result) return null;
        const tweet = result.legacy || result;
        if (!tweet || typeof tweet !== 'object') return null;

        const user = result.core?.user_results?.result?.legacy;
        const statusId = result.rest_id || fallbackStatusId || null;
        const { images, videoUrl } = mediaFromLegacyTweet(tweet);
        const quotedResult = result.quoted_status_result?.result;
        const quoted = (quotedResult && depth > 0)
            ? parseTweetResult(quotedResult, null, depth - 1)
            : null;

        return {
            statusId,
            text: ((tweet.full_text || tweet.text || '') + '').replace(/\s*https:\/\/t\.co\/\w+/g, '').trim(),
            author: user?.screen_name ? '@' + user.screen_name : '',
            link: statusId ? `https://x.com/i/web/status/${statusId}` : '',
            images: images.slice(0, config.maxImages),
            videoUrl,
            quoted
        };
    }

    async function getBestMedia(statusId, fallbackElement = null) {
        try {
            const json = await fetchTweetJson(statusId);
            const parsed = parseTweetResult(json, statusId);
            if (!parsed) throw new Error('Empty tweet result');
            return parsed;
        } catch (e) {
            console.warn('XtoB: GraphQL failed, falling back to DOM', e);
            if (fallbackElement) return extractTweetDataDOM(fallbackElement);
            return null;
        }
    }

    // Fallback DOM extractor (kept for safety)
    function extractTweetDataDOM(tweetElement) {
        try {
            // 2026-12 X UI ("XDS") dropped data-testid="tweetText": the tweet
            // body is the element whose generated id ends in "-text".
            const text = (tweetElement.querySelector('[data-testid="tweetText"], [id$="-text"]')?.innerText || '').trim();
            let authorHandle = '';
            let userLink = tweetElement.querySelector('[data-testid="User-Name"] a[href^="/"]');
            if (!userLink) {
                userLink = [...tweetElement.querySelectorAll('a[href^="/"]')].find(a =>
                    /^\/[A-Za-z0-9_]+$/.test(a.getAttribute('href') || '') &&
                    (a.innerText || '').includes('@'));
            }
            if (userLink) {
                const parts = userLink.getAttribute('href').split('/').filter(Boolean);
                if (parts.length) authorHandle = '@' + parts[0];
            }
            const timeEl = tweetElement.querySelector('time');
            const link = timeEl?.closest('a')?.href || getMainStatusLink(tweetElement) || '';

            const images = [];
            tweetElement.querySelectorAll('[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]').forEach(img => {
                const src = img.src || img.getAttribute('src');
                if (src && !src.includes('profile_images') && !src.includes('emoji')) {
                    images.push(src.replace(/name=(small|medium|thumb|large|900x900)/, 'name=orig'));
                }
            });

            let videoUrl = null;
            const video = tweetElement.querySelector('video');
            if (video) videoUrl = video.currentSrc || video.src || video.querySelector('source')?.src;

            return { text, author: authorHandle, link, images: [...new Set(images)].slice(0, 4), videoUrl };
        } catch (e) {
            console.error('XtoB: DOM extract error', e);
            return null;
        }
    }

    function formatPostText(tweetText, authorHandle = '', originalLink = '') {
        const authorPart = config.includeAuthor && authorHandle ? `${authorHandle}\n\n` : '';
        const linkPart = config.includeOriginalLink && originalLink ? `\n\n${originalLink}` : '';
        const maxLen = config.maxPostLength;

        let body = tweetText || '';
        let final = authorPart + body;

        if (final.length + linkPart.length <= maxLen) return final + linkPart;

        const available = maxLen - linkPart.length - 3;
        if (available < 20) return body.slice(0, maxLen - 3) + '...';
        return (authorPart + body).slice(0, available) + '...' + linkPart;
    }

    async function fetchMediaBlob(url) {
        const resp = await gmFetch(url, { responseType: 'blob' });
        if (!resp.ok) throw new Error(`Media fetch failed: ${resp.status}`);
        const blob = await resp.blob();
        if (!(blob instanceof Blob) || blob.size === 0) throw new Error('Empty media blob');
        return blob;
    }

    

// ========== STABLE TWEET IDS / DEDUPLICATION ==========

function statusIdFromLink(link) {
    return String(link || '').match(/\/status\/(\d+)/)?.[1] || null;
}

// On quote-tweet pages the quoted tweet's /status/ link can precede the main
// tweet's link in document order. Prefer the status link whose author matches
// the article's first (main) author handle; only then fall back.
function getTweetAuthorHandle(tweetElement) {
    const userLink = tweetElement?.querySelector?.('[data-testid="User-Name"] a[href^="/"]') ||
        [...(tweetElement?.querySelectorAll?.('a[href^="/"]') || [])].find(a =>
            /^\/[A-Za-z0-9_]+$/.test(a.getAttribute('href') || '') &&
            (a.innerText || '').includes('@'));
    if (!userLink) return '';
    const parts = (userLink.getAttribute('href') || '').split('/').filter(Boolean);
    return parts.length ? parts[0].toLowerCase() : '';
}

function getMainStatusLink(tweetElement) {
    const links = [...(tweetElement?.querySelectorAll?.('a[href*="/status/"]') || [])];
    const statusLinks = links
        .map(a => ({ href: a.href || a.getAttribute('href') || '', text: (a.innerText || '').trim() }))
        .filter(x => /\/status\/\d+\/?$/.test(new URL(x.href, location.origin).pathname));
    if (!statusLinks.length) return '';

    const author = getTweetAuthorHandle(tweetElement);
    if (author) {
        const own = statusLinks.find(x =>
            (new URL(x.href, location.origin).pathname.split('/').filter(Boolean)[0] || '').toLowerCase() === author);
        if (own) return own.href;
    }
    // Fallback: timestamp-looking link, else first status link.
    const timed = statusLinks.find(x => /[·•]|:\d{2}\s*(AM|PM)?|\b(19|20)\d{2}\b/i.test(x.text));
    return (timed || statusLinks[0]).href;
}

function getTweetStatusId(tweetElement) {
    const timeLink = tweetElement?.querySelector?.('time')?.closest?.('a')?.href;
    return statusIdFromLink(timeLink || getMainStatusLink(tweetElement));
}

// Normalize previously saved URLs so these all identify the same tweet:
// x.com/author/status/123
// twitter.com/author/status/123
// x.com/i/web/status/123
for (const [key, posted] of Object.entries(repostedTweets)) {
    if (!posted) continue;

    const id = statusIdFromLink(key);
    if (id) repostedTweets[`status:${id}`] = true;
}

function isTweetCrossposted(tweetElement) {
    const id = getTweetStatusId(tweetElement);
    return !!(id && repostedTweets[`status:${id}`]);
}

// Prevent overlapping scans/clicks from posting the same tweet twice.
const crosspostsInFlight = new Map();

function rememberPostedRef(data, ref) {
    const sid = data?.statusId || statusIdFromLink(data?.link);
    if (sid && ref?.uri && ref?.cid) {
        postedRefs[`status:${sid}`] = { uri: ref.uri, cid: ref.cid };
        GM_setValue('postedRefs', JSON.stringify(postedRefs));
    }
}

function rememberCrossposted(data, ref) {
    rememberPostedRef(data, ref);
    const sid = data?.statusId || statusIdFromLink(data?.link);
    if (data?.link) repostedTweets[data.link] = true;
    if (sid) repostedTweets[`status:${sid}`] = true;
    GM_setValue('repostedTweets', JSON.stringify(repostedTweets));
}

async function uploadMediaForData(session, data) {
    const uploadedImages = [];
    for (const imgUrl of (data.images || []).slice(0, config.maxImages)) {
        try {
            const blob = await fetchMediaBlob(imgUrl);
            if (blob.size > 2_000_000) {
                console.warn('XtoB: image > 2 MB, skipping');
                continue;
            }
            uploadedImages.push(await uploadBlob(session, blob));
        } catch (e) {
            console.warn('XtoB: image upload failed', imgUrl, e.message);
        }
    }

    let videoBlob = null;
    if (data.videoUrl && uploadedImages.length === 0) {
        try {
            console.log('XtoB: fetching video…');
            const blob = await fetchMediaBlob(data.videoUrl);
            const sizeMb = (blob.size / 1024 / 1024).toFixed(1);
            console.log(`XtoB: video ${sizeMb} MB`);

            if (blob.size <= 100 * 1024 * 1024) {
                const typed = blob.type?.startsWith('video/') ? blob : new Blob([blob], { type: 'video/mp4' });
                videoBlob = await uploadBlob(session, typed);
                console.log('XtoB: video uploaded');
            }
        } catch (e) {
            console.warn('XtoB: video failed (non-fatal)', e.message);
        }
    }
    return { uploadedImages, videoBlob };
}

async function postTweetData(session, data, quoteRef = null) {
    const postText = formatPostText(data.text, data.author, data.link);
    if (!postText.trim() && !(data.images || []).length && !data.videoUrl) return null;
    const { uploadedImages, videoBlob } = await uploadMediaForData(session, data);
    const result = await createBlueskyPost(session, postText, uploadedImages, videoBlob, quoteRef);
    rememberPostedRef(data, result);
    return result;
}

// Post the quoted ("parent") tweet first and return its Bluesky strongRef,
// reusing an earlier crosspost if we already have one.
async function ensureQuotedParent(session, parentData, depth = 0) {
    if (!parentData || depth > 2) return null;
    const sid = parentData.statusId || statusIdFromLink(parentData.link);
    if (!sid) return null;

    const cached = postedRefs[`status:${sid}`];
    if (cached?.uri && cached?.cid) return { uri: cached.uri, cid: cached.cid };

    let parentQuoteRef = null;
    if (parentData.quoted) {
        try {
            parentQuoteRef = await ensureQuotedParent(session, parentData.quoted, depth + 1);
        } catch (e) {
            console.warn('XtoB: nested quoted tweet failed; posting parent without quote', e);
        }
    }

    const ref = await postTweetData(session, parentData, parentQuoteRef);
    if (!ref) return null;
    rememberCrossposted(parentData, ref);
    return { uri: ref.uri, cid: ref.cid };
}

async function crosspostToBluesky(content, isNewPost = false) {
    if (isNewPost) {
        return crosspostToBlueskyInternal(content, true);
    }

    const statusId = getTweetStatusId(content);

    if (!statusId) {
        return crosspostToBlueskyInternal(content, false);
    }

    const key = `status:${statusId}`;

    if (repostedTweets[key]) return true;
    if (crosspostsInFlight.has(key)) {
        return crosspostsInFlight.get(key);
    }

    const task = (async () => {
        const success = await crosspostToBlueskyInternal(content, false);

        if (success) {
            repostedTweets[key] = true;
            GM_setValue('repostedTweets', JSON.stringify(repostedTweets));
        }

        return success;
    })();

    crosspostsInFlight.set(key, task);

    try {
        return await task;
    } finally {
        crosspostsInFlight.delete(key);
    }
}

// ========== MAIN CROSSPOST ==========
    async function crosspostToBlueskyInternal(content, isNewPost = false) {
        let data;

        if (isNewPost) {
            data = { text: content, author: '', link: '', images: [], videoUrl: null };
        } else {
            const statusId = getTweetStatusId(content);
            if (statusId) {
                data = await getBestMedia(statusId, content);
            } else {
                data = extractTweetDataDOM(content);
            }
        }

        if (!data) {
            console.warn('XtoB: no data extracted');
            return false;
        }

        const postId = isNewPost
            ? `new-${Math.abs(hashCode(data.text))}-${Date.now()}`
            : (data.link || `unknown-${Date.now()}`);

        if (!isNewPost && data.link && repostedTweets[data.link]) {
            console.log('XtoB: already posted', data.link);
            return true;
        }
        if (isNewPost && postedNewTweets[postId]) return true;

        const postText = formatPostText(data.text, data.author, data.link);
        if (!postText.trim() && !data.images.length && !data.videoUrl) {
            console.warn('XtoB: nothing to post');
            return false;
        }

        try {
            const session = await getSession();
            if (!session) throw new Error('No Bluesky session');

            // Quote tweets: post the quoted (@) parent tweet first, then this
            // tweet as a Bluesky quote of that parent's post. This preserves
            // the quote direction from X (main tweet quotes parent).
            let quoteRef = null;
            if (!isNewPost && data.quoted) {
                try {
                    quoteRef = await ensureQuotedParent(session, data.quoted);
                    if (quoteRef) console.log('XtoB: quoted parent posted, embedding in quote post');
                } catch (e) {
                    console.warn('XtoB: quoted tweet failed; posting quote tweet without embed', e);
                }
            }

            const { uploadedImages, videoBlob } = await uploadMediaForData(session, data);
            const result = await createBlueskyPost(session, postText, uploadedImages, videoBlob, quoteRef);

            if (isNewPost) {
                postedNewTweets[postId] = true;
                GM_setValue('postedNewTweets', JSON.stringify(postedNewTweets));
            } else {
                rememberCrossposted(data, result);
            }

            notify('XtoB', 'Posted to Bluesky ✓');
            return true;
        } catch (e) {
            console.error('XtoB: Crosspost failed', e);
            notify('Bluesky Error', e.message || String(e));
            return false;
        }
    }

    // ========== MODES ==========
    
function setupAutoMode() {
    if (config.mode !== 'auto') return;

    const TWEET_SELECTOR = 'article';
    // 2026-12 X UI ("XDS"): no data-testid on the composer. The nav Post
    // button has id="sidebar-compose-post"; the dialog's submit button is
    // the primary (bg-btn-primary) button inside [role="dialog"].
    // Legacy data-testid selectors are kept as fallbacks.
    const POST_BUTTON_SELECTOR =
        '#sidebar-compose-post, ' +
        '[role="dialog"] button[class*="bg-btn-primary"], ' +
        '[data-testid="tweetButton"], [data-testid="tweetButtonInline"]';

    // X uses these states when the signed-in account has already
    // reposted or bookmarked a tweet. New UI: each action is wrapped in
    // [data-engagement-action="retweet|bookmark"] and the inner button's
    // aria-pressed flips to "true". Legacy data-testid kept as fallback.
    const ACTIVE_ACTION_SELECTOR =
        '[data-engagement-action="retweet"] button[aria-pressed="true"], ' +
        '[data-engagement-action="bookmark"] button[aria-pressed="true"], ' +
        '[data-testid="unretweet"], [data-testid="removeBookmark"]';

    const handledPostButtons = new WeakSet();

    // One automatic attempt per tweet per page load.
    // Failed attempts remain eligible after a reload.
    const attemptedThisVisit = new Set();
    const queuedIds = new Set();
    const queue = [];

    let processing = false;
    let scanTimer = null;

    function hasActiveRepostOrBookmark(tweet) {
        return !!tweet.querySelector(ACTIVE_ACTION_SELECTOR);
    }

    function handleTweetButton(btn) {
        if (handledPostButtons.has(btn)) return;
        handledPostButtons.add(btn);

        btn.addEventListener('click', () => {
            if (config.mode !== 'auto') return;

            // Capture before X clears/removes the composer.
            const scope = btn.closest('[role="dialog"]') || document;
            const textarea = scope.querySelector(
                'textarea, [contenteditable="true"], ' +
                '[data-testid="tweetTextarea_0"], ' +
                '[data-testid="tweetTextarea"]'
            );

            const text =
                textarea?.value?.trim() ||
                textarea?.innerText?.trim() ||
                '';

            if (!text) return;

            // Retains the existing text-only new-post behavior.
            setTimeout(() => {
                if (config.mode !== 'auto') return;

                crosspostToBluesky(text, true).catch(error => {
                    console.error('XtoB: New-post crosspost failed', error);
                });
            }, 350);
        }, true);
    }

    function enqueueTweet(tweet) {
        if (config.mode !== 'auto') return;
        if (!hasActiveRepostOrBookmark(tweet)) return;

        const statusId = getTweetStatusId(tweet);
        if (!statusId) return;

        if (
            isTweetCrossposted(tweet) ||
            attemptedThisVisit.has(statusId) ||
            queuedIds.has(statusId)
        ) {
            return;
        }

        queuedIds.add(statusId);

        queue.push({
            statusId,
            element: tweet,

            // Preserve a DOM fallback if X removes or recycles this
            // timeline article while earlier items are processing.
            snapshot: tweet.cloneNode(true)
        });

        void processQueue();
    }

    async function processQueue() {
        if (processing || config.mode !== 'auto') return;
        processing = true;

        try {
            while (queue.length && config.mode === 'auto') {
                const item = queue.shift();

                try {
                    if (repostedTweets[`status:${item.statusId}`]) {
                        continue;
                    }

                    const stillSameTweet =
                        item.element.isConnected &&
                        getTweetStatusId(item.element) === item.statusId;

                    // If the tweet is still rendered and the user undid
                    // both actions before processing, skip it.
                    if (
                        stillSameTweet &&
                        !hasActiveRepostOrBookmark(item.element)
                    ) {
                        continue;
                    }

                    if (attemptedThisVisit.has(item.statusId)) continue;
                    attemptedThisVisit.add(item.statusId);

                    console.log(
                        'XtoB: Detected reposted/bookmarked tweet:',
                        item.statusId
                    );

                    await crosspostToBluesky(item.snapshot, false);

                    // Avoid firing off a burst of requests.
                    await new Promise(resolve => setTimeout(resolve, 1000));
                } catch (error) {
                    console.error(
                        'XtoB: Automatic crosspost failed:',
                        item.statusId,
                        error
                    );
                } finally {
                    queuedIds.delete(item.statusId);
                }
            }
        } finally {
            processing = false;
        }
    }

    function scanPage() {
        scanTimer = null;
        if (config.mode !== 'auto') return;

        document.querySelectorAll(POST_BUTTON_SELECTOR)
            .forEach(handleTweetButton);

        document.querySelectorAll(TWEET_SELECTOR)
            .forEach(enqueueTweet);
    }

    function scheduleScan() {
        // Throttle instead of resetting the timer continuously while
        // the timeline is loading or scrolling.
        if (scanTimer !== null) return;
        scanTimer = setTimeout(scanPage, 400);
    }

    const observer = new MutationObserver(scheduleScan);

    observer.observe(document.body, {
        childList: true,
        subtree: true,

        // Detect retweet -> unretweet and bookmark -> removeBookmark
        // even when X updates an existing button in place.
        // aria-pressed is the new-UI state flag on the engagement buttons.
        attributes: true,
        attributeFilter: ['data-testid', 'aria-pressed', 'href']
    });

    // Check again when returning to the tab. This scans the currently
    // rendered state; it does not force X to refresh server data.
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) scheduleScan();
    });

    window.addEventListener('focus', scheduleScan);

    scanPage();
}
function setupButtonMode() {
        const style = document.createElement('style');
        style.textContent = `
            .xtob-btn {
                display: inline-flex; align-items: center; justify-content: center;
                cursor: pointer; background: transparent; border: none;
                border-radius: 9999px; padding: 4px; font-size: 18px; min-width: 32px;
                transition: all 0.2s ease; color: inherit;
            }
            .xtob-btn:hover { background: rgba(29,155,240,0.1); transform: scale(1.05); }
            .xtob-btn.posted { opacity: 0.6; cursor: default; }
            .xtob-btn.posted:hover { background: transparent; transform: none; }
        `;
        document.head.appendChild(style);

        function addButtons() {
            document.querySelectorAll('article').forEach(tweet => {
                if (tweet.querySelector('.xtob-btn')) return;
                const statusId = getTweetStatusId(tweet);
                const link = statusId ? `https://x.com/i/web/status/${statusId}` : getMainStatusLink(tweet);
                if (!link) return;
                const isPosted = () => !!(repostedTweets[link] ||
                    (statusId && repostedTweets[`status:${statusId}`]));

                const shareBtn = tweet.querySelector(
                    '[data-engagement-action="share"], ' +
                    '[aria-label*="Share"], [data-testid="share"]');
                if (!shareBtn) return;

                const btn = document.createElement('div');
                btn.className = 'xtob-btn' + (isPosted() ? ' posted' : '');
                btn.innerHTML = isPosted() ? '✓' : '🦋';
                btn.title = isPosted() ? 'Already posted to Bluesky' : 'Post to Bluesky';
                btn.onclick = async (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    if (isPosted()) return;
                    btn.textContent = '…';
                    const success = await crosspostToBlueskyInternal(tweet, false);
                    btn.innerHTML = success ? '✓' : '🦋';
                    if (success) btn.classList.add('posted');
                };

                const wrapper = document.createElement('div');
                wrapper.style.cssText = 'display:inline-flex;align-items:center;margin-left:4px;';
                wrapper.appendChild(btn);
                shareBtn.parentElement?.insertAdjacentElement('afterend', wrapper);
            });
        }

        setTimeout(addButtons, 1200);
        new MutationObserver(() => {
            clearTimeout(window._xtobAdd);
            window._xtobAdd = setTimeout(addButtons, 400);
        }).observe(document.body, { childList: true, subtree: true });
    }

    // ========== CONFIG UI ==========
    function createConfigUI() {
        const btn = document.createElement('button');
        btn.innerHTML = '⚙️ XtoB';
        btn.style.cssText = `
            position: fixed; bottom: 20px; right: 20px; z-index: 9999;
            padding: 8px 14px; background: #1da1f2; color: white;
            border: none; border-radius: 20px; cursor: pointer;
            font-size: 14px; box-shadow: 0 2px 8px rgba(0,0,0,0.25);
        `;
        btn.onclick = showConfigModal;
        document.body.appendChild(btn);
    }

    function showConfigModal() {
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed; inset: 0; background: rgba(0,0,0,0.7); z-index: 10000;
            display: flex; justify-content: center; align-items: center;
        `;
        modal.innerHTML = `
            <div style="background:#fff;padding:24px;border-radius:12px;max-width:480px;width:92%;color:#111;font-family:system-ui,sans-serif;">
                <h2 style="margin:0 0 16px;">XtoB Settings v1.10</h2>
                <div style="margin-bottom:12px;">
                    <label><input type="radio" name="mode" value="auto" ${config.mode === 'auto' ? 'checked' : ''}> <b>Auto</b> – new posts + detected reposts/bookmarks</label>
                </div>
                <div style="margin-bottom:16px;">
                    <label><input type="radio" name="mode" value="button" ${config.mode === 'button' ? 'checked' : ''}> <b>Button</b> – only via 🦋 (recommended)</label>
                </div>
                <div style="margin-bottom:10px;">
                    <label>Handle<br><input type="text" id="handleInput" value="${config.blueskyHandle || ''}" placeholder="user.bsky.social" style="width:100%;padding:6px;box-sizing:border-box;"></label>
                </div>
                <div style="margin-bottom:10px;">
                    <label>App Password<br><input type="password" id="passwordInput" value="" placeholder="Leave blank to keep current" style="width:100%;padding:6px;box-sizing:border-box;"></label>
                    <div style="font-size:12px;color:#666;margin-top:4px;">Create at bsky.app → Settings → App Passwords</div>
                </div>
                <div style="margin-bottom:10px;">
                    <label><input type="checkbox" id="includeAuthor" ${config.includeAuthor ? 'checked' : ''}> Include @author on reposts</label>
                </div>
                <div style="margin-bottom:10px;">
                    <label><input type="checkbox" id="includeLink" ${config.includeOriginalLink ? 'checked' : ''}> Include original link</label>
                </div>
                <div style="margin-bottom:16px;">
                    <label>Max images <input type="number" id="maxImages" value="${config.maxImages}" min="1" max="4" style="width:50px;"></label>
                </div>
                <div style="text-align:right;">
                    <button id="saveBtn" style="padding:8px 16px;background:#1da1f2;color:#fff;border:none;border-radius:6px;cursor:pointer;">Save</button>
                    <button id="cancelBtn" style="padding:8px 16px;margin-left:8px;background:#ddd;border:none;border-radius:6px;cursor:pointer;">Cancel</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        modal.querySelector('#saveBtn').onclick = () => {
            config.mode = modal.querySelector('input[name="mode"]:checked').value;
            config.blueskyHandle = modal.querySelector('#handleInput').value.trim();
            const newPass = modal.querySelector('#passwordInput').value;
            if (newPass) config.blueskyAppPassword = newPass;
            config.includeAuthor = modal.querySelector('#includeAuthor').checked;
            config.includeOriginalLink = modal.querySelector('#includeLink').checked;
            config.maxImages = Math.min(4, Math.max(1, parseInt(modal.querySelector('#maxImages').value) || 4));

            GM_setValue('xToBConfig', config);
            if (config.blueskyHandle) GM_setValue('blueskyHandle', config.blueskyHandle);
            if (newPass) GM_setValue('blueskyPassword', newPass);
            GM_setValue('blueskySession', null);

            modal.remove();
            notify('XtoB', 'Settings saved – reloading…');
            setTimeout(() => location.reload(), 1200);
        };
        modal.querySelector('#cancelBtn').onclick = () => modal.remove();
        modal.onclick = (e) => { if (e.target === modal) modal.remove(); };
    }

    // ========== INIT ==========
    console.log('XtoB v1.10.0 loading… mode =', config.mode);
    createConfigUI();
    if (config.mode === 'button') {
        setupButtonMode();
    } else {
        setupAutoMode();
    }
    console.log('XtoB v1.10.0 ready');
})();
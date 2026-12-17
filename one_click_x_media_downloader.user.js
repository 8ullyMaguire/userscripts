// ==UserScript==
// @name               X/Twitter メディア一括ダウンローダー（iPhone/Android 対応)
// @name:en            One-Click X/Twitter Media Downloader (Android/iPhone support)
// @name:zh-CN         X/Twitter 媒体批量下载器 (支持 iPhone/Android)
// @name:zh-TW         X/Twitter 媒體批量下載器 (支援 iPhone/Android)
// @namespace          https://greasyfork.org/users/1441951
// @version            1.6.0
// @author             Azuki
// @description        X/Twitterの画像や動画、GIFをワンクリックでダウンロードして、デフォルトの設定ではユーザーIDとポストIDで保存します。ダウンロードされるファイルの名前は任意に変更できます。iPhone/Androidでもzipを利用することで添付されたメディアをワンクリックでダウンロードすることができます。また、ダウンロード履歴をブックマークと同期します。さらに、オプションでX/Twitterのブックマーク機能を利用することでダウンロード履歴のオンライン同期が可能です。
// @description:en     Download images, videos, and GIFs from X/Twitter with one click, and save them with user ID and post ID in default settings. You can customize the filenames of downloaded files. On Android/iPhone, all attached media can be downloaded at once via a ZIP archive. Download history is synced with bookmarks. Additionally, you can optionally synchronize your download history online using the X/Twitter bookmark feature.
// @description:zh-CN  一键下载 X/Twitter 的图片、视频和 GIF，默认设置下以用户 ID 和帖子 ID 保存。您可以自定义下载文件的文件名。在 iPhone/Android 上，通过使用 ZIP 文件，您还可以一键下载附加的媒体。下载历史记录与书签同步。此外，可以选择利用 X/Twitter 的书签功能来实现在线同步下载历史记录。
// @description:zh-TW  一鍵下載 X/Twitter 的圖片、影片和 GIF，預設設定下以使用者 ID 和貼文 ID 儲存。您可以自訂檔案的檔案名稱。在 iPhone/Android 上，透過使用 ZIP 檔案，您還可以一鍵下載附加的媒體。下載歷史記錄與書籤同步。此外，可以選擇利用 X/Twitter 的書籤功能來實現在線同步下載歷史記錄。
// @license            MIT
// @icon               https://www.google.com/s2/favicons?sz=64&domain=twitter.com
// @homepage           https://x.com/Azuki_0147
// @match              https://twitter.com/*
// @match              https://x.com/*
// @require            https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.min.js
// @require            https://cdn.jsdelivr.net/npm/dayjs@1.11.13/dayjs.min.js
// @require            https://cdn.jsdelivr.net/npm/dayjs@1.11.13/plugin/utc.js
// @connect            twitter.com
// @connect            x.com
// @connect            pbs.twimg.com
// @connect            video.twimg.com
// @grant              GM_xmlhttpRequest
// @downloadURL https://update.greasyfork.org/scripts/528890/XTwitter%20%E3%83%A1%E3%83%87%E3%82%A3%E3%82%A2%E4%B8%80%E6%8B%AC%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%80%E3%83%BC%EF%BC%88iPhoneAndroid%20%E5%AF%BE%E5%BF%9C%29.user.js
// @updateURL https://update.greasyfork.org/scripts/528890/XTwitter%20%E3%83%A1%E3%83%87%E3%82%A3%E3%82%A2%E4%B8%80%E6%8B%AC%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%80%E3%83%BC%EF%BC%88iPhoneAndroid%20%E5%AF%BE%E5%BF%9C%29.meta.js
// ==/UserScript==

(function() {
    "use strict";
    var DB_NAME = "DownloadHistoryDB";
    var STORE_NAME = "downloadedPosts";
    var dbPromise = null;
    var downloadedPostsCache = new Set();
    var openDB = () => {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, 1);
            request.onupgradeneeded = function(event) {
                const db = request.result;
                if (!db.objectStoreNames.contains("downloadedPosts")) db.createObjectStore(STORE_NAME, { keyPath: "postId" });
            };
            request.onsuccess = function() {
                resolve(request.result);
            };
            request.onerror = function() {
                reject(request.error);
            };
        });
        return dbPromise;
    };
    var loadDownloadedPostsCache = () => {
        getDownloadedPostIdsIndexedDB().then((ids) => {
            downloadedPostsCache = new Set(ids);
        }).catch((err) => console.error("IndexedDB 読み込みエラー:", err));
    };
    var getDownloadedPostIdsIndexedDB = () => {
        return openDB().then((db) => {
            return new Promise((resolve, reject) => {
                const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).getAllKeys();
                request.onsuccess = function() {
                    resolve(request.result);
                };
                request.onerror = function() {
                    reject(request.error);
                };
            });
        });
    };
    var markPostAsDownloadedIndexedDB = (postId) => {
        return openDB().then((db) => {
            return new Promise((resolve, reject) => {
                const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put({ postId });
                request.onsuccess = function() {
                    downloadedPostsCache.add(postId);
                    resolve();
                };
                request.onerror = function() {
                    reject(request.error);
                };
            });
        });
    };
    var ownElements = (article, selector) => Array.from(article.querySelectorAll(selector)).filter((el) => el.closest("article") === article);
    var imageSources = (img) => [
        img.currentSrc,
        img.getAttribute("src") || "",
        ...(img.getAttribute("srcset") || "").split(",").map((part) => part.trim().split(/\s+/)[0])
    ];
    var getImageURL = (img) => imageSources(img).find((url) => /^https:\/\/pbs\.twimg\.com\/media\/[^/?#]+/i.test(url)) || null;
    var getVideoThumbnail = (media) => (media instanceof HTMLVideoElement ? [media.poster] : imageSources(media)).find((url) => /^https:\/\/pbs\.twimg\.com\/(?:ext_tw_video_thumb|amplify_(?:tw_)?video_thumb|tweet_video_thumb)\/[^/?#]+/i.test(url)) || "";
    var getGifSource = (media) => {
        if (!(media instanceof HTMLVideoElement)) return "";
        return [
            media.currentSrc,
            media.src,
            ...Array.from(media.querySelectorAll("source[src]"), (source) => source.src)
        ].find((url) => /^https:\/\/video\.twimg\.com\/tweet_video\/[^?#]+\.mp4(?:[?#]|$)/i.test(url)) || "";
    };
    var getXwebShareButton = (article) => {
        const share = ownElements(article, "button[data-engagement-action=\"share\"], [data-engagement-action=\"share\"] button")[0];
        if (share) return share;
        return ownElements(article, "use[href=\"#icon-share-ios\"]")[0]?.closest("button") || null;
    };
    var getCurrentLanguage = () => document.documentElement.lang || "en";
    var getMainTweetUrl = (cell) => {
        if (cell.matches("article:not([data-testid=\"tweet\"])")) {
            const links = ownElements(cell, "a[href*=\"/status/\"]").filter((link) => /^https?:\/\/(?:x|twitter)\.com\/[^/]+\/status\/\d+(?:[/?#]|$)/.test(link.href));
            const permalink = links.find((link) => link.querySelector("time") || link.hasAttribute("data-base-ui-tooltip-trigger"));
            if (permalink) return permalink.href;
            const parent = cell.parentElement;
            if (parent?.matches("div[role=\"article\"][data-href]")) {
                const path = parent.getAttribute("data-href") || "";
                const match = path.match(/^\/(\w+)\/status\/\d+$/);
                const profile = ownElements(cell, "a[href]").find((link) => link.querySelector("[dir=\"auto\"]"));
                if (match && profile?.origin === location.origin && profile.pathname.toLowerCase() === "/" + match[1].toLowerCase()) return location.origin + path;
            }
            return links[0]?.href || "";
        }
        let timeEl = cell.querySelector("article[data-testid=\"tweet\"] a[href*=\"/status/\"][role=\"link\"] time");
        if (timeEl && timeEl.parentElement) return timeEl.parentElement.href;
        return cell.querySelector("article[data-testid=\"tweet\"] a[href*=\"/status/\"]")?.href || "";
    };
    var getValidMediaElements = (cell) => {
        let validImages = [], validVideos = [], validGifs = [];
        if (cell.matches("article:not([data-testid=\"tweet\"])")) {
            const seen = new Set();
            for (const media of ownElements(cell, "video, img")) {
                const linkContainer = media.closest("div[tabindex='0'][role='link']");
                if (linkContainer && cell.contains(linkContainer)) continue;
                const link = media.closest("a[href]");
                if (link && cell.contains(link) && !["x.com", "twitter.com"].includes(link.hostname)) continue;
                const thumbnail = getVideoThumbnail(media);
                if (thumbnail.includes("/tweet_video_thumb/") || getGifSource(media)) {
                    validGifs.push(media);
                    continue;
                }
                if (thumbnail || media instanceof HTMLVideoElement) {
                    validVideos.push(media);
                    continue;
                }
                const url = getImageURL(media);
                if (!url) continue;
                const player = media.closest("[data-testid='videoPlayer']");
                if (player && cell.contains(player) || link && cell.contains(link) && /\/status\/\d+\/video\/\d+\/?$/.test(link.pathname)) {
                    validVideos.push(media);
                    continue;
                }
                const preview = media.closest("[data-testid='previewInterstitial']");
                if (preview && cell.contains(preview)) continue;
                const frame = media.parentElement;
                if (!(link && cell.contains(link) && /\/status\/\d+\/photo\/\d+\/?$/.test(link.pathname)) && frame && frame !== cell && frame.querySelector(":scope > video")) continue;
                const id = new URL(url).pathname.replace(/\.(?:jpe?g|png|webp|gif)$/i, "");
                if (seen.has(id)) continue;
                seen.add(id);
                validImages.push(media);
            }
            return {
                images: validImages,
                videos: validVideos,
                gifs: validGifs
            };
        }
        validImages = Array.from(cell.querySelectorAll("img[src^='https://pbs.twimg.com/media/']")).filter((img) => !img.closest("div[tabindex='0'][role='link']") && !img.closest("div[data-testid='previewInterstitial']") && !img.closest("div[data-testid='videoPlayer']"));
        Array.from(cell.querySelectorAll("video")).forEach((video) => {
            if (video.closest("div[tabindex='0'][role='link']")) return;
            if (!video.closest("div[data-testid='videoPlayer']")) return;
            if (video.src?.startsWith("https://video.twimg.com/tweet_video")) validGifs.push(video);
            else if (video.poster?.includes("/ext_tw_video_thumb/") || video.poster?.includes("/amplify_tw_video_thumb/") || video.poster?.includes("/amplify_video_thumb/") || video.poster?.includes("/media/")) validVideos.push(video);
        });
        Array.from(cell.querySelectorAll("img[src]")).forEach((img) => {
            if (img.closest("div[tabindex='0'][role='link']")) return;
            if (!img.closest("div[data-testid='previewInterstitial']") && !img.closest("div[data-testid='videoPlayer']")) return;
            if (img.src.startsWith("https://pbs.twimg.com/tweet_video_thumb/")) validGifs.push(img);
            else if (img.src.includes("/ext_tw_video_thumb/") || img.src.includes("/amplify_tw_video_thumb/") || img.src.includes("/amplify_video_thumb/") || img.src.includes("/media/")) validVideos.push(img);
        });
        return {
            images: validImages,
            videos: validVideos,
            gifs: validGifs
        };
    };
    var getTweetFilenameElements = (url, cell) => {
        const match = url.match(/^https?:\/\/(?:twitter\.com|x\.com)\/([^\/]+)\/status\/(\d+)/);
        if (!match) return null;
        if (cell.matches("article:not([data-testid=\"tweet\"])")) {
            const [, userId, postId] = match;
            const name = ownElements(cell, "a[href]").find((link) => link.pathname.toLowerCase() === "/" + userId.toLowerCase() && link.querySelector("[dir=\"auto\"]"))?.querySelector("[dir=\"auto\"]")?.cloneNode(true);
            name?.querySelectorAll("img[alt]").forEach((img) => img.replaceWith(img.getAttribute("alt")));
            const postTime = ownElements(cell, "a[href*=\"/status/\"] time[datetime]").find((el) => el.closest("a")?.pathname.endsWith("/status/" + postId))?.dateTime || (postId.length >= 15 && postId.length <= 20 ? new Date(Number(BigInt(postId) >> 22n) + 1288834974657).toISOString() : "unknown");
            return {
                userId,
                postId,
                userName: name?.textContent.trim() || "unknown",
                postTime
            };
        }
        const userNameContainer = cell.querySelector("div[data-testid='User-Name'] div[dir='ltr'] span");
        const postTimeElement = cell.querySelector("article[data-testid='tweet'] a[href*='/status/'][role='link'] time");
        let userName = "unknown";
        if (userNameContainer) {
            userName = "";
            userNameContainer.querySelectorAll("*").forEach((el) => {
                userName += el.nodeName === "IMG" ? el.alt : el.nodeName === "SPAN" ? el.textContent : "";
            });
            userName = userName.trim();
        }
        return {
            userId: match[1],
            userName: userName || "unknown",
            postId: match[2],
            postTime: postTimeElement?.getAttribute("datetime") || "unknown"
        };
    };
    var enableDownloadHistorySync;
    var filenameFormat;
    var postTimeFormat;
    var downloadMode;
    var initializeSettings = () => {
        localStorage.removeItem("twitterInternalApiInfo");
        localStorage.removeItem("twitterApiInfoLastUpdateDate");
        enableDownloadHistorySync = localStorage.getItem("twdl_enableSync") === "true";
        filenameFormat = (localStorage.getItem("twdl_filenameFormat") || "{userId}-{postId}-{mediaType}{index}").replace(/\.?{ext}$/, "");
        postTimeFormat = localStorage.getItem("twdl_postTimeFormat") || "YYYYMMDD_HHmmss";
        downloadMode = localStorage.getItem("twdl_downloadMode") || "blob";
    };
    var setEnableDownloadHistorySync = (value) => {
        enableDownloadHistorySync = value;
    };
    var setFilenameFormat = (value) => {
        filenameFormat = value;
    };
    var setPostTimeFormat = (value) => {
        postTimeFormat = value;
    };
    var setDownloadMode = (value) => {
        downloadMode = value;
    };
    var settingsLabel = () => getCurrentLanguage() === "ja" ? "メディアダウンローダー設定" : "Media Downloader Settings";
    var openSettingsModal = () => {
        if (document.getElementById("twdl-settings-modal")) return;
        const modal = document.createElement("div");
        modal.id = "twdl-settings-modal";
        const lang = getCurrentLanguage();
        modal.innerHTML = `
            <div id="twdl-settings-content">
                <div class="twdl-modal-header">
                    <span>${settingsLabel()}</span>
                    <div class="twdl-close-btn">&times;</div>
                </div>

                <div style="margin-bottom: 20px;">
                    <label style="display: flex; align-items: center; cursor: pointer; font-size: 15px;">
                        <input type="checkbox" id="twdl-sync-checkbox" ${enableDownloadHistorySync ? "checked" : ""} style="margin: 0 12px 0 0; width: 18px; height: 18px;">
                        <span>${lang === "ja" ? "ブックマークを利用した履歴の同期を有効にする" : "Enable online history sync using bookmarks"}</span>
                    </label>
                </div>

                <div style="margin-bottom: 20px;">
                    <label style="display: flex; align-items: center; cursor: pointer; font-size: 15px;">
                        <input type="checkbox" id="twdl-downloadmode-checkbox" ${downloadMode === "dataurl" ? "checked" : ""} style="margin: 0 12px 0 0; width: 18px; height: 18px;">
                        <span>${lang === "ja" ? "iOSでData URL形式のダウンロードを強制する（旧仕様）" : "Force Data URL download on iOS (Legacy)"}</span>
                    </label>
                </div>

                <div style="margin-bottom: 20px;">
                    <label style="font-size: 15px; font-weight: bold;">
                        ${lang === "ja" ? "日時のフォーマット (dayjs形式)" : "Date/Time Format (dayjs)"}
                    </label>
                    <input type="text" id="twdl-posttime-input" class="twdl-input-field" value="${postTimeFormat}">
                    <div style="font-size: 12px; color: #536471; margin-top: 6px; line-height: 1.4;">
                        ${lang === "ja" ? "例: YYYYMMDD_HHmmss" : "Ex: YYYYMMDD_HHmmss"}
                    </div>
                </div>

                <div style="margin-bottom: 24px;">
                    <label style="font-size: 15px; font-weight: bold;">
                        ${lang === "ja" ? "ファイル名のフォーマット" : "Filename Format"}
                    </label>
                    <div style="display: flex; align-items: center; margin-top: 8px;">
                        <input type="text" id="twdl-filename-input" class="twdl-input-field" style="margin-top: 0; flex: 1;" value="${filenameFormat}">
                        <span style="margin-left: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important; color: #536471;">.ext</span>
                    </div>
                    <div style="font-size: 12px; color: #536471; margin-top: 6px; line-height: 1.4;">
                        ${lang === "ja" ? "変数: {userId}, {userName}, {postId}, {postTime}, {mediaType}, {index}" : "Variables: {userId}, {userName}, {postId}, {postTime}, {mediaType}, {index}"}
                    </div>
                </div>

                <div style="display: flex; flex-direction: column; gap: 12px;">
                    <button id="twdl-export-btn" style="padding: 12px; background: #1DA1F2; color: white; border: none; border-radius: 9999px; font-size: 15px; font-weight: bold; cursor: pointer; transition: 0.2s; font-family: inherit;">
                        ${lang === "ja" ? "履歴データをエクスポート" : "Export History Data"}
                    </button>
                    <button id="twdl-import-btn" style="padding: 12px; background: transparent; border: 1px solid #1DA1F2; color: #1DA1F2; border-radius: 9999px; font-size: 15px; font-weight: bold; cursor: pointer; transition: 0.2s; font-family: inherit;">
                        ${lang === "ja" ? "履歴データをインポート" : "Import History Data"}
                    </button>
                    <input type="file" id="twdl-file-input" accept=".json" style="display: none;">
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector(".twdl-close-btn").addEventListener("click", () => modal.remove());
        modal.addEventListener("click", (e) => {
            if (e.target === modal) modal.remove();
        });
        modal.querySelector("#twdl-sync-checkbox").addEventListener("change", (e) => {
            setEnableDownloadHistorySync(e.target.checked);
            localStorage.setItem("twdl_enableSync", String(enableDownloadHistorySync));
        });
        modal.querySelector("#twdl-downloadmode-checkbox").addEventListener("change", (e) => {
            setDownloadMode(e.target.checked ? "dataurl" : "blob");
            localStorage.setItem("twdl_downloadMode", downloadMode);
        });
        modal.querySelector("#twdl-posttime-input").addEventListener("input", (e) => {
            setPostTimeFormat(e.target.value);
            localStorage.setItem("twdl_postTimeFormat", postTimeFormat);
        });
        modal.querySelector("#twdl-filename-input").addEventListener("input", (e) => {
            setFilenameFormat(e.target.value);
            localStorage.setItem("twdl_filenameFormat", filenameFormat);
        });
        modal.querySelector("#twdl-export-btn").addEventListener("click", async () => {
            try {
                const ids = await getDownloadedPostIdsIndexedDB();
                const blob = new Blob([JSON.stringify(ids)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `twdl_history_${dayjs().format("YYYYMMDD_HHmmss")}.json`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            } catch (err) {
                console.error("Export Error:", err);
                alert(lang === "ja" ? "エクスポートに失敗しました" : "Export failed");
            }
        });
        const fileInput = modal.querySelector("#twdl-file-input");
        modal.querySelector("#twdl-import-btn").addEventListener("click", () => {
            fileInput.click();
        });
        fileInput.addEventListener("change", (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async (event) => {
                try {
                    const importedIds = JSON.parse(event.target.result);
                    if (!Array.isArray(importedIds)) throw new Error("Invalid JSON format");
                    const transaction = (await openDB()).transaction(STORE_NAME, "readwrite");
                    const store = transaction.objectStore(STORE_NAME);
                    let addedCount = 0;
                    importedIds.forEach((id) => {
                        if (!downloadedPostsCache.has(id)) {
                            store.put({ postId: id });
                            downloadedPostsCache.add(id);
                            addedCount++;
                        }
                    });
                    transaction.oncomplete = () => {
                        alert(lang === "ja" ? `インポート完了: 新たに ${addedCount} 件の履歴を追加しました` : `Import Complete: Added ${addedCount} new records`);
                        fileInput.value = "";
                    };
                } catch (err) {
                    console.error("Import Error:", err);
                    alert(lang === "ja" ? "インポート失敗: 正しいJSONファイルを選択してください" : "Import Failed: Please select a valid JSON file");
                }
            };
            reader.readAsText(file);
        });
    };
    var injectSettingsMenu = () => {
        if (!window.location.pathname.startsWith("/settings")) return;
        if (document.querySelector("a[data-testid=\"twdlSettingsLink\"]")) return;
        const helpCenterLink = document.querySelector("a[data-testid=\"helpCenterLink\"]");
        let templateLink = helpCenterLink;
        if (!templateLink) {
            const lists = document.querySelectorAll("[role=\"dialog\"] ul[role=\"list\"]");
            for (const list of lists) {
                if (!list.querySelector(":scope > li > a[href=\"/settings/security_and_account_access\"]")) continue;
                if (!list.querySelector(":scope > li > a[href=\"/settings/notifications\"]")) continue;
                if (!list.querySelector(":scope > li > a[href=\"/settings/privacy_and_safety\"]")) continue;
                const accessibility = list.querySelector(":scope > li > a[href=\"/settings/accessibility\"]");
                if (accessibility?.getClientRects().length) {
                    templateLink = accessibility;
                    break;
                }
            }
        }
        if (!templateLink) return;
        const settingsLink = templateLink.cloneNode(true);
        settingsLink.setAttribute("data-testid", "twdlSettingsLink");
        settingsLink.href = "#";
        if (helpCenterLink) {
            const textSpan = settingsLink.querySelector("span");
            if (textSpan) textSpan.textContent = settingsLabel();
        } else {
            settingsLink.classList.remove("active");
            settingsLink.removeAttribute("data-status");
            for (const attribute of [
                "id",
                "target",
                "rel",
                "aria-current",
                "aria-label"
            ]) settingsLink.removeAttribute(attribute);
            const text = document.createTreeWalker(settingsLink, NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.textContent?.trim() && !node.parentElement?.closest("svg, [aria-hidden=\"true\"]") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT }).nextNode();
            if (text) text.textContent = settingsLabel();
            else settingsLink.append(settingsLabel());
        }
        const svgIcon = settingsLink.querySelector("svg");
        if (svgIcon) svgIcon.innerHTML = `<g><path d="M19.14,12.94c0.04-0.3,0.06-0.61,0.06-0.94c0-0.32-0.02-0.64-0.06-0.94l2.03-1.58c0.18-0.14,0.23-0.41,0.12-0.61 l-1.92-3.32c-0.12-0.22-0.37-0.29-0.59-0.22l-2.39,0.96c-0.5-0.38-1.03-0.7-1.62-0.94L14.4,2.81c-0.04-0.24-0.24-0.41-0.48-0.41 h-3.84c-0.24,0-0.43,0.17-0.47,0.41L9.25,5.35C8.66,5.59,8.12,5.92,7.63,6.29L5.24,5.33c-0.22-0.08-0.47,0-0.59,0.22L2.73,8.87 C2.62,9.08,2.66,9.34,2.86,9.48l2.03,1.58C4.84,11.36,4.8,11.69,4.8,12s0.02,0.64,0.06,0.94l-2.03,1.58 c-0.18,0.14-0.23,0.41-0.12,0.61l1.92,3.32c0.12,0.22,0.37,0.29,0.59,0.22l2.39-0.96c0.5,0.38,1.03,0.7,1.62,0.94l0.36,2.54 c0.05,0.24,0.24,0.41,0.48,0.41h3.84c0.24,0,0.43-0.17,0.47-0.41l0.36-2.54c0.59-0.24,1.13-0.56,1.62-0.94l2.39,0.96 c0.22,0.08,0.47,0,0.59-0.22l1.92-3.32c0.12-0.22,0.07-0.49-0.12-0.61L19.14,12.94z M12,15.6c-1.93,0-3.5-1.57-3.5-3.5 s1.57-3.5,3.5-3.5s3.5,1.57,3.5,3.5S13.93,15.6,12,15.6z" fill="currentColor"></path></g>`;
        settingsLink.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            openSettingsModal();
        });
        if (helpCenterLink) {
            const wrapper = document.createElement("div");
            wrapper.className = "css-175oi2r";
            wrapper.setAttribute("data-testid", "activeRoute");
            wrapper.append(settingsLink);
            helpCenterLink.before(wrapper);
        } else if (templateLink.parentElement?.matches("li")) {
            const row = document.createElement("li");
            row.className = templateLink.parentElement.className;
            row.append(settingsLink);
            templateLink.parentElement.before(row);
        }
    };
    var gmFetch = (infoOrUrl, options = {}) => new Promise((resolve, reject) => {
        const info = typeof infoOrUrl === "string" ? { url: infoOrUrl } : { ...infoOrUrl };
        info.method = options.method || info.method || "GET";
        info.headers = options.headers || info.headers || {};
        if (options.body) info.data = options.body;
        info.responseType = options.responseType;
        info.onload = (res) => {
            resolve({
                ok: res.status >= 200 && res.status < 300,
                status: res.status,
                response: res.response,
                json: () => Promise.resolve(res.response),
                text: () => Promise.resolve(typeof res.response === "string" ? res.response : JSON.stringify(res.response)),
                blob: () => {
                    if (res.response instanceof Blob) return Promise.resolve(res.response);
                    return Promise.resolve(new Blob([res.response]));
                }
            });
        };
        info.onerror = (error) => {
            console.error("GM_xmlhttpRequest error:", error);
            reject(new Error(`GM_xmlhttpRequest failed: status=${error.status}, statusText=${error.statusText || "N/A"}`));
        };
        info.onabort = () => reject(new Error("GM_xmlhttpRequest aborted"));
        info.ontimeout = () => reject(new Error("GM_xmlhttpRequest timed out"));
        GM_xmlhttpRequest(info);
    });
    function flags(value) {
        return Object.fromEntries(Object.entries(value || {}).filter(([key, flag]) => /^\w+$/.test(key) && typeof flag === "boolean"));
    }
    function initialFlags() {
        for (const script of document.scripts) {
            const json = script.textContent.match(/__INITIAL_STATE__\s*=\s*([\s\S]+?);\s*window\.__META_DATA__/)?.[1];
            if (!json) continue;
            const config = JSON.parse(json).featureSwitch;
            if (!config) continue;
            const values = {};
            for (const layer of [
                config.defaultConfig,
                config.user?.config,
                config.debug?.config || config.debug,
                config.customOverrides
            ]) for (const [key, entry] of Object.entries(layer || {})) values[key] = entry?.value ?? entry;
            return flags(values);
        }
        return {};
    }
    async function loadScript(url, signal) {
        const res = await fetch(url, {
            credentials: "omit",
            redirect: "error",
            signal
        });
        if (!res.ok) throw new Error("Script unavailable");
        return res.text();
    }
    async function discover(name, signal) {
        const urls = [
            ...Array.from(document.scripts, (s) => s.src),
            ...Array.from(document.querySelectorAll("link[rel=\"modulepreload\"]"), (l) => l.href),
            ...performance.getEntriesByType("resource").map((entry) => entry.name)
        ];
        const main = urls.find((url) => /^https:\/\/abs\.twimg\.com\/responsive-web\/client-web(?:-legacy)?\/main\.[\w-]+\.js$/.test(url));
        if (main) {
            const source = await loadScript(main, signal);
            for (const [, id, operation, features, toggles] of source.matchAll(/queryId:\s*"([\w-]+)",\s*operationName:\s*"(\w+)",\s*operationType:\s*"query",\s*metadata:\s*\{featureSwitches:\s*(\[[^\]]*\]),\s*fieldToggles:\s*(\[[^\]]*\])/g)) {
                if (operation !== name) continue;
                const config = initialFlags();
                if (!Object.keys(config).length) return;
                const names = JSON.parse(features);
                const fields = JSON.parse(toggles);
                return {
                    id,
                    relay: false,
                    features: Object.fromEntries(names.map((key) => [key, config[key] === true])),
                    toggles: name === "TweetResultByRestId" ? Object.fromEntries(fields.map((key) => [key, false])) : void 0
                };
            }
        }
        if (name !== "TweetResultByRestId") return;
        const startup = urls.find((url) => /^https:\/\/abs\.twimg\.com\/x-web\/x-web\/assets\/startup-dynamic-[\w-]+\.js$/.test(url));
        if (!startup) return;
        const chunk = (await loadScript(startup, signal)).match(/tweetResultByRestIdQuery:[^;]{0,240}?import\(["'`]\.\/([\w-]+\.js)["'`]\)/)?.[1];
        if (!chunk) return;
        let query = await loadScript(new URL(chunk, startup).href, signal);
        const target = query.match(/\bas tweetResultByRestIdQuery\s*\}\s*from\s*["']\.\/([\w-]+\.js)["']/)?.[1];
        if (target) query = await loadScript(new URL(target, startup).href, signal);
        const match = query.match(/params:\{id:["`]([\w-]+)["`],metadata:\{\},name:["`]TweetResultByRestId["`][^{}]*providedVariables:\{([^}]+)\}/);
        if (!match) return;
        const names = match[2].match(/__relay_internal__pv__\w+(?=\s*:)/g);
        if (!names?.length) return;
        const features = Object.fromEntries(names.map((key) => [key, false]));
        return {
            id: match[1],
            relay: true,
            features
        };
    }
    var definitions = new Map();
    async function getDefinition(name) {
        if (!definitions.has(name)) {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 3e3);
            definitions.set(name, discover(name, controller.signal).catch(() => void 0).then((result) => {
                if (!result) definitions.delete(name);
                return result;
            }).finally(() => clearTimeout(timeout)));
        }
        return definitions.get(name);
    }
    async function requestOperation(name, parse, variables) {
        const definition = await getDefinition(name);
        if (!definition) throw new Error(`[TMD API] ${name} | API定義を取得できませんでした`);
        const { id, relay, toggles, features } = definition;
        const endpoint = relay ? "https://api.x.com/graphql" : "https://x.com/i/api/graphql";
        const params = new URLSearchParams();
        if (relay) params.set("variables", JSON.stringify({
            restId: variables.tweetId,
            withFocalTweet: true,
            ...features
        }));
        else {
            params.set("variables", JSON.stringify(variables));
            params.set("features", JSON.stringify(features));
            if (toggles && Object.keys(toggles).length) params.set("fieldToggles", JSON.stringify(toggles));
        }
        const res = await gmFetch(`${endpoint}/${id}/${name}?${params}`, {
            headers: createApiHeaders(),
            responseType: "json"
        });
        if (!res.ok) throw new Error(`${name} failed: ${res.status}`);
        return parse(await res.json());
    }
    var getTweetMedia = (response) => {
        const result = response?.data?.tweetResult?.result || response?.data?.tweet_result_by_rest_id?.result;
        if (!result) return;
        const tweet = result.tweet || result;
        const entities = tweet?.extended_entities?.media || tweet?.legacy?.extended_entities?.media || tweet?.media_entities2 || tweet?.legacy?.media_entities2;
        if (Array.isArray(entities)) return entities;
        const card = tweet?.card?.legacy?.binding_values?.find((binding) => binding.key === "unified_card")?.value?.string_value;
        if (!card) return [];
        try {
            const { media_entities } = JSON.parse(card);
            return Object.values(media_entities || {});
        } catch (error) {
            console.error("Error parsing unified_card JSON:", error);
            return [];
        }
    };
    var createApiHeaders = () => {
        const headers = {
            "authorization": "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA",
            "x-csrf-token": getCookie("ct0"),
            "x-twitter-client-language": "en",
            "x-twitter-active-user": "yes",
            "content-type": "application/json"
        };
        const guestToken = getCookie("gt");
        if (guestToken) headers["x-guest-token"] = guestToken;
        else headers["x-twitter-auth-type"] = "OAuth2Session";
        return headers;
    };
    var getCookie = (name) => {
        const cookies = Object.fromEntries(document.cookie.split(";").filter((n) => n.includes("=")).map((n) => n.split("=").map(decodeURIComponent).map((s) => s.trim())));
        return name ? cookies[name] : cookies;
    };
    var getVideoAttachments = async (postId) => {
        return requestOperation("TweetResultByRestId", getTweetMedia, {
            "tweetId": postId,
            "withCommunity": false,
            "includePromotedContent": false,
            "withVoice": false
        });
    };
    var fetchBookmarkSearchTimeline = async (userId, postTime) => {
        return requestOperation("BookmarkSearchTimeline", (data) => data?.data?.search_by_raw_query ? data : void 0, {
            "rawQuery": `from:${userId} since:${dayjs(postTime).utc().format("YYYY-MM-DD_HH:mm:ss_UTC")} until:${dayjs(postTime).utc().add(1, "second").format("YYYY-MM-DD_HH:mm:ss_UTC")}`,
            "count": 20
        });
    };
    var getMediaInfoFromUrl = (url) => {
        if (url.includes("pbs.twimg.com/media/")) return {
            ext: url.match(/format=([a-zA-Z0-9]+)/)?.[1] || url.match(/\.(jpe?g|png|webp|gif)(?=[?#:]|$)/i)?.[1] || "jpg",
            typeLabel: "img"
        };
        else if (url.includes("video.twimg.com/ext_tw_video/") || url.includes("video.twimg.com/tweet_video/") || url.includes("video.twimg.com/amplify_video/")) {
            let ext = "mp4";
            if (!url.includes("video.twimg.com/tweet_video/")) {
                const pathMatch = url.split("?")[0].match(/\.([a-zA-Z0-9]+)$/);
                if (pathMatch) ext = pathMatch[1];
            }
            const typeLabel = url.includes("tweet_video") ? "gif" : "video";
            return {
                ext,
                typeLabel
            };
        }
        return {
            ext: "jpg",
            typeLabel: "img"
        };
    };
    var getGifFile = (thumbnail) => {
        const id = thumbnail.match(/^https:\/\/pbs\.twimg\.com\/tweet_video_thumb\/([A-Za-z0-9_-]+)(?=[.:?#/]|$)/)?.[1];
        return id ? "https://video.twimg.com/tweet_video/" + id + ".mp4" : "";
    };
    var getBestMp4 = (media) => {
        const variants = media.video_info?.variants;
        if (!Array.isArray(variants)) return "";
        return variants.filter((item) => item.content_type === "video/mp4" && item.url).reduce((prev, current) => prev && prev.bitrate > current.bitrate ? prev : current, void 0)?.url || "";
    };
    var getMediaURLs = async (cell, filenameElements) => {
        const media = getValidMediaElements(cell);
        const isXweb = cell.matches("article:not([data-testid=\"tweet\"])");
        const imageURLs = media.images.map((img) => {
            return (isXweb ? getImageURL(img) || img.src : img.src).replace(/([?&])name=[^&#]*/, "$1name=4096x4096");
        });
        const gifURLs = isXweb ? [...new Set(media.gifs.map((gif) => getGifFile(getVideoThumbnail(gif)) || getGifSource(gif)).filter(Boolean))] : media.gifs.map((gif) => getGifFile(gif.src) || gif.src);
        const attachments = media.videos.length ? await getVideoAttachments(filenameElements.postId) : [];
        if (!attachments) return {
            imageURLs: [],
            gifURLs: [],
            videoURLs: []
        };
        return {
            imageURLs,
            gifURLs,
            videoURLs: attachments.filter((item) => item.type === "video").map(getBestMp4).filter(Boolean)
        };
    };
    var status = (btn, css) => {
        btn.classList.remove("download", "loading", "failed", "completed");
        if (css) btn.classList.add(css);
    };
    var isMobile;
    var isAppleMobile;
    var userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
    var initializeEnvironment = () => {
        isMobile = /android|iphone|ipad|mobile/.test(navigator.userAgent.toLowerCase());
        isAppleMobile = /iphone|ipad/.test(navigator.userAgent.toLowerCase());
    };
    var checkBookmarkStatus = async (userId, postId, postTime) => {
        if (!enableDownloadHistorySync) return false;
        try {
            const bookmarkData = await fetchBookmarkSearchTimeline(userId, postTime);
            if (!bookmarkData?.data) {
                console.log("ブックマーク状態の確認に失敗　APIなし");
                return false;
            }
            const instructions = bookmarkData.data.search_by_raw_query.bookmarks_search_timeline.timeline.instructions;
            if (!instructions) return false;
            for (const instruction of instructions) if (instruction.type === "TimelineAddEntries" && instruction.entries) {
                for (const entry of instruction.entries) if (entry.entryId && entry.entryId === `tweet-${postId}`) return true;
            }
            return false;
        } catch (error) {
            console.error("ブックマーク状態の確認に失敗:", error);
            return false;
        }
    };
    function getBookmarkButton(cell) {
        if (cell.matches("article:not([data-testid=\"tweet\"])")) {
            const buttons = cell.querySelectorAll("button[data-engagement-action=\"bookmark\"], [data-engagement-action=\"bookmark\"] button");
            return Array.from(buttons).find((button) => button.closest("article") === cell);
        }
        return cell.querySelector("div[role=\"group\"]:last-of-type, ul.tweet-actions, ul.tweet-detail-actions")?.querySelector("button[data-testid=\"bookmark\"], button[data-testid=\"removeBookmark\"]");
    }
    var getBookmarkState = (cell) => {
        const button = getBookmarkButton(cell);
        if (!button) return;
        if (button.dataset.testid === "removeBookmark") return true;
        if (button.dataset.testid === "bookmark") return false;
        const pressed = button.getAttribute("aria-pressed");
        if (pressed === "true" || pressed === "false") return pressed === "true";
    };
    var clickBookmarkButton = (cell) => {
        if (!enableDownloadHistorySync) return;
        if (cell.matches("article:not([data-testid=\"tweet\"])")) {
            if (getBookmarkState(cell) === false) getBookmarkButton(cell)?.click();
            return;
        }
        const btn_group = cell.querySelector("div[role=\"group\"]:last-of-type, ul.tweet-actions, ul.tweet-detail-actions");
        if (btn_group) {
            const bookmarkButton = btn_group.querySelector("button[data-testid=\"bookmark\"]");
            if (bookmarkButton) bookmarkButton.click();
        }
    };
    var waitForBookmarkStateChange = (cell) => {
        return new Promise((resolve) => {
            if (!enableDownloadHistorySync && !isAppleMobile) {
                resolve();
                return;
            }
            const isXweb = cell.matches("article:not([data-testid=\"tweet\"])");
            const bookmarkButton = getBookmarkButton(cell);
            const attribute = isXweb ? "aria-pressed" : "data-testid";
            if (!bookmarkButton || getBookmarkState(cell) !== false) {
                resolve();
                return;
            }
            const observer = new MutationObserver((mutations) => {
                for (const mutation of mutations) if (mutation.type === "attributes" && mutation.attributeName === attribute) {
                    if (isXweb ? bookmarkButton.getAttribute("aria-pressed") === "true" : bookmarkButton.dataset.testid === "removeBookmark") {
                        cleanup();
                        setTimeout(() => resolve(), 500);
                    }
                }
            });
            const timeoutId = setTimeout(() => {
                console.warn("waitForBookmarkStateChange: Timeout waiting for bookmark state change.");
                cleanup();
                resolve();
            }, 1e4);
            const cleanup = () => {
                observer.disconnect();
                clearTimeout(timeoutId);
            };
            observer.observe(bookmarkButton, {
                attributes: true,
                attributeFilter: [attribute]
            });
        });
    };
    var generateFilename = (filenameElements, mediaTypeLabel, index, ext) => {
        const { userId, userName, postId, postTime } = filenameElements;
        const formattedPostTime = dayjs(postTime).format(postTimeFormat);
        return `${filenameFormat.replace(/{userId}/g, userId).replace(/{userName}/g, userName).replace(/{postId}/g, postId).replace(/{postTime}/g, formattedPostTime).replace(/{mediaType}/g, mediaTypeLabel).replace(/{index}/g, String(index))}.${ext}`;
    };
    var blobToDataURL = (blob) => {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    };
    var downloadZipArchive = async (blobs, filenameElements, mediaURLs, cell, bookmarkPromise) => {
        try {
            const files = {};
            const filenames = blobs.map((_, index) => {
                const mediaInfo = getMediaInfoFromUrl(mediaURLs[index]);
                return generateFilename(filenameElements, mediaInfo.typeLabel, index + 1, mediaInfo.ext);
            });
            (await Promise.all(blobs.map(async (blob) => {
                return await blobToUint8Array(blob);
            }))).forEach((uint8Array, index) => {
                files[filenames[index]] = uint8Array;
            });
            const zipData = await new Promise((resolve, reject) => {
                fflate.zip(files, { level: 0 }, (err, zipData) => {
                    if (err) {
                        console.error("ZIP archive creation failed:", err);
                        reject(err);
                    } else resolve(zipData);
                });
            });
            const zipBlob = new Blob([zipData], { type: "application/zip" });
            console.log(`[TMD] downloadZipArchive: ZIP生成完了。総サイズ: ${(zipBlob.size / 1024 / 1024).toFixed(2)} MB`);
            const a = document.createElement("a");
            a.download = generateFilename(filenameElements, "medias", "", "zip");
            if (enableDownloadHistorySync && isAppleMobile) {
                clickBookmarkButton(cell);
                await bookmarkPromise;
            }
            if (isAppleMobile && downloadMode === "dataurl") a.href = await blobToDataURL(zipBlob);
            else a.href = URL.createObjectURL(zipBlob);
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (!isAppleMobile && a.href.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
            console.log("[TMD] downloadZipArchive: ZIP処理がすべて完了しました。");
        } catch (error) {
            console.error("[TMD] downloadZipArchive: エラーが発生しました:", error);
            alert("ZIPダウンロード処理中にエラーが発生しました。コンソールログをご確認ください。");
        }
    };
    var downloadBlobAsFile = async (blob, filename, cell, bookmarkPromise) => {
        try {
            const a = document.createElement("a");
            a.download = filename;
            if (enableDownloadHistorySync && isAppleMobile) {
                clickBookmarkButton(cell);
                await bookmarkPromise;
            }
            if (isAppleMobile && downloadMode === "dataurl") a.href = await blobToDataURL(blob);
            else a.href = URL.createObjectURL(blob);
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (!isAppleMobile && a.href.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
            console.log("[TMD] downloadBlobAsFile: 単一ダウンロード処理が完了しました。");
        } catch (error) {
            console.error("[TMD] downloadBlobAsFile: エラーが発生しました:", error);
            alert("ダウンロード処理中にエラーが発生しました。コンソールログをご確認ください。");
        }
    };
    var blobToUint8Array = async (blob) => {
        const arrayBuffer = await blob.arrayBuffer();
        try {
            return new Uint8Array(structuredClone(arrayBuffer, { transfer: [arrayBuffer] }));
        } catch (e) {
            return new Uint8Array(arrayBuffer);
        }
    };
    var downloadMediaWithFetchStream = async (mediaSrcURL) => {
        const headers = { "User-Agent": userAgent };
        console.log(`[TMD] downloadMediaWithFetchStream: フェッチ開始 URL: ${mediaSrcURL}`);
        try {
            const res = await gmFetch(mediaSrcURL, {
                headers,
                responseType: "blob"
            });
            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            const originalBlob = await res.blob();
            console.log(`[TMD] downloadMediaWithFetchStream: フェッチ成功。ステータス: ${res.status}, オリジナルMIME: ${originalBlob.type}, サイズ: ${(originalBlob.size / 1024 / 1024).toFixed(2)} MB`);
            const mediaInfo = getMediaInfoFromUrl(mediaSrcURL);
            let inferredMimeType = "";
            switch (mediaInfo.ext.toLowerCase()) {
                case "jpg":
                case "jpeg":
                    inferredMimeType = "image/jpeg";
                    break;
                case "png":
                    inferredMimeType = "image/png";
                    break;
                case "gif":
                    inferredMimeType = "image/gif";
                    break;
                case "mp4":
                    inferredMimeType = "video/mp4";
                    break;
                case "webm":
                    inferredMimeType = "video/webm";
                    break;
                default: inferredMimeType = originalBlob.type || "application/octet-stream";
            }
            if (!originalBlob.type || originalBlob.type !== inferredMimeType) return originalBlob.slice(0, originalBlob.size, inferredMimeType);
            return originalBlob;
        } catch (error) {
            console.error(`[TMD] downloadMediaWithFetchStream: フェッチ中にエラーが発生しました URL: ${mediaSrcURL}`, error);
            return null;
        }
    };
    var downloadMedia = async (imageURLs, gifURLs, videoURLs, filenameElements, btn_down, allMediaURLs, cell, bookmarkPromise) => {
        const mediaCount = imageURLs.length + gifURLs.length + videoURLs.length;
        if (mediaCount === 1) {
            let mediaURL = imageURLs[0] || gifURLs[0] || videoURLs[0];
            const blob = await downloadMediaWithFetchStream(mediaURL);
            if (blob) {
                const mediaInfo = getMediaInfoFromUrl(mediaURL);
                await downloadBlobAsFile(blob, generateFilename(filenameElements, mediaInfo.typeLabel, 1, mediaInfo.ext), cell, bookmarkPromise);
                markPostAsDownloadedIndexedDB(filenameElements.postId);
                setTimeout(() => {
                    status(btn_down, "completed");
                    if (enableDownloadHistorySync && !isAppleMobile) clickBookmarkButton(cell);
                }, 300);
            } else {
                console.error("[TMD] downloadMedia: 単一ファイルダウンロードに失敗しました（Blobがnull）。");
                status(btn_down, "failed");
                setTimeout(() => status(btn_down, "download"), 3e3);
            }
        } else if (mediaCount > 1) {
            const blobs = (await Promise.all([
                ...imageURLs,
                ...gifURLs,
                ...videoURLs
            ].map((url) => downloadMediaWithFetchStream(url)))).filter((blob) => blob);
            if (blobs.length === mediaCount) {
                if (isMobile) await downloadZipArchive(blobs, filenameElements, allMediaURLs, cell, bookmarkPromise);
                else for (const [index, blob] of blobs.entries()) {
                    const mediaURL = allMediaURLs[index];
                    const mediaInfo = getMediaInfoFromUrl(mediaURL);
                    await downloadBlobAsFile(blob, generateFilename(filenameElements, mediaInfo.typeLabel, index + 1, mediaInfo.ext), cell, bookmarkPromise);
                }
                markPostAsDownloadedIndexedDB(filenameElements.postId);
                setTimeout(() => {
                    status(btn_down, "completed");
                    if (enableDownloadHistorySync && !isAppleMobile) clickBookmarkButton(cell);
                }, 300);
            } else {
                console.error(`[TMD] downloadMedia: 複数ファイルダウンロードの一部でフェッチに失敗しました。取得成功数: ${blobs.length}/${mediaCount}`);
                status(btn_down, "failed");
                setTimeout(() => status(btn_down, "download"), 3e3);
            }
        }
    };
    var getNoImageMessage = () => {
        return getCurrentLanguage() === "ja" ? "このツイートには画像または動画がありません！" : "There is no image or video in this tweet!";
    };
    var getAlreadyBookmarkedMessage = () => {
        if (getCurrentLanguage() === "ja") return window.confirm("この投稿は既にダウンロードされています。\nダウンロードを続行しますか？");
        else return window.confirm("This post is already downloaded.\nDo you want to continue downloading?");
    };
    var createDownloadButton = async (cell) => {
        const isXweb = cell.matches("article:not([data-testid=\"tweet\"])");
        const xwebShare = isXweb ? getXwebShareButton(cell) : null;
        const btn_group = isXweb ? xwebShare?.parentElement : cell.querySelector("div[role=\"group\"]:last-of-type, ul.tweet-actions, ul.tweet-detail-actions");
        if (!btn_group || isXweb && btn_group === cell) return;
        const btn_share = isXweb ? xwebShare : Array.from(btn_group.querySelectorAll(":scope>div>div, li.tweet-action-item>a, li.tweet-detail-action-item>a")).pop()?.parentElement;
        if (!btn_share) return;
        let btn_bookmark = btn_share.previousElementSibling;
        let isBookmarked = false;
        if (enableDownloadHistorySync) {
            if (isXweb) isBookmarked = getBookmarkState(cell) === true;
            else if (btn_bookmark) isBookmarked = btn_bookmark.querySelector("button[data-testid=\"bookmark\"], button[data-testid=\"removeBookmark\"]")?.dataset.testid === "removeBookmark";
        }
        const btn_down = btn_share.cloneNode(true);
        btn_down.classList.add("tmd-down", "download");
        if (isXweb) {
            btn_down.classList.add("tmd-xweb");
            for (const attribute of [
                "id",
                "data-engagement-action",
                "data-slot",
                "aria-haspopup",
                "aria-expanded",
                "aria-controls",
                "aria-describedby"
            ]) btn_down.removeAttribute(attribute);
        }
        const btnElem = btn_down.matches("button") ? btn_down : btn_down.querySelector("button");
        if (btnElem) btnElem.removeAttribute("disabled");
        const lang = getCurrentLanguage();
        if (btnElem) {
            btnElem.title = lang === "ja" ? "画像と動画をダウンロード" : "Download images and videos";
            if (isXweb) btnElem.setAttribute("aria-label", btnElem.title);
        }
        const icon = btn_down.querySelector("svg");
        if (!icon) return;
        const shareTray = "<path d=\"M5 16c0 .72 0 1.2.03 1.56s.08.52.13.62q.23.43.66.66c.1.05.26.1.62.13.37.03.84.03 1.56.03h8c.72 0 1.2 0 1.56-.03s.52-.08.62-.13q.43-.23.66-.66c.05-.1.1-.26.13-.62.03-.37.03-.84.03-1.56v-2h2v2q.01 1.02-.04 1.72a4 4 0 0 1-.34 1.37 3.5 3.5 0 0 1-1.53 1.53c-.43.22-.89.3-1.37.34q-.7.05-1.72.04H8q-1.03.01-1.72-.04a4 4 0 0 1-1.37-.34 3.5 3.5 0 0 1-1.53-1.53 4 4 0 0 1-.34-1.37Q2.99 17.02 3 16v-2h2z\" />";
        icon.innerHTML = `
            <g class="download">${isXweb ? `${shareTray}
           <path transform="translate(0 18.34) scale(1 -1)" d="m17.7 8.04-1.4 1.42-3.3-3.3V16h-2V6.16l-3.3 3.3-1.4-1.42 5.7-5.7z" />` : `<path d="M12 16 17.7 10.3 16.29 8.88 13 12.18 V2.59 h-2 v9.59 L7.7 8.88 6.29 10.3 Z M21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z" fill="currentColor" stroke="currentColor" stroke-width="0.20" stroke-linecap="round" />`}</g>
            <g class="loading"><circle cx="12" cy="12" r="10" fill="none" stroke="#1DA1F2" stroke-width="4" opacity="0.4" /><path d="M12,2 a10,10 0 0 1 10,10" fill="none" stroke="#1DA1F2" stroke-width="4" stroke-linecap="round" /></g>
            <g class="failed"><circle cx="12" cy="12" r="11" fill="#f33" stroke="currentColor" stroke-width="2" opacity="0.8" /><path d="M14,5 a1,1 0 0 0 -4,0 l0.5,9.5 a1.5,1.5 0 0 0 3,0 z M12,17 a2,2 0 0 0 0,4 a2,2 0 0 0 0,-4" fill="#fff" stroke="none" /></g>
            <g class="completed"${isXweb ? " fill=\"#1DA1F2\"" : ""}>${isXweb ? `${shareTray}
               <path d="M7.8 9.4 11 13.7 19.175 2.4" fill="none" stroke="#1DA1F2" stroke-width="2.2" stroke-linejoin="round" />` : `<path d="M21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z M 7 10 l 3 4 q 1 1 2 0 l 8 -11 l -1.65 -1.2 l -7.35 10.1063 l -2.355 -3.14" fill="rgba(29, 161, 242, 1)" stroke="#1DA1F2" stroke-width="0.20" stroke-linecap="round" />`}</g>
        `;
        const filenameElements = getTweetFilenameElements(getMainTweetUrl(cell), cell);
        if (filenameElements) {
            if (downloadedPostsCache.has(filenameElements.postId)) status(btn_down, "completed");
            else if (enableDownloadHistorySync && isBookmarked) {
                status(btn_down, "completed");
                markPostAsDownloadedIndexedDB(filenameElements.postId);
            }
        }
        btn_down.onclick = async (event) => {
            if (isXweb) event.stopPropagation();
            if (btn_down.classList.contains("loading")) return;
            const buttonStateBeforeClick = btn_down.classList.contains("completed") ? "completed" : "download";
            status(btn_down, "loading");
            const filenameElements = getTweetFilenameElements(getMainTweetUrl(cell), cell);
            if (!filenameElements) {
                console.error("[TMD] btn_down.onclick: ツイート情報 (postId) の取得に失敗しました。");
                alert("ツイート情報を取得できませんでした。");
                status(btn_down, "download");
                return;
            }
            if (enableDownloadHistorySync && buttonStateBeforeClick !== "completed") {
                if (await checkBookmarkStatus(filenameElements.userId, filenameElements.postId, filenameElements.postTime)) {
                    if (!getAlreadyBookmarkedMessage()) {
                        status(btn_down, "completed");
                        markPostAsDownloadedIndexedDB(filenameElements.postId);
                        return;
                    }
                }
            }
            const bookmarkPromise = waitForBookmarkStateChange(cell);
            const mediaData = await getMediaURLs(cell, filenameElements).catch((error) => {
                console.error("[TMD] メディアURLの取得に失敗しました。", error);
                status(btn_down, "failed");
                setTimeout(() => status(btn_down, buttonStateBeforeClick), 3e3);
                return null;
            });
            if (!mediaData) return;
            const mediaUrls = [
                ...mediaData.imageURLs,
                ...mediaData.gifURLs,
                ...mediaData.videoURLs
            ];
            if (mediaUrls.length === 0) {
                console.warn("[TMD] btn_down.onclick: 抽出されたメディアURLが0件です。ダウンロードを中断します。");
                alert(getNoImageMessage());
                status(btn_down, "download");
                return;
            }
            downloadMedia(mediaData.imageURLs, mediaData.gifURLs, mediaData.videoURLs, filenameElements, btn_down, mediaUrls, cell, bookmarkPromise);
        };
        if (btn_group) btn_group.insertBefore(btn_down, btn_share.nextSibling);
    };
    var twdlcss = `
    span[id^="ezoic-pub-ad-placeholder-"], .ez-sidebar-wall, span[data-ez-ph-id], .ez-sidebar-wall-ad, .ez-sidebar-wall {display:none !important}
    .tmd-down:where(:not(.tmd-xweb)) {margin-left: 2px !important; order: 99; justify-content: inherit; display: inline-grid; transform: rotate(0deg) scale(1) translate3d(0px, 0px, 0px);}
    .tmd-down:where(:not(.tmd-xweb)):hover > div > div > div > div {color: rgba(29, 161, 242, 1.0);}
    .tmd-down:where(:not(.tmd-xweb)):hover > div > div > div > div > div {background-color: rgba(29, 161, 242, 0.1);}
    .tmd-down:where(:not(.tmd-xweb)):active > div > div > div > div > div {background-color: rgba(29, 161, 242, 0.2);}
    .tmd-down:where(:not(.tmd-xweb)):hover svg {color: rgba(29, 161, 242, 1.0);}
    .tmd-down:where(:not(.tmd-xweb)):hover div:first-child:not(:last-child) {background-color: rgba(29, 161, 242, 0.1);}
    .tmd-down:where(:not(.tmd-xweb)):active div:first-child:not(:last-child) {background-color: rgba(29, 161, 242, 0.2);}
    .tmd-down g {display: none;}
    .tmd-down.download g.download, .tmd-down.loading g.loading, .tmd-down.failed g.failed, .tmd-down.completed g.completed {display: unset;}
    .tmd-down.loading svg g.loading {animation: spin 1s linear infinite !important; transform-box: fill-box; transform-origin: center;}
    @keyframes spin {0% {transform: rotate(0deg);} 100% {transform: rotate(360deg);}}
    .tweet-detail-action-item {width: 20% !important;}

    /* 設定モーダル用CSS (ライトモード/デフォルト) */
    #twdl-settings-modal { position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.5); z-index: 9999; display: flex; justify-content: center; align-items: center; }
    #twdl-settings-content { background: #ffffff; color: #0f1419; border-radius: 16px; padding: 24px; width: 90%; max-width: 480px; box-shadow: 0 0 15px rgba(0,0,0,0.2); font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    .twdl-modal-header { font-size: 20px; font-weight: bold; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; }
    .twdl-close-btn { cursor: pointer; font-size: 24px; padding: 5px; line-height: 1; border-radius: 50%; width: 32px; height: 32px; display: flex; justify-content: center; align-items: center; }
    .twdl-close-btn:hover { background: rgba(15, 20, 25, 0.1); }
    .twdl-input-field { width: 100%; padding: 10px; border: 1px solid #cfd9de; border-radius: 4px; box-sizing: border-box; background: transparent; color: inherit; margin-top: 8px; font-size: 15px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace !important; }

    /* Xの htmlタグの color-scheme に連動してダークモードUIを適用 */
    html[style*="color-scheme: dark"] #twdl-settings-content { background: rgb(22, 24, 28); color: #e7e9ea; }
    html[style*="color-scheme: dark"] .twdl-close-btn:hover { background: rgba(255, 255, 255, 0.1); }
    html[style*="color-scheme: dark"] .twdl-input-field { border-color: #38444d; color: #e7e9ea; }

    /* 設定メニューのホバーエフェクト */
    a[data-testid="twdlSettingsLink"] { transition: background-color 0.2s; }
    html[style*="color-scheme: light"] a[data-testid="twdlSettingsLink"]:hover { background-color: rgb(247, 249, 249) !important; }
    html[style*="color-scheme: dark"] a[data-testid="twdlSettingsLink"]:hover { background-color: rgb(22, 24, 28) !important; }
    `;
    var initializeStyles = () => {
        const newStyle = document.createElement("style");
        newStyle.id = "twdlcss";
        newStyle.innerHTML = twdlcss;
        document.head.parentNode.insertBefore(newStyle, document.head);
    };
    dayjs.extend(dayjs_plugin_utc);
    initializeSettings();
    loadDownloadedPostsCache();
    initializeEnvironment();
    initializeStyles();
    var xwebArticle = "article:not([data-testid=\"tweet\"])";
    var processXwebArticle = (article, detailId) => {
        if (article.closest("[data-testid=\"cellInnerDiv\"]")) return;
        for (let parent = article.parentElement?.closest("article"); parent; parent = parent.parentElement?.closest("article")) if (getMainTweetUrl(parent)) return;
        if (article.querySelector(".tmd-down")) return;
        const post = getTweetFilenameElements(getMainTweetUrl(article), article);
        if (!post || detailId && post.postId !== detailId) return;
        const { images, videos, gifs } = getValidMediaElements(article);
        if (images.length || videos.length || gifs.length) createDownloadButton(article);
    };
    var processArticles = () => {
        injectSettingsMenu();
        document.querySelectorAll("[data-testid=\"cellInnerDiv\"]").forEach((cell) => {
            if (!cell.querySelector("article[data-testid=\"tweet\"]")) return;
            if (!getTweetFilenameElements(getMainTweetUrl(cell), cell)) return;
            const mediaElems = getValidMediaElements(cell);
            const mediaCount = mediaElems.images.length + mediaElems.videos.length + mediaElems.gifs.length;
            if (!cell.querySelector(".tmd-down") && mediaCount > 0) createDownloadButton(cell);
        });
        document.querySelectorAll(xwebArticle).forEach((article) => processXwebArticle(article));
    };
    var processTimeout = null;
    var scheduleProcessArticles = () => {
        clearTimeout(processTimeout);
        processTimeout = setTimeout(processArticles, 100);
    };
    new MutationObserver((mutations) => {
        const detailId = location.pathname.match(/^\/[^/]+\/status\/(\d+)\/?$/)?.[1];
        if (detailId) {
            const articles = new Set();
            for (const mutation of mutations) {
                const current = mutation.target instanceof Element && mutation.target.closest(xwebArticle);
                if (current) articles.add(current);
                for (const node of mutation.addedNodes) {
                    if (!(node instanceof Element)) continue;
                    if (node.matches(xwebArticle)) articles.add(node);
                    node.querySelectorAll(xwebArticle).forEach((article) => articles.add(article));
                }
            }
            articles.forEach((article) => {
                if (article.isConnected) processXwebArticle(article, detailId);
            });
        }
        if (mutations.some((mutation) => mutation.type === "childList" || (mutation.target instanceof HTMLImageElement || mutation.target instanceof HTMLVideoElement) && mutation.target.closest(xwebArticle))) scheduleProcessArticles();
    }).observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
            "src",
            "srcset",
            "poster"
        ]
    });
    window.addEventListener("load", scheduleProcessArticles);
    window.addEventListener("popstate", scheduleProcessArticles);
    window.addEventListener("hashchange", scheduleProcessArticles);
})();
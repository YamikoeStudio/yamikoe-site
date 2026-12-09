(function (window, document) {
    'use strict';

    var userId = null;
    var heartbeatBusy = false;
    var refreshPromise = null;
    var catalogSyncInFlight = null;
    var lastCatalogSyncAt = 0;
    var latestState = null;
    var cosmeticsCatalogUrl = 'https://gist.githubusercontent.com/mk2312mk15-cyber/4d3b3a710a31fc597cbdea8ecc9164f3/raw/yamikoe-studio-profile-cosmetics.json';
    var cosmeticsCatalog = {};

    function ensureCatalogSynced() {
        if (Date.now() - lastCatalogSyncAt < 5 * 60 * 1000) return Promise.resolve();
        if (catalogSyncInFlight) return catalogSyncInFlight;
        catalogSyncInFlight = window.YamikoeSupabase.getClient()
            .functions.invoke('sync-economy-catalog')
            .then(function (result) {
                if (result.error) throw result.error;
                lastCatalogSyncAt = Date.now();
            })
            .finally(function () { catalogSyncInFlight = null; });
        return catalogSyncInFlight;
    }

    function setMessage(text, isError) {
        document.querySelectorAll('[data-economy-message]').forEach(function (target) {
            target.textContent = text || '';
            target.classList.toggle('is-error', !!text && !!isError);
            target.classList.toggle('is-success', !!text && !isError);
        });
    }

    async function getErrorDetail(error) {
        var fallback = String(error && error.message || error || 'Неизвестная ошибка');
        var response = error && error.context;
        if (!response || typeof response.clone !== 'function') return fallback;
        try {
            var body = await response.clone().json();
            if (body && typeof body.error === 'string') return body.error;
            if (body && typeof body.message === 'string') return body.message;
        } catch (parseError) {
            console.warn('[Economy] Не удалось прочитать ответ Edge Function:', parseError);
        }
        return fallback;
    }

    function isPremium(profile) {
        var until = profile && profile.premium_until ? new Date(profile.premium_until) : null;
        return !!until && !Number.isNaN(until.getTime()) && until > new Date();
    }

    async function loadCosmeticsCatalog() {
        try {
            var response = await fetch(cosmeticsCatalogUrl, { cache: 'no-store' });
            if (!response.ok) throw new Error('Cosmetics Gist returned ' + response.status);
            var data = await response.json();
            var items = data.items || data.cosmetics || data;
            cosmeticsCatalog = {};
            if (Array.isArray(items)) {
                items.forEach(function (item) {
                    if (item && item.id) cosmeticsCatalog[item.id] = item;
                });
            } else if (items && typeof items === 'object') {
                Object.keys(items).forEach(function (id) {
                    var item = items[id];
                    cosmeticsCatalog[id] = typeof item === 'string' ? { url: item } : item;
                });
            }
        } catch (error) {
            cosmeticsCatalog = {};
            console.warn('[Economy] Не удалось загрузить Gist-каталог косметики:', error);
        }
    }

    function isVideoUrl(value) {
        try {
            return /\.(mp4|webm|ogv|ogg|mov|m4v)$/i.test(new URL(value).pathname);
        } catch (_error) {
            return false;
        }
    }

    function createCosmeticMedia(item, category, className, alt) {
        var videoUrl = item && (item[category + '_video_url'] || item.video_url);
        var url = videoUrl || (item && (item[category + '_url'] || item.image_url || item.url || item.preview_url));
        if (!/^https?:\/\//i.test(url || '')) return null;
        var mediaType = String(item && (item.media_type || item.mime_type) || '').toLowerCase();
        var isVideo = !!videoUrl || isVideoUrl(url) || mediaType.indexOf('video') === 0;
        var media = document.createElement(isVideo ? 'video' : 'img');
        media.className = className;
        media.alt = alt || '';
        media.referrerPolicy = 'no-referrer';
        if (isVideo) {
            media.autoplay = true;
            media.loop = true;
            media.muted = true;
            media.playsInline = true;
            media.preload = 'metadata';
            media.dataset.economyHeartbeatIgnore = 'true';
            media.setAttribute('aria-hidden', 'true');
        } else {
            media.loading = 'lazy';
        }
        media.src = url;
        media.onerror = function () { media.remove(); };
        return media;
    }

    function mergeCatalogImages(items) {
        return (items || []).map(function (item) {
            var remote = cosmeticsCatalog[item.id] || cosmeticsCatalog[item.preview] || {};
            return Object.assign({}, item, {
                image_url: remote.image_url || remote.url || remote.preview_url || remote.video_url || item.image_url || '',
                video_url: remote.video_url || item.video_url || '',
                frame_url: remote.frame_url || remote.url || '',
                frame_video_url: remote.frame_video_url || item.frame_video_url || '',
                banner_url: remote.banner_url || remote.url || '',
                banner_video_url: remote.banner_video_url || item.banner_video_url || '',
                effect_url: remote.effect_url || remote.url || '',
                effect_video_url: remote.effect_video_url || item.effect_video_url || '',
                badge_url: remote.badge_url || remote.url || '',
                badge_video_url: remote.badge_video_url || item.badge_video_url || ''
            });
        });
    }

    function getCosmeticItem(itemId) {
        return cosmeticsCatalog[itemId] || null;
    }

    function renderProfileBadges(containerOrId, badges) {
        var container = typeof containerOrId === 'string'
            ? document.getElementById(containerOrId)
            : containerOrId;
        if (!container) return;
        container.replaceChildren();

        var items = (Array.isArray(badges) ? badges : [])
            .map(function (badge) {
                if (typeof badge === 'string') return { id: badge, title: badge };
                return badge && badge.id ? badge : null;
            })
            .filter(Boolean);
        items = mergeCatalogImages(items).filter(function (item) {
            return /^https?:\/\//i.test(item.image_url || item.badge_url || item.badge_video_url || item.video_url || '');
        });
        items.forEach(function (item) {
            var icon = document.createElement('span');
            icon.className = 'profile-banner-badge';
            icon.title = item.title || item.id;
            icon.setAttribute('aria-label', icon.title);

            var media = createCosmeticMedia(item, 'badge', '', '');
            if (!media) return;
            icon.appendChild(media);
            container.appendChild(icon);
        });
        container.style.display = items.length ? 'flex' : 'none';
    }

    function getEconomyState() {
        return latestState;
    }

    function renderQuestList(containerId, quests, period) {
        var list = document.getElementById(containerId);
        if (!list) return;
        list.replaceChildren();
        var items = Array.isArray(quests) ? quests : [];
        if (!items.length) {
            var empty = document.createElement('p');
            empty.className = 'economy-quests-empty';
            empty.textContent = 'Для этого периода заданий пока нет.';
            list.appendChild(empty);
            return;
        }
        items.forEach(function (quest) {
            var target = Math.max(1, Number(quest.target) || 1);
            var progress = Math.min(target, Math.max(0, Number(quest.progress) || 0));
            var completed = !!quest.completed || progress >= target;
            var percent = Math.round(progress / target * 100);
            var item = document.createElement('article');
            item.className = 'economy-quest economy-quest-' + period + (completed ? ' is-complete' : '');
            var top = document.createElement('div');
            top.className = 'economy-quest-top';
            var title = document.createElement('strong');
            title.textContent = quest.title || quest.quest_id;
            var value = document.createElement('span');
            value.textContent = progress + ' / ' + target;
            value.className = 'economy-quest-value';
            top.append(title, value);
            var description = document.createElement('span');
            description.className = 'economy-quest-description';
            description.textContent = quest.description || '';
            var progressBar = document.createElement('div');
            progressBar.className = 'economy-progress';
            progressBar.setAttribute('role', 'progressbar');
            progressBar.setAttribute('aria-valuemin', '0');
            progressBar.setAttribute('aria-valuemax', String(target));
            progressBar.setAttribute('aria-valuenow', String(progress));
            progressBar.setAttribute('aria-label', (quest.title || quest.quest_id) + ': ' + progress + ' из ' + target);
            var fill = document.createElement('span');
            fill.style.width = percent + '%';
            progressBar.appendChild(fill);
            var footer = document.createElement('div');
            footer.className = 'economy-quest-footer';
            var reward = document.createElement('span');
            reward.className = 'economy-reward economy-quest-reward';
            var icon = document.createElement('img');
            icon.src = 'yamikoecoin.png';
            icon.alt = '';
            reward.append(icon, document.createTextNode('+' + (Number(quest.reward) || 0)));
            var status = document.createElement('span');
            status.className = 'economy-quest-status';
            status.textContent = completed ? 'Выполнено' : percent + '%';
            footer.append(reward, status);
            item.append(top);
            if (description.textContent) item.appendChild(description);
            item.append(progressBar, footer);
            list.appendChild(item);
        });
    }

    function rewardPreview(item, compact) {
        var preview = document.createElement('div');
        preview.className = 'cosmetic-preview cosmetic-' + (item.category || item.kind || 'item');
        preview.classList.add('cosmetic-preview-' + String(item.preview || item.css_class || 'default').replace(/[^a-z0-9_-]/gi, ''));
        if (compact) preview.classList.add('is-compact');
        var media = createCosmeticMedia(item, item.category || item.kind || '', 'cosmetic-preview-image', item.title || '');
        if (media) preview.appendChild(media);
        return preview;
    }

    function renderAchievements(achievements) {
        var list = document.getElementById('economy-achievements');
        if (!list) return;
        list.replaceChildren();
        (achievements || []).forEach(function (achievement) {
            var card = document.createElement('article');
            card.className = 'economy-achievement' + (achievement.unlocked ? ' is-unlocked' : '');
            var title = document.createElement('strong');
            title.textContent = achievement.title || achievement.achievement_id;
            var description = document.createElement('span');
            description.textContent = achievement.description || '';
            var rewardItem = achievement.reward_item ? mergeCatalogImages([achievement.reward_item])[0] : null;
            if (rewardItem) card.appendChild(rewardPreview(rewardItem, true));
            var reward = document.createElement('span');
            reward.className = 'economy-reward cosmetic-reward';
            reward.textContent = rewardItem ? 'Награда: ' + (rewardItem.title || 'косметика') : 'Косметика';
            var status = document.createElement('span');
            status.className = 'cosmetic-type';
            status.textContent = achievement.unlocked ? 'Получено' : 'Заблокировано';
            card.append(title, description, reward, status);
            list.appendChild(card);
        });
    }

    function finalPrice(item, premium) {
        var price = Math.max(0, Number(item.price) || 0);
        var discount = premium ? Math.max(0, Math.min(90, Number(item.premium_discount) || 0)) : 0;
        return Math.round(price * (100 - discount) / 100);
    }

    function renderShop(state) {
        var shop = document.getElementById('economy-shop');
        if (!shop) return;
        shop.replaceChildren();
        state.shop = mergeCatalogImages(state.shop);
        var profile = window.YamikoeSupabase.getCurrentProfile() || {};
        var premium = isPremium(profile);
        var note = document.getElementById('shop-premium-note');
        if (note) note.textContent = premium
            ? 'Premium активен: скидка на товары витрины уже рассчитана.'
            : 'Рамки, баннеры, эффекты и значки за Yamikoecoins.';

        (state.shop || []).forEach(function (item) {
            var owned = (state.inventory || []).some(function (ownedItem) { return ownedItem.id === item.id; });
            var price = finalPrice(item, premium);
            var card = document.createElement('article');
            card.className = 'cosmetic-card';
            card.appendChild(rewardPreview(item, false));
            var title = document.createElement('strong');
            title.textContent = item.title;
            var type = document.createElement('span');
            type.className = 'cosmetic-type';
            type.textContent = ({ frame: 'Рамка аватара', banner: 'Баннер', effect: 'Эффект', badge: 'Значок' })[item.category] || 'Косметика';
            card.append(title, type);
            var priceWrap = document.createElement('div');
            priceWrap.className = 'cosmetic-price';
            if (premium && item.premium_discount > 0) {
                var oldPrice = document.createElement('del');
                oldPrice.textContent = Number(item.price).toLocaleString('ru-RU') + ' YK';
                var discount = document.createElement('span');
                discount.className = 'cosmetic-discount';
                discount.textContent = '-' + item.premium_discount + '%';
                priceWrap.append(oldPrice, discount);
            }
            var final = document.createElement('strong');
            final.textContent = price.toLocaleString('ru-RU') + ' YK';
            priceWrap.appendChild(final);
            var button = document.createElement('button');
            button.type = 'button';
            button.dataset.buyItem = item.id;
            button.className = 'profile-action-btn';
            button.disabled = owned;
            button.textContent = owned ? 'Уже в инвентаре' : 'Купить';
            card.append(priceWrap, button);
            shop.appendChild(card);
        });
    }

    function isEquipped(state, item) {
        if (item.category === 'frame') return state.equipped_avatar_frame === item.id;
        if (item.category === 'banner') return state.equipped_banner === item.id;
        if (item.category === 'effect') return state.equipped_effect === item.id;
        if (item.category === 'badge') return (state.equipped_badges || []).some(function (badge) {
            return badge === item.id || badge && badge.id === item.id;
        });
        return false;
    }

    function renderInventory(state) {
        var list = document.getElementById('economy-inventory');
        if (!list) return;
        list.replaceChildren();
        var inventory = mergeCatalogImages(state.inventory || []);
        if (!inventory.length) {
            var empty = document.createElement('p');
            empty.className = 'social-empty';
            empty.textContent = 'Инвентарь пока пуст. Покупайте предметы в магазине или получайте за достижения.';
            list.appendChild(empty);
            return;
        }
        inventory.forEach(function (item) {
            var equipped = isEquipped(state, item);
            var card = document.createElement('article');
            card.className = 'cosmetic-card' + (equipped ? ' is-equipped' : '');
            card.appendChild(rewardPreview(item, false));
            var title = document.createElement('strong');
            title.textContent = item.title;
            var origin = document.createElement('span');
            origin.className = 'cosmetic-type';
            origin.textContent = equipped ? 'Экипировано' : (item.source === 'achievement' ? 'За достижение' : 'Куплено');
            card.append(title, origin);
            list.appendChild(card);
        });
    }

    function renderState(state) {
        latestState = state;
        var profile = window.YamikoeSupabase.getCurrentProfile() || {};
        var coins = Number(state.coins === undefined ? profile.yamikoe_coins : state.coins) || 0;
        var profileCoins = document.getElementById('profile-coins');
        if (profileCoins) {
            profileCoins.replaceChildren();
            var coinIcon = document.createElement('img');
            coinIcon.src = 'yamikoecoin.png';
            coinIcon.alt = '';
            coinIcon.className = 'coin-inline-icon';
            profileCoins.append(coinIcon, document.createTextNode(
                Math.max(0, coins).toLocaleString('ru-RU') + ' YK'
            ));
        }
        renderQuestList('economy-quests', state.quests, 'daily');
        renderQuestList('economy-weekly-quests', state.weekly_quests, 'weekly');
        renderQuestList('economy-monthly-quests', state.monthly_quests, 'monthly');
        renderQuestList('economy-yearly-quests', state.yearly_quests, 'yearly');
        renderQuestList('economy-story-quests', state.story_quests, 'story');
        renderAchievements(state.achievements);
        renderShop(state);
        renderInventory(state);

        renderProfileBadges('profile-banner-badges', state.equipped_badges);
    }

    async function refreshState() {
        if (!window.YamikoeSupabase.getCurrentUser()) return;
        if (refreshPromise) return refreshPromise;
        refreshPromise = (async function () {
            try {
                await ensureCatalogSynced();
                await loadCosmeticsCatalog();
                var result = await window.YamikoeSupabase.getClient().rpc('get_economy_state');
                if (result.error) throw result.error;
                renderState(result.data || {});
                if (typeof window.renderProfile === 'function') window.renderProfile();
                setMessage('', false);
            } catch (error) {
                console.error('[Economy]', error);
                setMessage('Не удалось загрузить задания и косметику. ' + await getErrorDetail(error), true);
            } finally {
                refreshPromise = null;
            }
        })();
        return refreshPromise;
    }

    async function recordLogin() {
        if (!window.YamikoeSupabase.getCurrentUser()) return;
        try {
            await ensureCatalogSynced();
            var result = await window.YamikoeSupabase.getClient().rpc('record_app_login');
            if (result.error) throw result.error;
            await refreshState();
        } catch (error) {
            console.error('[Economy] login', error);
        }
    }

    async function recordHeartbeat(video) {
        if (heartbeatBusy || !video || video.paused || video.ended || !userId) return;
        var anime = typeof currentAnime !== 'undefined' ? currentAnime : null;
        var episode = typeof currentEpisodeNumber !== 'undefined' ? Number(currentEpisodeNumber) : 0;
        if (!anime || !anime.id || !Number.isInteger(episode) || episode < 1 ||
            !Number.isFinite(video.currentTime) || !Number.isFinite(video.duration)) return;
        heartbeatBusy = true;
        try {
            var result = await window.YamikoeSupabase.getClient().rpc('record_watch_heartbeat', {
                target_anime_id: String(anime.id),
                target_episode: episode,
                current_position: video.currentTime,
                current_duration: video.duration
            });
            if (result.error) throw result.error;
            if (result.data === true) await refreshState();
        } catch (error) {
            console.error('[Economy] heartbeat', error);
        } finally {
            heartbeatBusy = false;
        }
    }

    function attachVideo(video) {
        if (video.dataset.economyHeartbeatAttached || video.dataset.economyHeartbeatIgnore === 'true') return;
        video.dataset.economyHeartbeatAttached = 'true';
        var timer = null;
        video.addEventListener('play', function () {
            if (timer) window.clearInterval(timer);
            timer = window.setInterval(function () { recordHeartbeat(video); }, 20000);
        });
        video.addEventListener('pause', function () { if (timer) window.clearInterval(timer); timer = null; });
        video.addEventListener('ended', function () { if (timer) window.clearInterval(timer); timer = null; });
    }

    document.addEventListener('click', async function (event) {
        var periodButton = event.target.closest('[data-economy-period]');
        if (periodButton) {
            var selectedPeriod = periodButton.dataset.economyPeriod;
            document.querySelectorAll('[data-economy-period]').forEach(function (button) {
                var active = button === periodButton;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            document.querySelectorAll('[data-economy-period-panel]').forEach(function (panel) {
                panel.hidden = panel.dataset.economyPeriodPanel !== selectedPeriod;
                panel.classList.toggle('is-active', !panel.hidden);
            });
            return;
        }
        var buy = event.target.closest('[data-buy-item]');
        if (!buy) return;
        buy.disabled = true;
        try {
            var result = await window.YamikoeSupabase.getClient().rpc('purchase_cosmetic', {
                target_item: buy.dataset.buyItem
            });
            if (result.error) throw result.error;
            await refreshState();
        } catch (error) {
            console.error('[Economy] cosmetic action', error);
            setMessage(error.message || 'Не удалось выполнить действие с предметом.', true);
            buy.disabled = false;
        }
    });

    window.addEventListener('yamikoe-auth-state', function (event) {
        var nextUserId = event.detail && event.detail.user ? event.detail.user.id : null;
        if (!nextUserId) {
            userId = null;
            renderState({
                coins: 0,
                quests: [],
                weekly_quests: [],
                monthly_quests: [],
                yearly_quests: [],
                story_quests: [],
                achievements: [],
                shop: [],
                inventory: []
            });
            return;
        }
        var changed = userId !== nextUserId;
        userId = nextUserId;
        if (changed) recordLogin();
        else refreshState();
    });
    window.addEventListener('yamikoe-favorites-changed', refreshState);
    window.addEventListener('yamikoe-profile-section', function (event) {
        if (event.detail && ['achievements', 'shop', 'inventory', 'quests'].includes(event.detail.section)) refreshState();
    });

    document.addEventListener('DOMContentLoaded', function () {
        document.querySelectorAll('video').forEach(attachVideo);
        new MutationObserver(function (records) {
            records.forEach(function (record) {
                record.addedNodes.forEach(function (node) {
                    if (node.nodeType !== Node.ELEMENT_NODE) return;
                    if (node.matches && node.matches('video')) attachVideo(node);
                    if (node.querySelectorAll) node.querySelectorAll('video').forEach(attachVideo);
                });
            });
        }).observe(document.body, { childList: true, subtree: true });
    });
    window.YamikoeEconomy = {
        refresh: refreshState,
        getCosmeticItem: getCosmeticItem,
        renderProfileBadges: renderProfileBadges,
        getState: getEconomyState
    };
})(window, document);

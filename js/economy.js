(function (window, document) {
    'use strict';

    var userId = null;
    var heartbeatBusy = false;
    var refreshInFlight = false;
    var catalogSyncInFlight = null;
    var lastCatalogSyncAt = 0;
    var latestState = null;
    var setupErrorMessage = 'Не удалось загрузить награды. Убедитесь, что Gist содержит JSON-каталог, SQL-схема применена без ошибки, а Edge Function sync-economy-catalog опубликована.';

    function ensureCatalogSynced() {
        if (Date.now() - lastCatalogSyncAt < 5 * 60 * 1000) return Promise.resolve();
        if (catalogSyncInFlight) return catalogSyncInFlight;
        catalogSyncInFlight = window.YamikoeSupabase.getClient()
            .functions.invoke('sync-economy-catalog')
            .then(function (result) {
                if (result.error) throw result.error;
                lastCatalogSyncAt = Date.now();
            })
            .finally(function () {
                catalogSyncInFlight = null;
            });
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
        var fallback = String(error && error.message || error || 'Unknown error');
        var response = error && error.context;
        if (!response || typeof response.clone !== 'function') return fallback;
        try {
            var body = await response.clone().json();
            if (body && typeof body.error === 'string') return body.error;
            if (body && typeof body.message === 'string') return body.message;
        } catch (parseError) {
            console.warn('[Economy] Не удалось прочитать подробности ответа сервера:', parseError);
        }
        return fallback;
    }

    function renderQuestList(containerId, quests) {
        var questList = document.getElementById(containerId);
        if (!questList) return;
        questList.replaceChildren();
        (quests || []).forEach(function (quest) {
            var target = Math.max(1, Number(quest.target) || 1);
            var progress = Math.min(target, Math.max(0, Number(quest.progress) || 0));
            var item = document.createElement('article');
            item.className = 'economy-quest' + (quest.completed ? ' is-complete' : '');
            var info = document.createElement('div');
            info.className = 'economy-quest-info';
            var title = document.createElement('strong');
            title.textContent = quest.title || quest.quest_id;
            var value = document.createElement('span');
            value.textContent = progress + ' / ' + target;
            info.append(title, value);
            var reward = document.createElement('span');
            reward.className = 'economy-reward';
            var rewardIcon = document.createElement('img');
            rewardIcon.src = 'yamikoecoin.png';
            rewardIcon.alt = '';
            reward.append(rewardIcon, document.createTextNode('+' + (Number(quest.reward) || 0)));
            var bar = document.createElement('div');
            bar.className = 'economy-progress';
            var fill = document.createElement('span');
            fill.style.width = Math.min(100, progress / target * 100) + '%';
            bar.appendChild(fill);
            var description = document.createElement('span');
            description.className = 'economy-quest-description';
            description.textContent = quest.description || '';
            item.append(info, reward, bar);
            if (description.textContent) item.appendChild(description);
            questList.appendChild(item);
        });
    }

    function renderState(state) {
        latestState = state;
        var profile = window.YamikoeSupabase.getCurrentProfile() || {};
        var coinValue = state.coins === undefined || state.coins === null
            ? profile.yamikoe_coins
            : state.coins;
        var coins = Math.max(0, Number(coinValue) || 0);
        var formattedCoins = coins.toLocaleString('ru-RU');
        var profileCoins = document.getElementById('profile-coins');
        if (profileCoins) {
            profileCoins.replaceChildren();
            var coinIcon = document.createElement('img');
            coinIcon.src = 'yamikoecoin.png';
            coinIcon.alt = '';
            coinIcon.className = 'coin-inline-icon';
            profileCoins.append(coinIcon, document.createTextNode(formattedCoins + ' YK'));
        }

        renderQuestList('economy-quests', state.quests);
        renderQuestList('economy-story-quests', state.story_quests);

        var achievementList = document.getElementById('economy-achievements');
        if (achievementList) {
            achievementList.replaceChildren();
            (state.achievements || []).forEach(function (achievement) {
                var card = document.createElement('article');
                card.className = 'economy-achievement' + (achievement.unlocked ? ' is-unlocked' : '');
                var title = document.createElement('strong');
                title.textContent = achievement.title || achievement.achievement_id;
                var description = document.createElement('span');
                description.textContent = achievement.description || '';
                var reward = document.createElement('span');
                reward.className = 'economy-reward';
                var icon = document.createElement('img');
                icon.src = 'yamikoecoin.png';
                icon.alt = '';
                reward.append(icon, document.createTextNode('+' + (Number(achievement.reward) || 0)));
                var equip = document.createElement('button');
                equip.type = 'button';
                equip.dataset.achievementId = achievement.achievement_id;
                equip.className = 'profile-action-btn profile-secondary-btn';
                equip.disabled = !achievement.unlocked;
                equip.textContent = achievement.unlocked
                    ? (state.equipped_badge === achievement.achievement_id ? 'Убрать из профиля' : 'Показать в профиле')
                    : 'Не получено';
                card.append(title, description, reward, equip);
                achievementList.appendChild(card);
            });
        }

        var equipped = document.getElementById('profile-equipped-badge');
        if (equipped) {
            var selected = (state.achievements || []).find(function (achievement) {
                return achievement.achievement_id === state.equipped_badge;
            });
            equipped.textContent = selected ? 'Достижение: ' + selected.title : '';
            equipped.style.display = selected ? 'inline-flex' : 'none';
        }
    }

    async function refreshState() {
        if (!window.YamikoeSupabase.getCurrentUser() || refreshInFlight) return;
        refreshInFlight = true;
        try {
            await ensureCatalogSynced();
            var result = await window.YamikoeSupabase.getClient().rpc('get_economy_state');
            if (result.error) throw result.error;
            renderState(result.data || {});
            setMessage('', false);
        } catch (error) {
            console.error('[Economy] Не удалось загрузить прогресс:', error);
            setMessage(setupErrorMessage + ' Причина: ' + await getErrorDetail(error), true);
        } finally {
            refreshInFlight = false;
        }
    }

    async function recordLogin() {
        if (!window.YamikoeSupabase.getCurrentUser()) return;
        try {
            await ensureCatalogSynced();
            var result = await window.YamikoeSupabase.getClient().rpc('record_app_login');
            if (result.error) throw result.error;
            await refreshState();
        } catch (error) {
            console.error('[Economy] Не удалось записать ежедневный вход:', error);
            setMessage(setupErrorMessage + ' Причина: ' + await getErrorDetail(error), true);
        }
    }

    async function recordHeartbeat(video) {
        if (heartbeatBusy || !video || video.paused || video.ended || !userId) return;
        var anime = typeof currentAnime !== 'undefined' ? currentAnime : null;
        var episode = typeof currentEpisodeNumber !== 'undefined'
            ? Number(currentEpisodeNumber)
            : 0;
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
            console.error('[Economy] Не удалось проверить просмотр серии:', error);
        } finally {
            heartbeatBusy = false;
        }
    }

    function attachVideo(video) {
        if (video.dataset.economyHeartbeatAttached) return;
        video.dataset.economyHeartbeatAttached = 'true';
        video.addEventListener('play', function () {
            if (video.__economyHeartbeatTimer) window.clearInterval(video.__economyHeartbeatTimer);
            video.__economyHeartbeatTimer = window.setInterval(function () {
                recordHeartbeat(video);
            }, 20000);
        });
        video.addEventListener('pause', function () {
            if (video.__economyHeartbeatTimer) window.clearInterval(video.__economyHeartbeatTimer);
            video.__economyHeartbeatTimer = null;
        });
        video.addEventListener('ended', function () {
            if (video.__economyHeartbeatTimer) window.clearInterval(video.__economyHeartbeatTimer);
            video.__economyHeartbeatTimer = null;
        });
        if (!video.paused) {
            video.dispatchEvent(new Event('play'));
        }
    }

    function installVideoObserver() {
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
    }

    document.addEventListener('click', async function (event) {
        var button = event.target.closest('[data-achievement-id]');
        if (!button || button.disabled) return;
        button.disabled = true;
        try {
            var selected = latestState && latestState.equipped_badge === button.dataset.achievementId;
            var result = await window.YamikoeSupabase.getClient().rpc('equip_economy_badge', {
                target_achievement: selected ? null : button.dataset.achievementId
            });
            if (result.error) throw result.error;
            await refreshState();
        } catch (error) {
            console.error('[Economy] Не удалось выбрать бейдж:', error);
            setMessage('Не удалось выбрать бейдж.', true);
            button.disabled = false;
        }
    });

    window.addEventListener('yamikoe-auth-state', function (event) {
        var nextUserId = event.detail && event.detail.user ? event.detail.user.id : null;
        if (!nextUserId) {
            userId = null;
            renderState({ coins: 0, quests: [], achievements: [] });
            return;
        }
        var changed = userId !== nextUserId;
        userId = nextUserId;
        if (changed) recordLogin();
        else refreshState();
    });
    window.addEventListener('yamikoe-favorites-changed', refreshState);
    window.addEventListener('yamikoe-profile-section', function (event) {
        if (event.detail && (event.detail.section === 'quests' || event.detail.section === 'achievements')) {
            refreshState();
        }
    });

    document.addEventListener('DOMContentLoaded', function () {
        installVideoObserver();
        var profileCoins = document.getElementById('profile-coins');
        if (profileCoins) {
            new MutationObserver(function () {
                if (latestState && !profileCoins.querySelector('.coin-inline-icon')) {
                    renderState(latestState);
                }
            }).observe(profileCoins, { childList: true, characterData: true, subtree: true });
        }
    });
    window.YamikoeEconomy = { refresh: refreshState };
})(window, document);

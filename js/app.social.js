(function (window, document) {
    'use strict';

    var client;
    var currentUser;
    var requestedProfileSectionAfterAuth = null;
    var overview = [];
    var activeFriend = null;
    var activePublicProfile = null;
    var pendingShare = null;
    var catalogQuery = '';
    var catalogOffset = 0;
    var catalogPageSize = 20;
    var heartbeatTimer = null;
    var overviewTimer = null;
    var messageTimer = null;
    var loadingMessages = false;
    var lastMessageId = null;
    var searchTimer = null;
    var pendingImage = null;
    var pendingImageUrl = null;

    // Мессенджер: состояние списка и поиска
    var listFilter = 'all';
    var listTerm = '';
    var searchFocused = false;
    var globalKey = null;
    var globalRequestId = 0;
    var globalUsers = [];
    var globalCanMore = false;
    var globalLoaded = false;
    var renderedMeta = { day: '', sender: null, time: 0, lastEl: null };

    function element(id) {
        return document.getElementById(id);
    }
    function setMessage(id, text, isError) {
        var target = element(id);
        if (!target) return;
        target.textContent = text || '';
        target.classList.toggle('is-error', !!text && !!isError);
        target.classList.toggle('is-success', !!text && !isError);
    }
    function getCosmeticItem(itemId) {
        var economy = window.YamikoeEconomy;
        return economy && typeof economy.getCosmeticItem === 'function'
            ? economy.getCosmeticItem(itemId)
            : null;
    }
    function isVideoUrl(value) {
        try {
            return /\.(mp4|webm|ogv|ogg|mov|m4v)$/i.test(new URL(value).pathname);
        } catch (_error) {
            return false;
        }
    }
    function safeImageUrl(value) {
        return /^https?:\/\//i.test(value || '') ? value : '';
    }
    function cosmeticMedia(itemId, category) {
        var item = getCosmeticItem(itemId);
        if (!item) return { url: '', isVideo: false };
        var videoUrl = item[category + '_video_url'] || item.video_url || '';
        var url = safeImageUrl(videoUrl || item[category + '_url'] || item.image_url || item.url);
        var mediaType = String(item.media_type || item.mime_type || '').toLowerCase();
        return {
            url: url,
            isVideo: !!videoUrl || isVideoUrl(url) || mediaType.indexOf('video') === 0
        };
    }
    // Рамки рисуются крупнее аватара и обрамляют его снаружи; размер задаётся полем layer_scale в каталоге косметики.
    function layerScale(item, category) {
        if (category !== 'frame' && category !== 'effect') return 0;
        var value = Number(item && (item.layer_scale || item.frame_scale));
        if (Number.isFinite(value) && value >= 1 && value <= 3) return value;
        return category === 'frame' ? 1.3 : 0;
    }

    function createCosmeticMedia(itemId, category, className) {
        var cosmetic = cosmeticMedia(itemId, category);
        if (!cosmetic.url) return null;
        var media = document.createElement(cosmetic.isVideo ? 'video' : 'img');
        media.className = className;
        var scale = layerScale(getCosmeticItem(itemId), category);
        if (scale) media.style.setProperty('--layer-scale', String(scale));
        media.alt = '';
        media.referrerPolicy = 'no-referrer';
        if (cosmetic.isVideo) {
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
        media.src = cosmetic.url;
        media.onerror = function () { media.remove(); };
        return media;
    }
    function setSocialBannerMedia(value, isVideoHint) {
        var url = safeImageUrl(value);
        var media = element('social-profile-banner-image');
        if (!media) return;
        var isVideo = !!url && (!!isVideoHint || isVideoUrl(url));
        if (url && media.tagName !== (isVideo ? 'VIDEO' : 'IMG')) {
            var replacement = document.createElement(isVideo ? 'video' : 'img');
            replacement.id = 'social-profile-banner-image';
            replacement.className = media.className;
            replacement.style.cssText = media.style.cssText;
            if (isVideo) {
                replacement.autoplay = true;
                replacement.loop = true;
                replacement.muted = true;
                replacement.playsInline = true;
                replacement.preload = 'metadata';
                replacement.dataset.economyHeartbeatIgnore = 'true';
            } else {
                replacement.alt = '';
            }
            media.replaceWith(replacement);
            media = replacement;
        }
        var bannerContainer = media.parentElement;
        media.onerror = function () {
            media.style.display = 'none';
            if (bannerContainer) bannerContainer.classList.add('is-empty');
        };
        if (url) {
            media.src = url;
            media.style.display = 'block';
            if (bannerContainer) bannerContainer.classList.remove('is-empty');
        } else {
            media.style.display = 'none';
            media.removeAttribute('src');
            if (bannerContainer) bannerContainer.classList.add('is-empty');
        }
    }

    function appendCosmeticLayer(avatar, itemId, category, prefix) {
        if (!avatar) return;
        prefix = prefix || 'social-cosmetic-layer';
        var media = createCosmeticMedia(itemId, category, prefix + ' ' + prefix + '-' + category);
        if (media) avatar.appendChild(media);
    }

    function isFriendsSectionVisible() {
        return element('tab-profile').style.display !== 'none'
            && element('profile-section-friends').style.display !== 'none';
    }
    function selectProfileSection(section) {
        if (!['overview', 'quests', 'achievements', 'shop', 'inventory', 'friends'].includes(section)) return;
        var target = element('profile-section-' + section);
        if (!target) return;

        ['overview', 'quests', 'achievements', 'shop', 'inventory', 'friends'].forEach(function (name) {
            var isActive = name === section;
            element('profile-section-' + name).style.display = isActive ? 'block' : 'none';
            var button = document.querySelector('[data-profile-section="' + name + '"]');
            if (!button) return;
            button.classList.toggle('active', isActive);
            if (isActive) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        });
        window.dispatchEvent(new CustomEvent('yamikoe-profile-section', { detail: { section: section } }));
    }
    function openProfileSection(section) {
        currentUser = window.YamikoeSupabase.getCurrentUser();
        if (!currentUser) {
            requestedProfileSectionAfterAuth = section;
            window.openAuthModal('login');
            return;
        }
        window.switchTab('profile');
        selectProfileSection(section);
    }
    function supabase() {
        if (!window.YamikoeSupabase) throw new Error('Сервис аккаунтов ещё не загружен.');
        return window.YamikoeSupabase.getClient();
    }
    function reportError(error, action) {
        console.error('[Social] Не удалось ' + action + ': ' + String(error && error.message || error), error);
        setMessage('social-error', (error && error.message) || 'Не удалось ' + action + '. Проверьте SQL-схему Supabase и подключение.', true);
    }
    function presenceLabel(isOnline) {
        return isOnline ? 'В сети' : 'Не в сети';
    }
    function setProfileBackground(container, color) {
        var normalized = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#9b5cff';
        var rgb = [
            parseInt(normalized.slice(1, 3), 16),
            parseInt(normalized.slice(3, 5), 16),
            parseInt(normalized.slice(5, 7), 16)
        ].join(', ');
        container.style.setProperty('--profile-bg-rgb', rgb);
    }

    var ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
    var ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

    // ---------- Аватар ----------
    function makeAvatar(profile, className, layerPrefix) {
        var avatar = document.createElement('span');
        avatar.className = className || 'msgr-avatar';
        var url = profile && /^https?:\/\//i.test(profile.avatar_url || '') ? profile.avatar_url : '';
        if (url) {
            var image = document.createElement('img');
            image.src = url;
            image.alt = '';
            image.referrerPolicy = 'no-referrer';
            image.onerror = function () {
                image.remove();
                if (!avatar.querySelector('b')) {
                    var letter = document.createElement('b');
                    letter.textContent = String(profile && profile.username || '?').trim().charAt(0).toUpperCase();
                    avatar.insertBefore(letter, avatar.firstChild);
                }
            };
            avatar.appendChild(image);
        } else {
            var initial = document.createElement('b');
            initial.textContent = String(profile && profile.username || '?').trim().charAt(0).toUpperCase();
            avatar.appendChild(initial);
        }
        if (profile) {
            appendCosmeticLayer(avatar, profile.equipped_avatar_frame, 'frame', layerPrefix);
            appendCosmeticLayer(avatar, profile.equipped_effect, 'effect', layerPrefix);
        }
        return avatar;
    }

    function findRelation(userId) {
        return overview.find(function (item) { return item.user_id === userId; }) || null;
    }
    function makeButton(text, action, id, className) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = className || 'profile-action-btn profile-secondary-btn';
        button.textContent = text;
        button.dataset.socialAction = action;
        if (id) button.dataset.id = id;
        return button;
    }

    // ---------- Форматирование времени ----------
    function toDate(value) {
        if (!value) return null;
        var date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }

    function formatClock(date) {
        return date ? date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    }

    function startOfDay(date) {
        return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    }

    function formatDayLabel(date) {
        var days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
        if (days === 0) return 'Сегодня';
        if (days === 1) return 'Вчера';
        var sameYear = date.getFullYear() === new Date().getFullYear();
        return date.toLocaleDateString('ru-RU', sameYear
            ? { day: 'numeric', month: 'long' }
            : { day: 'numeric', month: 'long', year: 'numeric' });
    }

    function formatListTime(value) {
        var date = toDate(value);
        if (!date) return '';
        var days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86400000);
        if (days <= 0) return formatClock(date);
        if (days === 1) return 'Вчера';
        if (days < 7) return date.toLocaleDateString('ru-RU', { weekday: 'short' }).replace('.', '');
        return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
    }

    // ---------- Строки списка ----------
    // opts: { kind, relation, sub, subClass, time, unread, active, actions: [{ text, name, className, icon, label }] }
    function makeRow(profile, opts) {
        var profileId = profile.id || profile.user_id || '';
        var row = document.createElement('div');
        row.className = 'msgr-row' + (opts.active ? ' is-active' : '');
        row.dataset.userId = profileId;
        row.dataset.kind = opts.kind;
        row.tabIndex = 0;
        row.setAttribute('role', 'button');

        var avatar = makeAvatar(profile, 'msgr-avatar' + (profile.is_online ? ' is-online' : ''));
        row.appendChild(avatar);

        var body = document.createElement('div');
        body.className = 'msgr-row-body';
        var top = document.createElement('div');
        top.className = 'msgr-row-line';
        var name = document.createElement('span');
        name.className = 'msgr-row-name';
        name.textContent = profile.username || 'Пользователь';
        top.appendChild(name);
        if (opts.time) {
            var time = document.createElement('span');
            time.className = 'msgr-row-time';
            time.textContent = opts.time;
            top.appendChild(time);
        }
        var bottom = document.createElement('div');
        bottom.className = 'msgr-row-line';
        var sub = document.createElement('span');
        sub.className = 'msgr-row-sub' + (opts.subClass ? ' ' + opts.subClass : '');
        sub.textContent = opts.sub || '';
        bottom.appendChild(sub);
        if (opts.unread > 0) {
            var badge = document.createElement('span');
            badge.className = 'msgr-unread';
            badge.textContent = opts.unread > 99 ? '99+' : String(opts.unread);
            bottom.appendChild(badge);
        }
        body.append(top, bottom);
        row.appendChild(body);

        if (opts.actions && opts.actions.length) {
            var actions = document.createElement('div');
            actions.className = 'msgr-row-actions';
            opts.actions.forEach(function (action) {
                var targetId = action.name === 'accept-request' || action.name === 'reject-request'
                    ? opts.relation && opts.relation.friendship_id
                    : profileId;
                var button = document.createElement('button');
                button.type = 'button';
                button.className = 'msgr-mini-btn' + (action.className ? ' ' + action.className : '');
                button.dataset.socialAction = action.name;
                if (targetId) button.dataset.id = targetId;
                if (action.icon) {
                    button.innerHTML = action.icon;
                    button.setAttribute('aria-label', action.label || action.text || '');
                    button.title = action.label || action.text || '';
                } else {
                    button.textContent = action.text;
                }
                if (action.disabled) button.disabled = true;
                actions.appendChild(button);
            });
            row.appendChild(actions);
        }
        return row;
    }

    function emptyBlock(title, text) {
        var box = document.createElement('div');
        box.className = 'msgr-list-empty';
        var strong = document.createElement('strong');
        strong.textContent = title;
        box.appendChild(strong);
        if (text) {
            var span = document.createElement('span');
            span.textContent = text;
            box.appendChild(span);
        }
        return box;
    }

    function previewText(item) {
        return item.last_message_preview || 'Начните переписку';
    }

    function acceptedChats() {
        return overview.filter(function (item) { return item.status === 'accepted'; }).sort(function (a, b) {
            var at = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
            var bt = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
            if (at !== bt) return bt - at;
            return String(a.username || '').localeCompare(String(b.username || ''), 'ru');
        });
    }

    function setCounter(id, value) {
        var target = element(id);
        if (!target) return;
        target.textContent = value > 99 ? '99+' : String(value);
        target.classList.toggle('is-visible', value > 0);
    }

    function globalWanted(chatsCount) {
        if (listFilter !== 'all') return false;
        if (listTerm.length >= 2) return true;
        if (listTerm.length === 1) return false;
        return searchFocused || chatsCount === 0;
    }

    // ---------- Рендер списка (чаты + заявки + глобальный поиск) ----------
    function renderList() {
        var term = listTerm.toLowerCase();
        var incoming = overview.filter(function (item) { return item.status === 'pending' && !item.is_requester; });
        var outgoing = overview.filter(function (item) { return item.status === 'pending' && item.is_requester; });
        var chats = acceptedChats();
        var matches = function (item) {
            return !term
                || String(item.username || '').toLowerCase().indexOf(term) !== -1
                || String(item.last_message_preview || '').toLowerCase().indexOf(term) !== -1;
        };

        setCounter('msgr-unread-total', chats.filter(function (item) { return Number(item.unread_count) > 0; }).length);
        setCounter('msgr-requests-total', incoming.length);

        // Заявки
        var requestItems = listFilter === 'requests' ? incoming.concat(outgoing)
            : listFilter === 'all' ? incoming : [];
        requestItems = requestItems.filter(matches);
        var requestsBox = element('social-requests');
        requestsBox.replaceChildren();
        element('social-requests-block').hidden = !requestItems.length;
        requestItems.forEach(function (item) {
            var actions = item.is_requester
                ? [{ text: 'Отменить', name: 'reject-request', className: 'is-ghost' }]
                : [
                    { icon: ICON_CHECK, label: 'Принять', name: 'accept-request', className: 'is-primary is-round' },
                    { icon: ICON_CLOSE, label: 'Отклонить', name: 'reject-request', className: 'is-ghost is-round' }
                ];
            requestsBox.appendChild(makeRow(item, {
                kind: 'request',
                relation: item,
                sub: item.is_requester ? 'Заявка отправлена' : 'Хочет добавить вас в друзья',
                actions: actions
            }));
        });

        // Чаты
        var chatItems = listFilter === 'requests' ? [] : chats.filter(matches).filter(function (item) {
            return listFilter !== 'unread' || Number(item.unread_count) > 0;
        });
        var chatsBox = element('social-friends');
        chatsBox.replaceChildren();
        chatItems.forEach(function (item) {
            chatsBox.appendChild(makeRow(item, {
                kind: 'chat',
                relation: item,
                sub: previewText(item),
                subClass: item.last_message_preview ? '' : 'is-draft',
                time: formatListTime(item.last_message_at),
                unread: Number(item.unread_count) || 0,
                active: !!activeFriend && activeFriend.user_id === item.user_id
            }));
        });

        var emptyBox = element('msgr-chats-empty');
        emptyBox.replaceChildren();
        var emptyNode = null;
        if (!chatItems.length && !requestItems.length) {
            if (listFilter === 'requests') emptyNode = emptyBlock('Заявок нет', 'Здесь появятся входящие и отправленные заявки в друзья.');
            else if (listFilter === 'unread') emptyNode = emptyBlock('Нет непрочитанных', 'Все сообщения прочитаны.');
            else if (!term && !chats.length) emptyNode = emptyBlock('Пока нет чатов', 'Найдите друзей через поиск — введите никнейм или выберите из списка ниже.');
            else if (term && !globalWanted(chats.length)) emptyNode = emptyBlock('Ничего не найдено', 'Введите не менее двух символов, чтобы искать по всем пользователям.');
        }
        if (emptyNode) emptyBox.appendChild(emptyNode);
        emptyBox.hidden = !emptyNode;

        syncGlobal(chats.length);
    }

    function renderOverview() {
        renderList();
    }

    // ---------- Глобальный поиск ----------
    function syncGlobal(chatsCount) {
        var wanted = globalWanted(chatsCount === undefined ? acceptedChats().length : chatsCount);
        element('msgr-global').hidden = !wanted;
        if (!wanted) {
            globalKey = null;
            return;
        }
        element('msgr-global-title').textContent = listTerm ? 'Глобальный поиск' : 'Люди на Yamikoe';
        if (globalKey !== listTerm) {
            globalKey = listTerm;
            globalLoaded = false;
            if (searchTimer) window.clearTimeout(searchTimer);
            var term = listTerm;
            searchTimer = window.setTimeout(function () {
                runSearch(term).catch(function (error) { reportError(error, 'найти пользователей'); });
            }, term ? 250 : 0);
        } else if (globalLoaded) {
            renderSearchResults(globalUsers, globalCanMore);
        }
    }

    function refreshGlobal() {
        globalKey = null;
        syncGlobal();
    }

    function renderSearchResults(users, canLoadMore) {
        var container = element('social-search-results');
        container.replaceChildren();
        var shown = users.filter(function (user) {
            var relation = findRelation(user.id);
            return !(relation && relation.status === 'accepted');
        });
        if (!shown.length) {
            container.appendChild(users.length
                ? emptyBlock('Это ваши друзья', 'Все найденные пользователи уже есть в списке чатов выше.')
                : emptyBlock(catalogQuery ? 'Никого не нашли' : 'Пока никого нет',
                    catalogQuery ? 'Проверьте никнейм — поиск идёт по части имени.' : 'Каталог пользователей пуст.'));
            return;
        }
        shown.forEach(function (user) {
            var relation = findRelation(user.id);
            var actions;
            var sub = presenceLabel(user.is_online);
            if (relation && relation.status === 'pending' && relation.is_requester) {
                actions = [{ text: 'Отправлено', name: 'noop', className: 'is-ghost', disabled: true }];
            } else if (relation && relation.status === 'pending') {
                actions = [
                    { icon: ICON_CHECK, label: 'Принять', name: 'accept-request', className: 'is-primary is-round' },
                    { icon: ICON_CLOSE, label: 'Отклонить', name: 'reject-request', className: 'is-ghost is-round' }
                ];
                sub = 'Хочет добавить вас в друзья';
            } else {
                actions = [{ text: 'Добавить', name: 'send-request', className: 'is-primary' }];
            }
            container.appendChild(makeRow(user, {
                kind: 'global',
                relation: relation,
                sub: sub,
                subClass: user.is_online ? 'is-online' : '',
                actions: actions
            }));
        });
        if (canLoadMore) {
            var more = makeButton('Показать ещё', 'catalog-more', '', 'msgr-mini-btn msgr-more');
            container.appendChild(more);
        }
    }

    // ---------- Правая колонка ----------
    function showPane(name) {
        element('social-chat-empty').style.display = name === 'empty' ? 'flex' : 'none';
        element('social-profile-view').style.display = name === 'profile' ? 'flex' : 'none';
        element('social-chat-active').style.display = name === 'chat' ? 'flex' : 'none';
        setChatLayoutOpen(name !== 'empty');
    }

    function setChatLayoutOpen(isOpen) {
        element('friends-content').classList.toggle('is-chat-open', !!isOpen);
        document.body.classList.toggle('social-chat-open', !!isOpen);
    }

    function setPublicAvatar(profile) {
        var wrap = element('social-profile-avatar');
        var image = element('social-profile-avatar-image');
        var fallback = element('social-profile-avatar-fallback');
        wrap.querySelectorAll('.profile-cosmetic-layer').forEach(function (layer) { layer.remove(); });
        var url = safeImageUrl(profile.avatar_url);
        fallback.textContent = String(profile.username || '?').trim().charAt(0).toUpperCase();
        image.onerror = function () {
            image.style.display = 'none';
            fallback.style.display = '';
        };
        if (url) {
            image.src = url;
            image.style.display = 'block';
            fallback.style.display = 'none';
        } else {
            image.removeAttribute('src');
            image.style.display = 'none';
            fallback.style.display = '';
        }
        appendCosmeticLayer(wrap, profile.equipped_avatar_frame, 'frame', 'profile-cosmetic-layer');
        appendCosmeticLayer(wrap, profile.equipped_effect, 'effect', 'profile-cosmetic-layer');
    }

    function profileButton(text, action, id, secondary, disabled) {
        var button = makeButton(text, action, id, 'profile-action-btn' + (secondary ? ' profile-secondary-btn' : ''));
        if (disabled) button.disabled = true;
        return button;
    }

    // Публичный профиль: та же карточка, что и «Мой профиль»
    function renderPublicProfile(profile) {
        activePublicProfile = profile;
        element('social-profile-back-label').textContent = activeFriend ? 'Назад к чату' : 'Назад';
        setProfileBackground(element('social-profile-card'), profile.accent_color);
        setPublicAvatar(profile);
        element('social-profile-username').textContent = profile.username || 'Пользователь';
        var presence = element('social-profile-presence');
        presence.textContent = presenceLabel(profile.is_online);
        presence.classList.toggle('is-online', !!profile.is_online);
        element('social-profile-status').textContent = presenceLabel(profile.is_online);

        var relation = findRelation(profile.id);
        var relationText = 'Не в друзьях';
        if (relation && relation.status === 'accepted') relationText = 'Друзья';
        else if (relation && relation.status === 'pending' && relation.is_requester) relationText = 'Заявка отправлена';
        else if (relation && relation.status === 'pending') relationText = 'Хочет дружить';
        element('social-profile-relation').textContent = relationText;
        element('social-profile-bio').textContent = profile.bio || 'Пользователь не добавил описание.';

        var economy = window.YamikoeEconomy;
        if (economy && typeof economy.renderProfileBadges === 'function') {
            economy.renderProfileBadges(element('social-profile-badges'), profile.equipped_badges);
        }

        var equippedBanner = cosmeticMedia(profile.equipped_banner, 'banner');
        setSocialBannerMedia(equippedBanner.url || safeImageUrl(profile.banner_url), equippedBanner.url ? equippedBanner.isVideo : false);

        var actions = element('social-profile-actions');
        actions.replaceChildren();
        if (relation && relation.status === 'accepted') {
            actions.appendChild(profileButton('Написать', 'open-chat', profile.id));
        } else if (relation && relation.status === 'pending' && relation.is_requester) {
            actions.appendChild(profileButton('Заявка отправлена', 'noop', profile.id, true, true));
            actions.appendChild(profileButton('Отменить', 'reject-request', relation.friendship_id, true));
        } else if (relation && relation.status === 'pending') {
            actions.appendChild(profileButton('Принять', 'accept-request', relation.friendship_id));
            actions.appendChild(profileButton('Отклонить', 'reject-request', relation.friendship_id, true));
        } else {
            actions.appendChild(profileButton('Добавить в друзья', 'send-request', profile.id));
        }
        showPane('profile');
    }

    async function openPublicProfile(userId) {
        var result = await supabase().rpc('get_public_social_profile', { target_user_id: userId });
        if (result.error) throw result.error;
        var profile = result.data && result.data[0];
        if (!profile) throw new Error('Профиль не найден или недоступен.');
        renderPublicProfile(profile);
    }

    function closePublicProfile() {
        activePublicProfile = null;
        showPane(activeFriend ? 'chat' : 'empty');
        renderList();
    }

    async function refreshOverview() {
        var result = await supabase().rpc('get_social_overview');
        if (result.error) throw result.error;
        overview = result.data || [];
        renderList();
        if (activePublicProfile) renderPublicProfile(activePublicProfile);
        if (activeFriend) {
            var fresh = overview.find(function (item) {
                return item.user_id === activeFriend.user_id && item.status === 'accepted';
            });
            if (!fresh) closeChat();
            else {
                activeFriend = fresh;
                updateChatHeader();
            }
        }
    }

    function updateChatHeader() {
        if (!activeFriend) return;
        var avatar = element('social-chat-avatar');
        avatar.className = 'msgr-avatar is-md' + (activeFriend.is_online ? ' is-online' : '');
        var rendered = makeAvatar(activeFriend, 'msgr-avatar');
        avatar.replaceChildren();
        while (rendered.firstChild) avatar.appendChild(rendered.firstChild);
        element('social-chat-username').textContent = activeFriend.username || 'Пользователь';
        var status = element('social-chat-presence');
        status.textContent = presenceLabel(activeFriend.is_online).toLowerCase();
        status.classList.toggle('is-online', !!activeFriend.is_online);
    }

    function closeChat() {
        activeFriend = null;
        activePublicProfile = null;
        lastMessageId = null;
        showPane('empty');
        if (messageTimer) window.clearInterval(messageTimer);
        messageTimer = null;
        closeAttachMenu();
        updateSharePreview();
        renderList();
    }

    function resetMessageRender() {
        renderedMeta = { day: '', sender: null, time: 0, lastEl: null };
    }

    async function openChat(userId) {
        var friend = overview.find(function (item) {
            return item.user_id === userId && item.status === 'accepted';
        });
        if (!friend) return;
        activeFriend = friend;
        activePublicProfile = null;
        searchFocused = false;
        lastMessageId = null;
        showPane('chat');
        element('social-messages').replaceChildren();
        resetMessageRender();
        updateChatHeader();
        updateSharePreview();
        updateSendState();
        renderList();
        renderCachedMessages(currentUser.id, friend.user_id);
        if (window.matchMedia && window.matchMedia('(min-width: 769px)').matches) {
            element('social-message-input').focus();
        }
        try {
            await loadMessages();
        } catch (error) {
            reportError(error, 'загрузить переписку');
        }
        if (messageTimer) window.clearInterval(messageTimer);
        messageTimer = window.setInterval(function () {
            if (!isFriendsSectionVisible() || element('social-chat-active').style.display === 'none') return;
            loadMessages().catch(function (error) { reportError(error, 'обновить переписку'); });
        }, 5000);
    }

    function renderShareCard(share) {
        var card = document.createElement('div');
        card.className = 'msgr-share';
        var imageUrl = safeImageUrl(share.poster_url);
        if (imageUrl) {
            var image = document.createElement('img');
            image.src = imageUrl;
            image.alt = '';
            image.loading = 'lazy';
            image.referrerPolicy = 'no-referrer';
            card.appendChild(image);
        }
        var details = document.createElement('div');
        details.className = 'msgr-share-body';
        var title = document.createElement('strong');
        title.textContent = share.title || 'Аниме';
        var subtitle = document.createElement('span');
        subtitle.textContent = share.kind === 'episode' ? 'Серия ' + share.episode : 'Аниме';
        details.append(title, subtitle);
        var openButton = makeButton(
            share.kind === 'episode' ? 'Смотреть серию' : 'Открыть аниме',
            share.kind === 'episode' ? 'play-shared' : 'open-shared-anime',
            '',
            'social-play-shared'
        );
        openButton.dataset.animeId = share.id;
        openButton.dataset.animeTitle = share.title;
        openButton.dataset.animePoster = share.poster_url || '';
        if (share.kind === 'episode') openButton.dataset.episode = String(share.episode);
        details.appendChild(openButton);
        card.appendChild(details);
        return card;
    }

    // ---------- Сообщения ----------
    function appendMessage(message) {
        var list = element('social-messages');
        var hint = list.querySelector('.msgr-chat-hint');
        if (hint) hint.remove();
        var mine = message.sender_id === currentUser.id;
        var date = toDate(message.created_at);

        var dayKey = date ? date.toDateString() : '';
        if (dayKey && renderedMeta.day !== dayKey) {
            var separator = document.createElement('div');
            separator.className = 'msgr-day';
            var label = document.createElement('span');
            label.textContent = formatDayLabel(date);
            separator.appendChild(label);
            list.appendChild(separator);
            renderedMeta.day = dayKey;
            renderedMeta.sender = null;
        }

        var stamp = date ? date.getTime() : 0;
        var continues = renderedMeta.sender === message.sender_id
            && renderedMeta.lastEl
            && stamp - renderedMeta.time < 5 * 60 * 1000;
        if (continues) renderedMeta.lastEl.classList.remove('is-end');

        var hasImage = !!(message.media_path || message.localImageUrl);
        var hasShare = !!message.share_data;
        var bubble = document.createElement('article');
        bubble.className = 'msgr-msg is-end' + (mine ? ' is-mine' : '') + (continues ? '' : ' is-start');
        if (message.optimistic) bubble.classList.add('is-pending');
        if (hasImage) bubble.classList.add('has-media');
        if (hasShare) bubble.classList.add('has-share');
        if (message.id) bubble.dataset.messageId = message.id;

        var metaText = message.optimistic ? 'отправка…' : formatClock(date);
        var inlineMeta = !!message.body && !hasImage && !hasShare;
        if (hasImage) {
            var image = document.createElement('img');
            image.className = 'msgr-img';
            image.alt = 'Изображение из переписки';
            image.loading = 'lazy';
            if (message.localImageUrl) image.src = message.localImageUrl;
            bubble.appendChild(image);
            if (message.media_path) {
                supabase().storage.from('friend-chat-media')
                    .createSignedUrl(message.media_path, 3600)
                    .then(function (result) {
                        if (result.error) throw result.error;
                        image.src = result.data.signedUrl;
                    })
                    .catch(function (error) {
                        console.error('[Social] Не удалось получить изображение сообщения:', error);
                        image.alt = 'Изображение недоступно';
                    });
            }
        }
        if (hasShare) bubble.appendChild(renderShareCard(message.share_data));
        if (message.body) {
            var text = document.createElement('p');
            text.className = 'msgr-text';
            text.textContent = message.body;
            if (inlineMeta) {
                var inline = document.createElement('span');
                inline.className = 'msgr-meta';
                inline.textContent = metaText;
                text.appendChild(inline);
            }
            bubble.appendChild(text);
        }
        if (!inlineMeta) {
            var meta = document.createElement('span');
            meta.className = 'msgr-meta';
            meta.textContent = metaText;
            bubble.appendChild(meta);
        }
        list.appendChild(bubble);
        renderedMeta.sender = message.sender_id;
        renderedMeta.time = stamp;
        renderedMeta.lastEl = bubble;
    }

    function renderMessages(messages) {
        var list = element('social-messages');
        list.replaceChildren();
        resetMessageRender();
        messages.forEach(appendMessage);
        if (!messages.length) {
            var hint = document.createElement('div');
            hint.className = 'msgr-chat-hint';
            hint.textContent = 'Сообщений пока нет. Напишите первым!';
            list.appendChild(hint);
        }
        list.scrollTop = list.scrollHeight;
    }

    function messageCacheKey(me, friendId) {
        return 'ymk_chat_v1_' + me + '_' + friendId;
    }
    function saveMessageCache(me, friendId, messages) {
        try {
            localStorage.setItem(messageCacheKey(me, friendId), JSON.stringify(messages.slice(-150)));
        } catch (error) {
            console.warn('[Social] Не удалось сохранить локальный кэш переписки:', error);
        }
    }

    function renderCachedMessages(me, friendId) {
        try {
            var cached = JSON.parse(localStorage.getItem(messageCacheKey(me, friendId)) || '[]');
            if (!Array.isArray(cached) || !cached.length) return;
            renderMessages(cached);
            lastMessageId = cached[cached.length - 1].id;
        } catch (error) {
            console.warn('[Social] Не удалось прочитать локальный кэш переписки:', error);
        }
    }

    function showImageLightbox(url) {
        if (!safeImageUrl(url) && !String(url || '').startsWith('blob:')) return;
        element('social-image-lightbox-image').src = url;
        element('social-image-lightbox').style.display = 'flex';
    }
    function closeImageLightbox() {
        element('social-image-lightbox').style.display = 'none';
        element('social-image-lightbox-image').removeAttribute('src');
    }

    // ---------- Вложения (картинка / аниме / серия) ----------
    function syncChips() {
        var hasImage = !!pendingImage;
        var hasShare = !!(pendingShare && activeFriend);
        element('social-chips').classList.toggle('has-chips', hasImage || hasShare);
    }

    function setPendingImage(file) {
        if (pendingImageUrl) URL.revokeObjectURL(pendingImageUrl);
        pendingImage = file || null;
        pendingImageUrl = pendingImage ? URL.createObjectURL(pendingImage) : null;
        var preview = element('social-image-preview');
        preview.replaceChildren();
        preview.className = pendingImage ? 'msgr-chip' : '';
        preview.style.display = pendingImage ? 'flex' : 'none';
        if (pendingImage) {
            var image = document.createElement('img');
            image.src = pendingImageUrl;
            image.alt = 'Предпросмотр изображения';
            var text = document.createElement('div');
            text.className = 'msgr-chip-text';
            var name = document.createElement('strong');
            name.textContent = pendingImage.name || 'Изображение';
            var size = document.createElement('span');
            size.textContent = 'Изображение · ' + (pendingImage.size / 1024 / 1024 >= 1
                ? (pendingImage.size / 1024 / 1024).toFixed(1) + ' МБ'
                : Math.max(1, Math.round(pendingImage.size / 1024)) + ' КБ');
            text.append(name, size);
            var remove = makeButton('', 'remove-image', '', 'msgr-icon-btn');
            remove.innerHTML = ICON_CLOSE;
            remove.setAttribute('aria-label', 'Убрать изображение');
            preview.append(image, text, remove);
        }
        syncChips();
        updateSendState();
    }

    function updateSharePreview() {
        var share = pendingShare;
        var chip = element('social-share-preview');
        chip.replaceChildren();
        var inChat = !!(share && activeFriend);
        chip.className = inChat ? 'msgr-chip' : '';
        chip.style.display = inChat ? 'flex' : 'none';
        if (inChat) {
            var poster = safeImageUrl(share.poster_url);
            if (poster) {
                var image = document.createElement('img');
                image.src = poster;
                image.alt = '';
                image.referrerPolicy = 'no-referrer';
                chip.appendChild(image);
            }
            var text = document.createElement('div');
            text.className = 'msgr-chip-text';
            var title = document.createElement('strong');
            title.textContent = share.title;
            var sub = document.createElement('span');
            sub.textContent = share.kind === 'episode' ? 'Серия ' + share.episode + ' · будет отправлена' : 'Аниме · будет отправлено';
            text.append(title, sub);
            var remove = makeButton('', 'clear-share', '', 'msgr-icon-btn');
            remove.innerHTML = ICON_CLOSE;
            remove.setAttribute('aria-label', 'Не отправлять');
            chip.append(text, remove);
        }
        // Баннер «выберите друга» над списком, пока чат не открыт
        var banner = element('msgr-forward');
        var forwarding = !!share && !activeFriend;
        banner.classList.toggle('is-visible', forwarding);
        element('msgr-forward-text').replaceChildren();
        if (forwarding) {
            var lead = document.createElement('span');
            lead.textContent = 'Выберите чат, чтобы отправить:';
            var name = document.createElement('strong');
            name.textContent = share.title + (share.kind === 'episode' ? ' · серия ' + share.episode : '');
            element('msgr-forward-text').append(lead, name);
        }
        syncChips();
        updateSendState();
    }

    function openFriendsWithShare(share) {
        pendingShare = share;
        var playerOverlay = element('player-overlay');
        if (playerOverlay && playerOverlay.style.display !== 'none' && typeof window.closePlayerOverlay === 'function') {
            window.closePlayerOverlay();
        }
        var releasePage = element('release-page');
        if (releasePage) releasePage.remove();
        window.openFriends();
        updateSharePreview();
    }

    function closeAttachMenu() {
        element('social-attachment-menu').classList.remove('is-open');
        element('social-attachment-toggle').setAttribute('aria-expanded', 'false');
    }

    function autosizeInput() {
        var input = element('social-message-input');
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 140) + 'px';
    }

    function updateSendState() {
        var hasContent = !!(element('social-message-input').value.trim() || pendingImage || (pendingShare && activeFriend));
        element('social-send-message').disabled = !hasContent;
    }

    async function runSearch(term) {
        var query = String(term || '').trim();
        var requestId = ++globalRequestId;
        if (query.length === 1) {
            element('social-search-results').replaceChildren();
            globalUsers = [];
            setMessage('social-status', '');
            return;
        }
        setMessage('social-status', query ? 'Ищем пользователей…' : '');
        await searchUsers(query, false, requestId);
        if (requestId === globalRequestId) setMessage('social-status', '');
    }

    async function loadMessages() {
        if (!activeFriend || loadingMessages) return;
        loadingMessages = true;
        try {
            var me = currentUser.id;
            var friendId = activeFriend.user_id;
            var filter = 'and(sender_id.eq.' + me + ',recipient_id.eq.' + friendId + '),and(sender_id.eq.' + friendId + ',recipient_id.eq.' + me + ')';
            var result = await supabase().from('friend_messages')
                .select('id, sender_id, recipient_id, body, share_data, media_path, created_at')
                .or(filter)
                .order('created_at', { ascending: false })
                .limit(150);
            if (result.error) throw result.error;
            if (!activeFriend || activeFriend.user_id !== friendId) return;
            var messages = (result.data || []).reverse();
            var newestId = messages.length ? messages[messages.length - 1].id : null;
            if (newestId !== lastMessageId || !messages.length) {
                renderMessages(messages);
                lastMessageId = newestId;
                saveMessageCache(me, friendId, messages);
            }
            var readResult = await supabase().rpc('mark_friend_messages_read', { friend_user_id: friendId });
            if (readResult.error) throw readResult.error;
            var friendRow = overview.find(function (item) { return item.user_id === friendId; });
            if (friendRow && activeFriend && activeFriend.user_id === friendId && Number(friendRow.unread_count) > 0) {
                friendRow.unread_count = 0;
                renderList();
            }
        } finally {
            loadingMessages = false;
        }
    }

    function getCurrentShare(forceAnime) {
        if (typeof currentAnime === 'undefined' || !currentAnime) return null;
        var id = String(currentAnime.id || '');
        var title = String(currentAnime.title || '').trim().slice(0, 200);
        if (!id || !title) return null;
        var episode = !forceAnime && typeof currentEpisodeNumber !== 'undefined' ? Number(currentEpisodeNumber) : 0;
        var share = {
            kind: Number.isInteger(episode) && episode > 0 ? 'episode' : 'anime',
            id: id.slice(0, 100),
            title: title,
            poster_url: safeImageUrl(currentAnime.poster_url || currentAnime.poster || '')
        };
        if (share.kind === 'episode') share.episode = episode;
        return share;
    }
    async function prepareChatImage(file) {
        if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
            throw new Error('Выберите изображение PNG, JPG или WebP.');
        }
        if (file.size > 8 * 1024 * 1024) throw new Error('Размер изображения не должен превышать 8 МБ.');
        if (typeof createImageBitmap !== 'function') throw new Error('Обработка изображений не поддерживается.');
        var bitmap = await createImageBitmap(file);
        var scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        var blob = await new Promise(function (resolve) {
            canvas.toBlob(resolve, 'image/webp', 0.84);
        });
        if (!blob) throw new Error('Не удалось подготовить изображение.');
        if (blob.size > 6 * 1024 * 1024) throw new Error('Подготовленное изображение превышает лимит 6 МБ.');
        return blob;
    }

    async function sendMessage(body, share, imageBlob) {
        if (!activeFriend) throw new Error('Сначала откройте чат с другом.');
        body = String(body || '').trim();
        if (!body && !share && !imageBlob) return;
        var friendId = activeFriend.user_id;
        var localImageUrl = imageBlob ? URL.createObjectURL(imageBlob) : '';
        var optimisticId = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        appendMessage({
            id: optimisticId,
            sender_id: currentUser.id,
            recipient_id: friendId,
            body: body,
            share_data: share || null,
            localImageUrl: localImageUrl,
            optimistic: true,
            created_at: new Date().toISOString()
        });
        element('social-messages').scrollTop = element('social-messages').scrollHeight;
        var payload = {
            sender_id: currentUser.id,
            recipient_id: friendId,
            body: body,
            share_data: share || null,
            media_path: null
        };
        var uploadedPath = null;
        var messageInserted = false;
        try {
            if (imageBlob) {
                imageBlob = await prepareChatImage(imageBlob);
                var path = currentUser.id + '/' + friendId + '/' + optimisticId.replace(/[^a-zA-Z0-9-]/g, '') + '.webp';
                var upload = await supabase().storage.from('friend-chat-media').upload(path, imageBlob, {
                    contentType: 'image/webp',
                    cacheControl: '3600',
                    upsert: false
                });
                if (upload.error) throw upload.error;
                payload.media_path = path;
                uploadedPath = path;
            }
            var result = await supabase().from('friend_messages')
                .insert(payload)
                .select('id, sender_id, recipient_id, body, share_data, media_path, created_at')
                .single();
            if (result.error) throw result.error;
            messageInserted = true;
            if (localImageUrl) URL.revokeObjectURL(localImageUrl);
            var pendingBubble = element('social-messages').querySelector('[data-message-id="' + optimisticId + '"]');
            if (pendingBubble) pendingBubble.remove();
            if (activeFriend && activeFriend.user_id === friendId) {
                appendMessage(result.data);
                element('social-messages').scrollTop = element('social-messages').scrollHeight;
                lastMessageId = result.data.id;
            }
            var cached;
            try {
                cached = JSON.parse(localStorage.getItem(messageCacheKey(currentUser.id, friendId)) || '[]');
            } catch (_error) {
                cached = [];
            }
            cached.push(result.data);
            saveMessageCache(currentUser.id, friendId, cached);
            try {
                await refreshOverview();
            } catch (overviewError) {
                reportError(overviewError, 'обновить список друзей');
            }
        } catch (error) {
            if (!messageInserted) {
                var failedBubble = element('social-messages').querySelector('[data-message-id="' + optimisticId + '"]');
                if (failedBubble) failedBubble.remove();
                if (localImageUrl) URL.revokeObjectURL(localImageUrl);
            }
            if (!messageInserted && uploadedPath) {
                var cleanup = await supabase().storage.from('friend-chat-media').remove([uploadedPath]);
                if (cleanup.error) console.error('[Social] Не удалось удалить незарегистрированное изображение:', cleanup.error);
            }
            throw error;
        }
    }

    async function handleSocialAction(event) {
        var button = event.target.closest('[data-social-action]');
        if (!button || button.disabled) return;
        var action = button.dataset.socialAction;
        var id = button.dataset.id;
        try {
            if (action === 'noop') return;
            if (action === 'open-profile') {
                await openPublicProfile(id);
                return;
            }
            if (action === 'catalog-more') {
                await searchUsers(catalogQuery, true, globalRequestId);
                return;
            }
            if (action === 'close-profile') {
                closePublicProfile();
                return;
            }
            if (action === 'open-chat') {
                var relation = findRelation(id);
                if (relation && relation.status === 'accepted') await openChat(id);
                return;
            }
            if (action === 'send-request') {
                var inserted = await supabase().from('friendships').insert({
                    requester_id: currentUser.id,
                    addressee_id: id,
                    status: 'pending'
                });
                if (inserted.error) throw inserted.error;
            } else if (action === 'accept-request') {
                var updated = await supabase().from('friendships')
                    .update({ status: 'accepted' })
                    .eq('id', id)
                    .eq('addressee_id', currentUser.id);
                if (updated.error) throw updated.error;
            } else if (action === 'reject-request') {
                var removed = await supabase().from('friendships').delete().eq('id', id);
                if (removed.error) throw removed.error;
            }
            setMessage('social-error', '');
            await refreshOverview();
            refreshGlobal();
            if (action === 'send-request') setMessage('social-status', 'Заявка отправлена.', false);
        } catch (error) {
            reportError(error, 'обновить список друзей');
        }
    }

    async function searchUsers(term, append, requestId) {
        setMessage('social-error', '');
        if (!append) {
            catalogQuery = String(term || '').trim();
            catalogOffset = 0;
        }
        var result = await supabase().rpc('list_social_users', {
            search_term: catalogQuery || null,
            result_offset: append ? catalogOffset : 0
        });
        if (result.error) throw result.error;
        if (requestId !== undefined && requestId !== globalRequestId) return; // пришёл устаревший ответ
        var users = result.data || [];
        catalogOffset = append ? catalogOffset + users.length : users.length;
        globalUsers = append ? globalUsers.concat(users) : users;
        globalCanMore = users.length === catalogPageSize;
        globalLoaded = true;
        renderSearchResults(globalUsers, globalCanMore);
    }

    async function openFriends() {
        if (!currentUser) {
            requestedProfileSectionAfterAuth = 'friends';
            window.openAuthModal('login');
            return;
        }
        openProfileSection('friends');
        element('friends-content').style.display = 'grid';
        setMessage('social-error', '');
        try {
            await refreshOverview();
            updateSharePreview();
        } catch (error) {
            reportError(error, 'загрузить друзей');
        }
    }

    function resetSearchUi() {
        listTerm = '';
        listFilter = 'all';
        searchFocused = false;
        globalKey = null;
        globalUsers = [];
        globalLoaded = false;
        catalogQuery = '';
        catalogOffset = 0;
        element('social-search-input').value = '';
        element('msgr-search-clear').classList.remove('is-visible');
        document.querySelectorAll('.msgr-filter').forEach(function (button) {
            var active = button.dataset.msgrFilter === 'all';
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-selected', String(active));
        });
    }

    function renderAuthState() {
        currentUser = window.YamikoeSupabase.getCurrentUser();
        var signedIn = !!currentUser;
        element('friends-content').style.display = signedIn ? 'grid' : 'none';
        if (!signedIn) {
            overview = [];
            closeChat();
            if (heartbeatTimer) window.clearInterval(heartbeatTimer);
            if (overviewTimer) window.clearInterval(overviewTimer);
            heartbeatTimer = overviewTimer = null;
            element('social-requests').replaceChildren();
            element('social-friends').replaceChildren();
            element('social-search-results').replaceChildren();
            resetSearchUi();
            return;
        }
        supabase().rpc('record_social_presence').then(function (result) {
            if (result.error) throw result.error;
        }).catch(function (error) { reportError(error, 'обновить сетевой статус'); });
        if (heartbeatTimer) window.clearInterval(heartbeatTimer);
        heartbeatTimer = window.setInterval(function () {
            if (window.YamikoeSupabase.getCurrentUser()) {
                supabase().rpc('record_social_presence').then(function (result) {
                    if (result.error) throw result.error;
                }).catch(function (error) { console.error('[Social] Не удалось обновить сетевой статус:', error); });
            }
        }, 60000);
        if (overviewTimer) window.clearInterval(overviewTimer);
        overviewTimer = window.setInterval(function () {
            if (isFriendsSectionVisible()) {
                refreshOverview().catch(function (error) { reportError(error, 'обновить список друзей'); });
            }
        }, 30000);
        if (requestedProfileSectionAfterAuth) {
            var requestedSection = requestedProfileSectionAfterAuth;
            requestedProfileSectionAfterAuth = null;
            window.setTimeout(function () {
                if (requestedSection === 'friends') openFriends();
                else {
                    window.switchTab('profile');
                    selectProfileSection(requestedSection);
                }
            }, 0);
        } else if (isFriendsSectionVisible()) {
            openFriends();
        }
    }

    function playSharedEpisode(share) {
        var videoAnime = typeof API !== 'undefined' ? API.findVideoAnime(share.id) : null;
        if (!videoAnime || !Array.isArray(videoAnime.episodes)) {
            setMessage('social-error', 'Эта серия больше недоступна в каталоге.', true);
            return;
        }
        var episode = videoAnime.episodes.find(function (item) {
            return Number(item.number) === Number(share.episode);
        });
        if (!episode) {
            setMessage('social-error', 'Не удалось найти эту серию в каталоге.', true);
            return;
        }
        currentAnime = Object.assign({}, videoAnime, {
            id: share.id,
            title: share.title,
            poster_url: share.poster_url || videoAnime.poster_url || videoAnime.poster || '',
            episodes: videoAnime.episodes.map(function (item) {
                return typeof item === 'number' ? { number: item } : item;
            })
        });
        window.playEpisode(Number(share.episode));
    }
    function installPlayerShareButton() {
        var controls = document.querySelector('.player-buttons-right');
        if (!controls || controls.querySelector('.social-player-share-btn')) return;
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'player-btn social-player-share-btn';
        button.title = 'Поделиться с другом';
        button.setAttribute('aria-label', 'Поделиться с другом');
        button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.7 6.6-4.4m-6.6 7 6.6 4.4"/></svg>';
        button.addEventListener('click', function () {
            var share = getCurrentShare();
            if (!share) {
                setMessage('social-error', 'Не удалось получить данные текущего аниме.', true);
                return;
            }
            openFriendsWithShare(share);
        });
        controls.appendChild(button);
    }
    function installTitleShareButton() {
        var page = element('release-page');
        var favoriteButton = page && page.querySelector('.fav-release-btn');
        if (!favoriteButton || page.querySelector('.social-title-share-btn')) return;
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'fav-release-btn social-title-share-btn';
        button.textContent = 'Поделиться';
        button.title = 'Поделиться аниме с другом';
        button.addEventListener('click', function () {
            var share = getCurrentShare(true);
            if (!share) {
                setMessage('social-error', 'Не удалось получить данные этого аниме.', true);
                return;
            }
            openFriendsWithShare(share);
        });
        favoriteButton.insertAdjacentElement('afterend', button);
    }
    function installAuthDeepLinkHandler() {
        if (!window.electronAPI || typeof window.electronAPI.onAuthDeepLink !== 'function') return;
        window.electronAPI.onAuthDeepLink(async function (link) {
            try {
                await window.YamikoeSupabase.handleAuthDeepLink(link);
                window.closeAuthModal();
                window.openProfile();
                selectProfileSection('overview');
                setMessage('profile-load-error', 'Почта подтверждена — вы вошли в аккаунт.', false);
            } catch (error) {
                console.error('[Auth] Не удалось подтвердить почту по ссылке:', error);
                window.openAuthModal('login');
                setMessage('auth-login-message', 'Не удалось подтвердить почту. ' + String(error && error.message || 'Запросите новое письмо.'), true);
            }
        });
    }

    function setFilter(filter) {
        listFilter = filter;
        searchFocused = false;
        document.querySelectorAll('.msgr-filter').forEach(function (button) {
            var active = button.dataset.msgrFilter === filter;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-selected', String(active));
        });
        renderList();
        element('msgr-list-scroll').scrollTop = 0;
    }

    function setSearchTerm(value) {
        listTerm = String(value || '').trim();
        element('msgr-search-clear').classList.toggle('is-visible', !!listTerm || searchFocused);
        renderList();
    }

    document.addEventListener('DOMContentLoaded', function () {
        var searchInput = element('social-search-input');

        // --- Поиск сверху: фильтрует свои чаты и ищет по всем пользователям ---
        element('social-search-form').addEventListener('submit', function (event) {
            event.preventDefault();
            setSearchTerm(searchInput.value);
            refreshGlobal();
        });
        searchInput.addEventListener('focus', function () {
            if (listFilter !== 'all') setFilter('all');
            searchFocused = true;
            element('msgr-search-clear').classList.add('is-visible');
            renderList();
        });
        searchInput.addEventListener('input', function () {
            setSearchTerm(searchInput.value);
        });
        searchInput.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') return;
            searchInput.value = '';
            searchFocused = false;
            setSearchTerm('');
            searchInput.blur();
        });
        element('msgr-search-clear').addEventListener('click', function () {
            searchInput.value = '';
            searchFocused = false;
            setSearchTerm('');
            element('msgr-search-clear').classList.remove('is-visible');
        });
        document.querySelectorAll('.msgr-filter').forEach(function (button) {
            button.addEventListener('click', function () { setFilter(button.dataset.msgrFilter); });
        });
        element('msgr-forward-cancel').addEventListener('click', function () {
            pendingShare = null;
            updateSharePreview();
        });

        // --- Клики по списку: кнопки, затем строки ---
        var listScroll = element('msgr-list-scroll');
        listScroll.addEventListener('click', function (event) {
            if (event.target.closest('[data-social-action]')) {
                handleSocialAction(event);
                return;
            }
            var row = event.target.closest('.msgr-row');
            if (!row || !row.dataset.userId) return;
            searchFocused = false;
            if (row.dataset.kind === 'chat') {
                openChat(row.dataset.userId);
            } else {
                openPublicProfile(row.dataset.userId).catch(function (error) {
                    reportError(error, 'открыть профиль пользователя');
                });
            }
        });
        listScroll.addEventListener('keydown', function (event) {
            if ((event.key === 'Enter' || event.key === ' ') && event.target.classList.contains('msgr-row')) {
                event.preventDefault();
                event.target.click();
            }
        });

        // --- Профиль и шапка чата ---
        element('social-profile-back').addEventListener('click', closePublicProfile);
        element('social-profile-actions').addEventListener('click', handleSocialAction);
        element('social-chat-back').addEventListener('click', closeChat);
        element('social-chat-profile-trigger').addEventListener('click', function () {
            if (!activeFriend) return;
            openPublicProfile(activeFriend.user_id).catch(function (error) {
                reportError(error, 'открыть профиль друга');
            });
        });

        // --- Отправка ---
        element('social-message-form').addEventListener('submit', async function (event) {
            event.preventDefault();
            var input = element('social-message-input');
            var body = input.value.trim();
            var share = pendingShare && activeFriend ? pendingShare : null;
            if (!body && !pendingImage && !share) return;
            var submit = element('social-send-message');
            submit.disabled = true;
            var image = pendingImage;
            try {
                // Карточка и картинка уходят отдельными сообщениями, текст — вместе с последним из них
                if (share && image) {
                    await sendMessage('', share, null);
                    pendingShare = null;
                    await sendMessage(body, null, image);
                } else {
                    await sendMessage(body, share, image);
                    if (share) pendingShare = null;
                }
                input.value = '';
                autosizeInput();
                setPendingImage(null);
                element('social-image-file').value = '';
                updateSharePreview();
                setMessage('social-error', '');
            } catch (error) {
                reportError(error, 'отправить сообщение');
            } finally {
                updateSendState();
            }
        });
        element('social-message-input').addEventListener('input', function () {
            autosizeInput();
            updateSendState();
        });
        element('social-message-input').addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                element('social-message-form').requestSubmit();
            }
        });

        // --- Меню вложений ---
        element('social-attachment-toggle').addEventListener('click', function (event) {
            event.stopPropagation();
            var menu = element('social-attachment-menu');
            var open = !menu.classList.contains('is-open');
            menu.classList.toggle('is-open', open);
            element('social-attachment-toggle').setAttribute('aria-expanded', String(open));
        });
        document.addEventListener('click', function (event) {
            if (!event.target.closest('#social-attachment-menu') && !event.target.closest('#social-attachment-toggle')) closeAttachMenu();
        });
        ['social-menu-share-anime', 'social-menu-share-episode'].forEach(function (id) {
            element(id).addEventListener('click', function () {
                var share = getCurrentShare(id === 'social-menu-share-anime');
                if (!share || (id === 'social-menu-share-episode' && share.kind !== 'episode')) {
                    setMessage('social-error', id === 'social-menu-share-episode'
                        ? 'Сначала откройте серию, которой хотите поделиться.'
                        : 'Сначала откройте аниме, которым хотите поделиться.', true);
                    closeAttachMenu();
                    return;
                }
                pendingShare = share;
                closeAttachMenu();
                setMessage('social-error', '');
                updateSharePreview();
            });
        });
        element('social-image-trigger').addEventListener('click', function () {
            closeAttachMenu();
            element('social-image-file').click();
        });
        element('social-image-file').addEventListener('change', function (event) {
            var file = event.target.files && event.target.files[0];
            if (file) setPendingImage(file);
        });
        element('social-chips').addEventListener('click', function (event) {
            var remove = event.target.closest('[data-social-action]');
            if (!remove) return;
            if (remove.dataset.socialAction === 'remove-image') {
                setPendingImage(null);
                element('social-image-file').value = '';
            } else if (remove.dataset.socialAction === 'clear-share') {
                pendingShare = null;
                updateSharePreview();
            }
        });

        // Перетаскивание и вставка картинок
        element('social-chat-active').addEventListener('dragover', function (event) {
            if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        });
        element('social-chat-active').addEventListener('drop', function (event) {
            var file = event.dataTransfer && Array.from(event.dataTransfer.files).find(function (item) {
                return /^image\/(png|jpeg|webp)$/.test(item.type);
            });
            if (!file) return;
            event.preventDefault();
            setPendingImage(file);
        });
        element('social-message-input').addEventListener('paste', function (event) {
            var items = event.clipboardData && event.clipboardData.items;
            if (!items) return;
            for (var index = 0; index < items.length; index += 1) {
                if (!/^image\/(png|jpeg|webp)$/.test(items[index].type)) continue;
                var file = items[index].getAsFile();
                if (file) {
                    setPendingImage(file);
                    event.preventDefault();
                    return;
                }
            }
        });

        // --- Клики внутри переписки ---
        element('social-messages').addEventListener('click', function (event) {
            var image = event.target.closest('.msgr-img');
            if (image && image.src) showImageLightbox(image.src);
            var button = event.target.closest('[data-social-action]');
            if (!button) return;
            if (button.dataset.socialAction === 'play-shared') {
                playSharedEpisode({
                    id: button.dataset.animeId,
                    title: button.dataset.animeTitle,
                    poster_url: button.dataset.animePoster,
                    episode: Number(button.dataset.episode)
                });
            } else if (button.dataset.socialAction === 'open-shared-anime') {
                if (typeof window.openAnimePage !== 'function') {
                    reportError(new Error('Страница аниме не загружена.'), 'открыть аниме');
                    return;
                }
                Promise.resolve(window.openAnimePage({ id: button.dataset.animeId }))
                    .catch(function (error) { reportError(error, 'открыть аниме'); });
            }
        });
        element('social-image-lightbox-close').addEventListener('click', closeImageLightbox);
        element('social-image-lightbox').addEventListener('click', function (event) {
            if (event.target === element('social-image-lightbox')) closeImageLightbox();
        });
        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape') return;
            if (element('social-image-lightbox').style.display !== 'none') closeImageLightbox();
            else closeAttachMenu();
        });
        document.querySelector('.profile-sidebar').addEventListener('click', function (event) {
            var button = event.target.closest('[data-profile-section]');
            if (!button) return;
            if (button.dataset.profileSection === 'friends') openFriends();
            else selectProfileSection(button.dataset.profileSection);
        });
        window.addEventListener('yamikoe-profile-section', function (event) {
            if (event.detail.section !== 'friends' && messageTimer) {
                window.clearInterval(messageTimer);
                messageTimer = null;
            }
        });
        window.addEventListener('yamikoe-auth-state', renderAuthState);
        installAuthDeepLinkHandler();
        window.openFriends = openFriends;
        window.openFriendsWithShare = openFriendsWithShare;
        window.openProfileSection = openProfileSection;
        window.selectProfileSection = selectProfileSection;
        if (window.YamikoeSupabase) renderAuthState();
        var observer = new MutationObserver(function () {
            installPlayerShareButton();
            installTitleShareButton();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        installPlayerShareButton();
        installTitleShareButton();
    });

    window.YamikoeSocial = {
        openFriends: openFriends,
        refresh: refreshOverview
    };
})(window, document);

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

    function isFriendsSectionVisible() {
        return element('tab-profile').style.display !== 'none'
            && element('profile-section-friends').style.display !== 'none';
    }

    function selectProfileSection(section) {
        if (section !== 'overview' && section !== 'quests' &&
            section !== 'achievements' && section !== 'friends') return;
        var target = element('profile-section-' + section);
        if (!target) return;

        ['overview', 'quests', 'achievements', 'friends'].forEach(function (name) {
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

    function makeAvatar(profile, className) {
        var avatar = document.createElement('span');
        avatar.className = className || 'social-avatar';
        var url = profile && /^https?:\/\//i.test(profile.avatar_url || '') ? profile.avatar_url : '';
        if (url) {
            var image = document.createElement('img');
            image.src = url;
            image.alt = '';
            image.referrerPolicy = 'no-referrer';
            avatar.appendChild(image);
        } else {
            avatar.textContent = String(profile && profile.username || '?').trim().charAt(0).toUpperCase();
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

    function makeUserRow(profile, relation, actions) {
        var row = document.createElement('div');
        row.className = 'social-user-row';
        row.dataset.userId = profile.id || profile.user_id || '';
        row.appendChild(makeAvatar(profile));

        var info = document.createElement('div');
        info.className = 'social-user-info';
        var name = document.createElement('strong');
        name.textContent = profile.username || 'Пользователь';
        var status = document.createElement('span');
        status.className = 'social-presence' + (profile.is_online ? ' is-online' : '');
        status.textContent = presenceLabel(profile.is_online);
        info.append(name, status);
        row.appendChild(info);

        actions.forEach(function (action) {
            var profileId = profile.id || profile.user_id;
            var targetId = action.name === 'accept-request' || action.name === 'reject-request'
                ? relation && relation.friendship_id
                : profileId;
            row.appendChild(makeButton(action.text, action.name, targetId, action.className));
        });
        return row;
    }

    function renderSearchResults(users, append, canLoadMore) {
        var container = element('social-search-results');
        if (!append) container.replaceChildren();
        var oldMoreButton = container.querySelector('.social-catalog-more');
        if (oldMoreButton) oldMoreButton.remove();
        if (!users.length && !append) {
            var empty = document.createElement('p');
            empty.className = 'social-empty';
            empty.textContent = catalogQuery ? 'Пользователи не найдены.' : 'Пока нет пользователей в каталоге.';
            container.appendChild(empty);
            return;
        }
        users.forEach(function (user) {
            var relation = findRelation(user.id);
            var actions = [{ text: 'Профиль', name: 'open-profile' }];
            if (relation && relation.status === 'accepted') {
                actions.push({ text: 'Чат', name: 'open-chat' });
            } else if (relation && relation.status === 'pending' && relation.is_requester) {
                actions.push({ text: 'Заявка отправлена', name: 'noop' });
            } else if (relation && relation.status === 'pending') {
                actions.push({ text: 'Принять', name: 'accept-request' }, { text: 'Отклонить', name: 'reject-request' });
            } else {
                actions.push({ text: 'Добавить в друзья', name: 'send-request' });
            }
            container.appendChild(makeUserRow(user, relation, actions));
        });
        if (canLoadMore) {
            container.appendChild(makeButton(
                'Показать ещё',
                'catalog-more',
                '',
                'profile-action-btn profile-secondary-btn social-catalog-more'
            ));
        }
    }

    function renderPublicProfile(profile) {
        activePublicProfile = profile;
        var avatar = element('social-profile-avatar');
        avatar.replaceChildren(makeAvatar(profile, 'social-avatar'));
        element('social-profile-username').textContent = profile.username || 'Пользователь';
        var presence = element('social-profile-presence');
        presence.textContent = presenceLabel(profile.is_online);
        presence.classList.toggle('is-online', !!profile.is_online);
        var badge = element('social-profile-badge');
        badge.textContent = profile.equipped_badge_title
            ? 'Достижение: ' + profile.equipped_badge_title
            : '';
        badge.style.display = badge.textContent ? 'inline-flex' : 'none';
        element('social-profile-bio').textContent = profile.bio || 'Пользователь не добавил описание.';

        var banner = element('social-profile-banner-image');
        var bannerUrl = safeImageUrl(profile.banner_url);
        banner.style.display = bannerUrl ? 'block' : 'none';
        if (bannerUrl) {
            banner.src = bannerUrl;
            banner.onerror = function () { banner.style.display = 'none'; };
        } else {
            banner.removeAttribute('src');
        }

        var actions = element('social-profile-actions');
        actions.replaceChildren();
        var relation = findRelation(profile.id);
        if (relation && relation.status === 'accepted') {
            actions.appendChild(makeButton('Открыть чат', 'open-chat', profile.id));
        } else if (relation && relation.status === 'pending' && relation.is_requester) {
            actions.appendChild(makeButton('Заявка отправлена', 'noop', profile.id));
        } else if (relation && relation.status === 'pending') {
            actions.appendChild(makeButton('Принять заявку', 'accept-request', relation.friendship_id));
            actions.appendChild(makeButton('Отклонить', 'reject-request', relation.friendship_id));
        } else {
            actions.appendChild(makeButton('Добавить в друзья', 'send-request', profile.id));
        }

        element('social-chat-empty').style.display = 'none';
        element('social-search-panel').style.display = 'none';
        element('social-chat-panel').style.display = 'flex';
        element('social-chat-active').style.display = 'none';
        element('social-profile-view').style.display = 'block';
        setChatLayoutOpen(true);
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
        element('social-profile-view').style.display = 'none';
        if (activeFriend) {
            element('social-chat-active').style.display = 'flex';
        } else {
            element('social-chat-panel').style.display = 'none';
            element('social-search-panel').style.display = 'block';
            setChatLayoutOpen(false);
        }
    }

    function renderOverview() {
        var requests = element('social-requests');
        var friends = element('social-friends');
        requests.replaceChildren();
        friends.replaceChildren();

        var incoming = overview.filter(function (item) { return item.status === 'pending' && !item.is_requester; });
        var outgoing = overview.filter(function (item) { return item.status === 'pending' && item.is_requester; });
        if (!incoming.length && !outgoing.length) {
            var noRequests = document.createElement('p');
            noRequests.className = 'social-empty';
            noRequests.textContent = 'Нет заявок.';
            requests.appendChild(noRequests);
        }

        incoming.concat(outgoing).forEach(function (item) {
            var actions = item.is_requester
                ? [{ text: 'Профиль', name: 'open-profile' }, { text: 'Отменить', name: 'reject-request' }]
                : [{ text: 'Профиль', name: 'open-profile' }, { text: 'Принять', name: 'accept-request' }, { text: 'Отклонить', name: 'reject-request' }];
            requests.appendChild(makeUserRow(item, item, actions));
        });

        var accepted = overview.filter(function (item) { return item.status === 'accepted'; });
        if (!accepted.length) {
            var noFriends = document.createElement('p');
            noFriends.className = 'social-empty';
            noFriends.textContent = 'Пока нет друзей.';
            friends.appendChild(noFriends);
        }
        accepted.forEach(function (item) {
            var row = makeUserRow(item, item, []);
            row.classList.add('social-friend-row');
            row.classList.toggle('is-active', !!activeFriend && activeFriend.user_id === item.user_id);
            var preview = document.createElement('span');
            preview.className = 'social-last-message';
            preview.textContent = item.last_message_preview || 'Начните переписку';
            var unread = Number(item.unread_count) || 0;
            if (unread > 0) {
                var unreadBadge = document.createElement('span');
                unreadBadge.className = 'social-unread-count';
                unreadBadge.textContent = unread > 99 ? '99+' : String(unread);
                row.appendChild(unreadBadge);
            }
            row.querySelector('.social-user-info').appendChild(preview);
            friends.appendChild(row);
        });
    }

    function setChatLayoutOpen(isOpen) {
        element('friends-content').classList.toggle('is-chat-open', !!isOpen);
        document.body.classList.toggle('social-chat-open', !!isOpen);
    }

    function setMobileSocialView(view) {
        if (view !== 'friends' && view !== 'search') return;
        element('friends-content').dataset.mobileView = view;
        document.querySelectorAll('.social-mobile-tab').forEach(function (button) {
            var isActive = button.dataset.socialMobileView === view;
            button.classList.toggle('active', isActive);
            button.setAttribute('aria-pressed', String(isActive));
        });
    }

    async function refreshOverview() {
        var result = await supabase().rpc('get_social_overview');
        if (result.error) throw result.error;
        overview = result.data || [];
        renderOverview();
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
        avatar.replaceChildren(makeAvatar(activeFriend, 'social-avatar-inner').firstChild || document.createTextNode(String(activeFriend.username || '?').charAt(0).toUpperCase()));
        element('social-chat-username').textContent = activeFriend.username || 'Пользователь';
        var status = element('social-chat-presence');
        status.textContent = presenceLabel(activeFriend.is_online);
        status.classList.toggle('is-online', !!activeFriend.is_online);
    }

    function closeChat() {
        activeFriend = null;
        activePublicProfile = null;
        setChatLayoutOpen(false);
        lastMessageId = null;
        element('social-chat-active').style.display = 'none';
        element('social-profile-view').style.display = 'none';
        element('social-chat-empty').style.display = 'flex';
        element('social-chat-panel').style.display = 'none';
        element('social-search-panel').style.display = 'block';
        if (messageTimer) window.clearInterval(messageTimer);
        messageTimer = null;
        renderOverview();
    }

    async function openChat(userId) {
        var friend = overview.find(function (item) {
            return item.user_id === userId && item.status === 'accepted';
        });
        if (!friend) return;
        activeFriend = friend;
        activePublicProfile = null;
        setChatLayoutOpen(true);
        lastMessageId = null;
        element('social-profile-view').style.display = 'none';
        element('social-search-panel').style.display = 'none';
        element('social-chat-panel').style.display = 'flex';
        element('social-chat-empty').style.display = 'none';
        element('social-chat-active').style.display = 'flex';
        element('social-messages').replaceChildren();
        updateChatHeader();
        updateSharePreview();
        renderOverview();
        renderCachedMessages(currentUser.id, friend.user_id);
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

    function safeImageUrl(value) {
        return /^https?:\/\//i.test(value || '') ? value : '';
    }

    function renderShareCard(share) {
        var card = document.createElement('div');
        card.className = 'social-shared-card';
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
        details.className = 'social-shared-details';
        var title = document.createElement('strong');
        title.textContent = share.title || 'Аниме';
        var subtitle = document.createElement('span');
        subtitle.textContent = share.kind === 'episode' ? 'Серия ' + share.episode : 'Аниме';
        details.append(title, subtitle);
        card.appendChild(details);
        var openButton = makeButton(
            share.kind === 'episode' ? 'Открыть серию' : 'Открыть аниме',
            share.kind === 'episode' ? 'play-shared' : 'open-shared-anime',
            '',
            'social-play-shared'
        );
        openButton.dataset.animeId = share.id;
        openButton.dataset.animeTitle = share.title;
        openButton.dataset.animePoster = share.poster_url || '';
        if (share.kind === 'episode') openButton.dataset.episode = String(share.episode);
        card.appendChild(openButton);
        return card;
    }

    function appendMessage(message) {
        var list = element('social-messages');
        var bubble = document.createElement('article');
        bubble.className = 'social-message' + (message.sender_id === currentUser.id ? ' is-mine' : '');
        if (message.optimistic) bubble.classList.add('is-pending');
        if (message.id) bubble.dataset.messageId = message.id;
        var meta = document.createElement('div');
        meta.className = 'social-message-meta';
        meta.textContent = message.sender_id === currentUser.id ? 'Вы' : activeFriend.username;
        var created = document.createElement('time');
        var date = new Date(message.created_at);
        created.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
        meta.appendChild(created);
        bubble.appendChild(meta);
        if (message.body) {
            var text = document.createElement('p');
            text.textContent = message.body;
            bubble.appendChild(text);
        }
        if (message.share_data) bubble.appendChild(renderShareCard(message.share_data));
        if (message.media_path || message.localImageUrl) {
            var image = document.createElement('img');
            image.className = 'social-message-image';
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
        list.appendChild(bubble);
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
            if (!Array.isArray(cached)) return;
            var list = element('social-messages');
            list.replaceChildren();
            cached.forEach(appendMessage);
            list.scrollTop = list.scrollHeight;
            lastMessageId = cached.length ? cached[cached.length - 1].id : null;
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

    function setPendingImage(file) {
        if (pendingImageUrl) URL.revokeObjectURL(pendingImageUrl);
        pendingImage = file || null;
        pendingImageUrl = pendingImage ? URL.createObjectURL(pendingImage) : null;
        var preview = element('social-image-preview');
        preview.replaceChildren();
        preview.style.display = pendingImage ? 'flex' : 'none';
        if (!pendingImage) return;
        var image = document.createElement('img');
        image.src = pendingImageUrl;
        image.alt = 'Предпросмотр изображения';
        var name = document.createElement('span');
        name.textContent = pendingImage.name || 'Изображение';
        var remove = makeButton('Убрать', 'remove-image', '', 'profile-action-btn profile-secondary-btn');
        preview.append(image, name, remove);
    }

    async function runSearch(term) {
        var query = String(term || '').trim();
        if (query.length === 1) {
            element('social-search-results').replaceChildren();
            setMessage('social-status', 'Введите не менее двух символов никнейма.', true);
            return;
        }
        setMessage('social-status', query ? 'Ищем пользователей…' : 'Загружаем пользователей…');
        await searchUsers(query, false);
        setMessage('social-status', '');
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
            if (newestId !== lastMessageId) {
                var list = element('social-messages');
                list.replaceChildren();
                messages.forEach(appendMessage);
                list.scrollTop = list.scrollHeight;
                lastMessageId = newestId;
                saveMessageCache(me, friendId, messages);
            }
            var readResult = await supabase().rpc('mark_friend_messages_read', { friend_user_id: friendId });
            if (readResult.error) throw readResult.error;
            var friendRow = overview.find(function (item) { return item.user_id === friendId; });
            if (friendRow && activeFriend && activeFriend.user_id === friendId) {
                friendRow.unread_count = 0;
                renderOverview();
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

    function updateSharePreview() {
        var share = pendingShare;
        var button = element('social-share-current');
        button.disabled = !activeFriend || !share;
        button.style.display = share ? 'inline-flex' : 'none';
        button.textContent = share ? 'Отправить ' + (share.kind === 'episode' ? 'серию' : 'аниме') : 'Отправить';
        element('social-share-preview').textContent = pendingShare
            ? 'Готово к отправке: ' + pendingShare.title + (pendingShare.kind === 'episode' ? ' · серия ' + pendingShare.episode : '')
            : '';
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
                var pendingBubble = element('social-messages').querySelector('[data-message-id="' + optimisticId + '"]');
                if (pendingBubble) pendingBubble.remove();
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
                await searchUsers(catalogQuery, true);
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
            setMessage('social-status', action === 'send-request' ? 'Заявка отправлена.' : 'Список друзей обновлён.', false);
            await refreshOverview();
            await searchUsers(catalogQuery, false);
        } catch (error) {
            reportError(error, 'обновить список друзей');
        }
    }

    async function searchUsers(term, append) {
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
        var users = result.data || [];
        catalogOffset = append ? catalogOffset + users.length : users.length;
        renderSearchResults(users, !!append, users.length === catalogPageSize);
    }

    async function openFriends() {
        if (!currentUser) {
            requestedProfileSectionAfterAuth = 'friends';
            window.openAuthModal('login');
            return;
        }
        openProfileSection('friends');
        setMobileSocialView('friends');
        element('friends-content').style.display = 'grid';
        setMessage('social-error', '');
        try {
            await refreshOverview();
            updateSharePreview();
        } catch (error) {
            reportError(error, 'загрузить друзей');
        }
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
            catalogQuery = '';
            catalogOffset = 0;
            element('social-search-input').value = '';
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

    document.addEventListener('DOMContentLoaded', function () {
        element('social-search-form').addEventListener('submit', async function (event) {
            event.preventDefault();
            try {
                await runSearch(element('social-search-input').value);
            } catch (error) {
                reportError(error, 'найти пользователей');
            }
        });
        element('social-search-input').addEventListener('focus', function () {
            if (element('social-search-results').childElementCount) return;
            runSearch(element('social-search-input').value).catch(function (error) {
                reportError(error, 'загрузить каталог людей');
            });
        });
        element('social-search-input').addEventListener('input', function () {
            if (searchTimer) window.clearTimeout(searchTimer);
            searchTimer = window.setTimeout(function () {
                runSearch(element('social-search-input').value).catch(function (error) {
                    reportError(error, 'найти пользователей');
                });
            }, 250);
        });
        element('social-search-results').addEventListener('click', handleSocialAction);
        element('social-search-results').addEventListener('click', function (event) {
            if (event.target.closest('button')) return;
            var row = event.target.closest('.social-user-row');
            if (!row || !row.dataset.userId) return;
            openPublicProfile(row.dataset.userId).catch(function (error) {
                reportError(error, 'открыть профиль пользователя');
            });
        });
        element('social-requests').addEventListener('click', handleSocialAction);
        element('social-friends').addEventListener('click', handleSocialAction);
        element('social-friends').addEventListener('click', function (event) {
            if (event.target.closest('button')) return;
            var row = event.target.closest('.social-user-row');
            if (row && row.dataset.userId) openChat(row.dataset.userId);
        });
        element('social-profile-back').addEventListener('click', closePublicProfile);
        element('social-profile-actions').addEventListener('click', handleSocialAction);
        element('social-chat-back').addEventListener('click', closeChat);
        element('social-message-form').addEventListener('submit', async function (event) {
            event.preventDefault();
            var input = element('social-message-input');
            var body = input.value.trim();
            if (!body && !pendingImage) return;
            var submit = element('social-send-message');
            submit.disabled = true;
            try {
                await sendMessage(body, null, pendingImage);
                input.value = '';
                setPendingImage(null);
                element('social-image-file').value = '';
                setMessage('social-error', '');
            } catch (error) {
                reportError(error, 'отправить сообщение');
            } finally {
                submit.disabled = false;
            }
        });
        element('social-share-current').addEventListener('click', async function () {
            var share = pendingShare;
            if (!share || !activeFriend) return;
            var button = element('social-share-current');
            button.disabled = true;
            try {
                await sendMessage('', share);
                pendingShare = null;
                updateSharePreview();
                setMessage('social-error', '');
            } catch (error) {
                reportError(error, 'отправить карточку');
            } finally {
                updateSharePreview();
            }
        });
        element('social-attachment-toggle').addEventListener('click', function () {
            var menu = element('social-attachment-menu');
            var isOpen = menu.style.display !== 'none';
            menu.style.display = isOpen ? 'none' : 'flex';
            element('social-attachment-toggle').setAttribute('aria-expanded', String(!isOpen));
        });
        ['social-menu-share-anime', 'social-menu-share-episode'].forEach(function (id) {
            element(id).addEventListener('click', function () {
                var share = getCurrentShare(id === 'social-menu-share-anime');
                if (!share || (id === 'social-menu-share-episode' && share.kind !== 'episode')) {
                    setMessage('social-error', id === 'social-menu-share-episode'
                        ? 'Сначала откройте серию, которой хотите поделиться.'
                        : 'Не удалось получить данные текущего аниме.', true);
                    return;
                }
                pendingShare = share;
                element('social-attachment-menu').style.display = 'none';
                element('social-attachment-toggle').setAttribute('aria-expanded', 'false');
                updateSharePreview();
            });
        });
        element('social-image-trigger').addEventListener('click', function () {
            element('social-image-file').click();
        });
        element('social-image-file').addEventListener('change', function (event) {
            var file = event.target.files && event.target.files[0];
            if (file) setPendingImage(file);
        });
        element('social-image-preview').addEventListener('click', function (event) {
            var remove = event.target.closest('[data-social-action="remove-image"]');
            if (remove) {
                setPendingImage(null);
                element('social-image-file').value = '';
            }
        });
        element('social-message-input').addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                element('social-message-form').requestSubmit();
            }
        });
        element('social-chat-panel').addEventListener('dragover', function (event) {
            if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
        });
        element('social-chat-panel').addEventListener('drop', function (event) {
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
        element('social-messages').addEventListener('click', function (event) {
            var image = event.target.closest('.social-message-image');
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
        element('social-mobile-tabs').addEventListener('click', function (event) {
            var button = event.target.closest('[data-social-mobile-view]');
            if (!button) return;
            setMobileSocialView(button.dataset.socialMobileView);
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && element('social-image-lightbox').style.display !== 'none') {
                closeImageLightbox();
            }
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

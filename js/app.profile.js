(function (window, document) {
    'use strict';

    var authMode = 'login';
    var editingProfile = false;
    var authBusy = false;
    var profileBusy = false;
    var editingFormNeedsPopulate = false;
    var selectedAvatar = null;
    var selectedAvatarUrl = null;
    var activeCosmeticCategory = 'frame';
    var cosmeticInventory = [];
    var cosmeticDraft = { frame: null, banner: null, effect: null, badges: new Set() };

    function el(id) { return document.getElementById(id); }

    function setMessage(id, text, isError) {
        var target = el(id);
        if (!target) return;
        target.textContent = text || '';
        target.classList.toggle('is-error', !!text && !!isError);
        target.classList.toggle('is-success', !!text && !isError);
    }

    function setButtonLoading(button, busy, busyText, normalText) {
        if (!button) return;
        button.disabled = busy;
        button.textContent = busy ? busyText : normalText;
    }

    function validUsername(username) {
        return /^[\p{L}\p{N}_-]{2,24}$/u.test(username);
    }

    function safeUrl(value) {
        if (!value) return '';
        try {
            var url = new URL(value);
            return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
        } catch (_error) {
            return '';
        }
    }

    function isVideoUrl(value) {
        try {
            return /\.(mp4|webm|ogv|ogg|mov|m4v)$/i.test(new URL(value).pathname);
        } catch (_error) {
            return false;
        }
    }

    function cosmeticMedia(item, category) {
        if (!item) return { url: '', isVideo: false };
        var videoUrl = item[category + '_video_url'] || item.video_url || '';
        var url = safeUrl(videoUrl || item[category + '_url'] || item.image_url || item.url);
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

    function createCosmeticMedia(item, category, className, alt) {
        var media = cosmeticMedia(item, category);
        if (!media.url) return null;
        var element = document.createElement(media.isVideo ? 'video' : 'img');
        element.className = className;
        var scale = layerScale(item, category);
        if (scale) element.style.setProperty('--layer-scale', String(scale));
        element.alt = alt || '';
        element.referrerPolicy = 'no-referrer';
        if (media.isVideo) {
            element.autoplay = true;
            element.loop = true;
            element.muted = true;
            element.playsInline = true;
            element.preload = 'metadata';
            element.dataset.economyHeartbeatIgnore = 'true';
            element.setAttribute('aria-hidden', 'true');
        } else {
            element.loading = 'lazy';
        }
        element.src = media.url;
        element.onerror = function () { element.remove(); };
        return element;
    }

    function setBannerMedia(id, value, fallbackValue, isVideoHint) {
        var url = safeUrl(value);
        var fallbackUrl = safeUrl(fallbackValue);
        var isVideo = !!url && (!!isVideoHint || isVideoUrl(url));
        var media = el(id);
        if (!media) return;
        var expectedTag = isVideo ? 'VIDEO' : 'IMG';
        if (url && media.tagName !== expectedTag) {
            var replacement = document.createElement(isVideo ? 'video' : 'img');
            replacement.id = id;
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
            if (fallbackUrl && fallbackUrl !== url) {
                setBannerMedia(id, fallbackUrl);
            } else {
                media.style.display = 'none';
                if (bannerContainer) bannerContainer.classList.add('is-empty');
            }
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

    function setImage(id, value) {
        var image = el(id);
        var url = safeUrl(value);
        if (!image) return;
        if (id === 'profile-banner-image') {
            setBannerMedia(id, value);
            return;
        }
        image.onerror = null;
        if (id === 'profile-avatar-image') {
            var fallback = el('profile-avatar-fallback');
            if (fallback) {
                fallback.style.display = url ? 'none' : '';
                image.onerror = function () {
                    image.style.display = 'none';
                    fallback.style.display = '';
                };
            }
        }
        image.style.display = url ? 'block' : 'none';
        if (url) image.src = url;
        else image.removeAttribute('src');
    }

    function applyProfileBackground(color) {
        var normalized = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#9b5cff';
        var rgb = [
            parseInt(normalized.slice(1, 3), 16),
            parseInt(normalized.slice(3, 5), 16),
            parseInt(normalized.slice(5, 7), 16)
        ].join(', ');
        el('profile-content').style.setProperty('--profile-bg-rgb', rgb);
        return normalized;
    }

    function getCosmeticItem(itemId) {
        var economy = window.YamikoeEconomy;
        return economy && typeof economy.getCosmeticItem === 'function'
            ? economy.getCosmeticItem(itemId)
            : null;
    }

    function appendCosmeticLayer(container, itemId, category) {
        if (!container) return;
        var media = createCosmeticMedia(getCosmeticItem(itemId), category,
            'profile-cosmetic-layer profile-cosmetic-layer-' + category);
        if (media) container.appendChild(media);
    }

    function equippedBadgeIds(badges) {
        return (Array.isArray(badges) ? badges : []).map(function (badge) {
            return typeof badge === 'string' ? badge : badge && badge.id;
        }).filter(Boolean);
    }

    function renderCosmeticPicker() {
        var container = el('profile-cosmetic-picker');
        if (!container) return;
        container.replaceChildren();

        var items = cosmeticInventory.filter(function (item) {
            return item.category === activeCosmeticCategory;
        });
        if (!items.length) {
            var empty = document.createElement('span');
            empty.className = 'profile-cosmetic-empty';
            empty.textContent = 'В этой категории пока нет предметов.';
            container.appendChild(empty);
            return;
        }

        items.forEach(function (item) {
            var selected = item.category === 'badge'
                ? cosmeticDraft.badges.has(item.id)
                : cosmeticDraft[item.category] === item.id;
            var card = document.createElement('article');
            card.className = 'cosmetic-card profile-cosmetic-card' + (selected ? ' is-equipped' : '');
            card.dataset.category = item.category;

            var preview = document.createElement('div');
            preview.className = 'cosmetic-preview cosmetic-' + item.category;
            var catalogItem = getCosmeticItem(item.id) || item;
            var previewMedia = createCosmeticMedia(catalogItem, item.category, 'cosmetic-preview-image', item.title || '');
            if (previewMedia) preview.appendChild(previewMedia);
            card.appendChild(preview);

            var title = document.createElement('strong');
            title.textContent = item.title || item.id;
            card.appendChild(title);

            var status = document.createElement('span');
            status.className = 'cosmetic-type';
            status.textContent = selected ? 'Выбрано для профиля' : 'В инвентаре';
            card.appendChild(status);

            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'profile-action-btn profile-cosmetic-toggle';
            button.dataset.cosmeticItem = item.id;
            button.dataset.cosmeticKind = item.category;
            button.textContent = selected ? 'Снять' : 'Надеть';
            card.appendChild(button);
            container.appendChild(card);
        });
    }

    function populateCosmeticControls(profile, state) {
        cosmeticInventory = state && Array.isArray(state.inventory) ? state.inventory : [];
        cosmeticDraft = {
            frame: profile.equipped_avatar_frame || null,
            banner: profile.equipped_banner || null,
            effect: profile.equipped_effect || null,
            badges: new Set(equippedBadgeIds(state && state.equipped_badges))
        };
        activeCosmeticCategory = 'frame';
        document.querySelectorAll('[data-cosmetic-category]').forEach(function (button) {
            var active = button.dataset.cosmeticCategory === activeCosmeticCategory;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        renderCosmeticPicker();
    }

    function handleCosmeticPickerClick(event) {
        var categoryButton = event.target.closest('[data-cosmetic-category]');
        if (categoryButton) {
            activeCosmeticCategory = categoryButton.dataset.cosmeticCategory;
            document.querySelectorAll('[data-cosmetic-category]').forEach(function (button) {
                var active = button === categoryButton;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            renderCosmeticPicker();
            return;
        }

        var action = event.target.closest('[data-cosmetic-item]');
        if (!action) return;
        var itemId = action.dataset.cosmeticItem;
        var category = action.dataset.cosmeticKind;
        if (category === 'badge') {
            if (cosmeticDraft.badges.has(itemId)) cosmeticDraft.badges.delete(itemId);
            else cosmeticDraft.badges.add(itemId);
        } else if (['frame', 'banner', 'effect'].includes(category)) {
            cosmeticDraft[category] = cosmeticDraft[category] === itemId ? null : itemId;
        }
        renderCosmeticPicker();
    }

    function selectedOwnedItem(category, id, inventory, currentId) {
        id = id || null;
        if (id && id !== currentId && !inventory.some(function (item) {
            return item.id === id && item.category === category;
        })) {
            throw new Error('Выбранный предмет больше не находится в инвентаре.');
        }
        return id;
    }

    async function setCosmetic(client, itemId, category) {
        var result = await client.rpc('equip_cosmetic', {
            target_item: itemId,
            target_kind: category
        });
        if (result.error) throw result.error;
    }

    async function saveCosmeticControls() {
        var economy = window.YamikoeEconomy;
        var state = economy && economy.getState();
        if (!state) throw new Error('Инвентарь ещё не загружен. Обновите профиль и повторите.');

        var inventory = Array.isArray(state.inventory) ? state.inventory : [];
        var selectedFrame = selectedOwnedItem('frame', cosmeticDraft.frame, inventory, state.equipped_avatar_frame);
        var selectedBanner = selectedOwnedItem('banner', cosmeticDraft.banner, inventory, state.equipped_banner);
        var selectedEffect = selectedOwnedItem('effect', cosmeticDraft.effect, inventory, state.equipped_effect);
        var currentBadges = equippedBadgeIds(state.equipped_badges);
        var selectedBadges = Array.from(cosmeticDraft.badges);
        var client = window.YamikoeSupabase.getClient();

        if ((state.equipped_avatar_frame || null) !== selectedFrame) {
            await setCosmetic(client, selectedFrame, 'frame');
        }
        if ((state.equipped_banner || null) !== selectedBanner) {
            await setCosmetic(client, selectedBanner, 'banner');
        }
        if ((state.equipped_effect || null) !== selectedEffect) {
            await setCosmetic(client, selectedEffect, 'effect');
        }
        for (var currentBadge of currentBadges) {
            if (!selectedBadges.includes(currentBadge)) {
                await setCosmetic(client, currentBadge, 'badge');
            }
        }
        for (var selectedBadge of selectedBadges) {
            if (!currentBadges.includes(selectedBadge)) {
                await setCosmetic(client, selectedBadge, 'badge');
            }
        }
    }

    function clearSelectedAvatar() {
        if (selectedAvatarUrl) URL.revokeObjectURL(selectedAvatarUrl);
        selectedAvatar = null;
        selectedAvatarUrl = null;
        var input = el('profile-edit-avatar-file');
        if (input) input.value = '';
        var name = el('profile-avatar-file-name');
        if (name) name.textContent = 'Файл не выбран';
    }

    async function prepareAvatar(file) {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Выберите PNG, JPG или WebP.');
        if (file.size > 10 * 1024 * 1024) throw new Error('Размер изображения не должен превышать 10 МБ.');
        if (typeof createImageBitmap !== 'function') throw new Error('Этот браузер не поддерживает обработку изображений.');
        var bitmap = await createImageBitmap(file);
        var scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/webp', 0.84); });
        if (!blob) throw new Error('Не удалось обработать изображение.');
        return blob;
    }

    function setAuthMode(mode) {
        authMode = mode === 'register' ? 'register' : 'login';
        var register = authMode === 'register';
        el('auth-title').textContent = register ? 'Регистрация' : 'Вход';
        el('auth-login-form').style.display = register ? 'none' : 'flex';
        el('auth-register-form').style.display = register ? 'flex' : 'none';
        el('auth-tab-login').classList.toggle('active', !register);
        el('auth-tab-register').classList.toggle('active', register);
        el('auth-tab-login').setAttribute('aria-selected', String(!register));
        el('auth-tab-register').setAttribute('aria-selected', String(register));
        setMessage('auth-login-message', '');
        setMessage('auth-register-message', '');
    }

    function openAuthModal(mode) {
        setAuthMode(mode);
        el('auth-modal').style.display = 'flex';
        el(authMode === 'register' ? 'auth-register-username' : 'auth-login-email').focus();
    }

    function closeAuthModal() {
        el('auth-modal').style.display = 'none';
    }

    function applyProfileCosmetics(profile) {
        var avatar = el('profile-avatar-image');
        var avatarWrap = avatar && avatar.parentElement;
        if (avatarWrap) {
            avatarWrap.querySelectorAll('.profile-cosmetic-layer').forEach(function (image) {
                image.remove();
            });
            appendCosmeticLayer(avatarWrap, profile.equipped_avatar_frame, 'frame');
            appendCosmeticLayer(avatarWrap, profile.equipped_effect, 'effect');
        }
        if (profile.equipped_banner) {
            var bannerMedia = cosmeticMedia(getCosmeticItem(profile.equipped_banner), 'banner');
            if (bannerMedia.url) setBannerMedia('profile-banner-image', bannerMedia.url, profile.banner_url, bannerMedia.isVideo);
        }
        var economy = window.YamikoeEconomy;
        if (economy && typeof economy.renderProfileBadges === 'function') {
            economy.renderProfileBadges(el('profile-banner-badges'), profile.equipped_badges);
        }
    }

    function renderProfile() {
        var user = window.YamikoeSupabase.getCurrentUser();
        var profile = window.YamikoeSupabase.getCurrentProfile();
        var economy = window.YamikoeEconomy;
        var economyState = economy && typeof economy.getState === 'function'
            ? economy.getState()
            : null;
        if (profile && economyState) {
            profile = Object.assign({}, profile, {
                equipped_avatar_frame: economyState.equipped_avatar_frame,
                equipped_banner: economyState.equipped_banner,
                equipped_effect: economyState.equipped_effect,
                equipped_badges: economyState.equipped_badges
            });
        }
        el('profile-signed-out').style.display = user ? 'none' : 'flex';
        el('profile-content').style.display = user && profile ? 'block' : 'none';
        el('profile-sign-out-btn').style.display = user && !editingProfile ? 'inline-flex' : 'none';
        if (!user || !profile) {
            if (user) setMessage('profile-load-error', 'Не удалось загрузить профиль. Проверьте SQL-схему Supabase.', true);
            return;
        }
        el('profile-username').textContent = profile.username || 'Пользователь';
        el('profile-email').textContent = user.email || '';
        el('profile-coins').replaceChildren();
        var coinIcon = document.createElement('img');
        coinIcon.src = 'yamikoecoin.png';
        coinIcon.alt = '';
        coinIcon.className = 'coin-inline-icon';
        el('profile-coins').append(coinIcon, document.createTextNode(
            Number(profile.yamikoe_coins || 0).toLocaleString('ru-RU') + ' YK'
        ));
        el('profile-bio').textContent = profile.bio || 'Расскажите о себе.';
        var profileBackground = applyProfileBackground(profile.accent_color);
        el('profile-avatar-fallback').textContent = (profile.username || '?').trim().charAt(0).toUpperCase();
        setImage('profile-avatar-image', profile.avatar_url);
        setBannerMedia('profile-banner-image', profile.banner_url);
        applyProfileCosmetics(profile);

        var until = profile.premium_until ? new Date(profile.premium_until) : null;
        var premium = until && !Number.isNaN(until.getTime()) && until > new Date();
        var membership = el('profile-membership');
        membership.textContent = premium ? 'Premium' : 'Обычный аккаунт';
        membership.classList.toggle('is-premium', premium);

        el('profile-edit-form').style.display = editingProfile ? 'flex' : 'none';
        el('profile-edit-btn').style.display = editingProfile ? 'none' : 'inline-flex';
        if (editingProfile && editingFormNeedsPopulate) {
            el('profile-edit-username').value = profile.username || '';
            el('profile-edit-bio').value = profile.bio || '';
            el('profile-edit-bg-color').value = profileBackground;
            populateCosmeticControls(profile, economyState);
            editingFormNeedsPopulate = false;
        }
        if (selectedAvatarUrl) {
            el('profile-avatar-image').src = selectedAvatarUrl;
            el('profile-avatar-image').style.display = 'block';
        }
    }

    function openProfile() {
        if (!window.YamikoeSupabase.getCurrentUser()) {
            openAuthModal('login');
            return;
        }
        editingProfile = false;
        window.switchTab('profile');
        renderProfile();
    }

    async function submitLogin(event) {
        event.preventDefault();
        if (authBusy) return;
        authBusy = true;
        setButtonLoading(el('auth-login-submit'), true, 'Входим...', 'Войти');
        setMessage('auth-login-message', '');
        try {
            var data = new FormData(event.currentTarget);
            await window.YamikoeSupabase.signIn(String(data.get('email')).trim(), String(data.get('password')));
            closeAuthModal();
            editingProfile = false;
            window.switchTab('profile');
            renderProfile();
        } catch (error) {
            setMessage('auth-login-message', window.YamikoeSupabase.getAuthErrorMessage(error, 'войти'), true);
        } finally {
            authBusy = false;
            setButtonLoading(el('auth-login-submit'), false, 'Входим...', 'Войти');
        }
    }

    async function submitRegister(event) {
        event.preventDefault();
        if (authBusy) return;
        var data = new FormData(event.currentTarget);
        var username = String(data.get('username')).trim();
        var password = String(data.get('password'));
        if (!validUsername(username)) {
            setMessage('auth-register-message', 'Никнейм: 2–24 символа, буквы, цифры, _ или -.', true);
            return;
        }
        if (password.length < 6) {
            setMessage('auth-register-message', 'Пароль должен содержать не менее 6 символов.', true);
            return;
        }
        authBusy = true;
        setButtonLoading(el('auth-register-submit'), true, 'Создаём аккаунт...', 'Создать аккаунт');
        try {
            var result = await window.YamikoeSupabase.register(username, String(data.get('email')).trim(), password);
            if (result.requiresEmailConfirmation) {
                setMessage('auth-register-message', 'Аккаунт создан. Подтвердите почту по ссылке из письма.', false);
                event.currentTarget.reset();
            } else {
                closeAuthModal();
                window.switchTab('profile');
                renderProfile();
            }
        } catch (error) {
            setMessage('auth-register-message', window.YamikoeSupabase.getAuthErrorMessage(error, 'создать аккаунт'), true);
        } finally {
            authBusy = false;
            setButtonLoading(el('auth-register-submit'), false, 'Создаём аккаунт...', 'Создать аккаунт');
        }
    }

    async function submitProfile(event) {
        event.preventDefault();
        if (profileBusy) return;
        var username = el('profile-edit-username').value.trim();
        if (!validUsername(username)) {
            setMessage('profile-edit-message', 'Никнейм: 2–24 символа, буквы, цифры, _ или -.', true);
            return;
        }
        profileBusy = true;
        setButtonLoading(el('profile-save-btn'), true, 'Сохраняем...', 'Сохранить');
        var saveStage = 'оформление профиля';
        try {
            var profile = window.YamikoeSupabase.getCurrentProfile();
            var avatarUrl = profile.avatar_url || '';
            if (selectedAvatar) avatarUrl = await window.YamikoeSupabase.uploadAvatar(await prepareAvatar(selectedAvatar));
            await saveCosmeticControls();
            saveStage = 'профиль';
            await window.YamikoeSupabase.updateProfile({
                username: username,
                avatar_url: avatarUrl,
                bio: el('profile-edit-bio').value.trim(),
                accent_color: el('profile-edit-bg-color').value
            });
            if (window.YamikoeEconomy) await window.YamikoeEconomy.refresh();
            clearSelectedAvatar();
            editingProfile = false;
            editingFormNeedsPopulate = false;
            renderProfile();
        } catch (error) {
            setMessage('profile-edit-message',
                'Не удалось сохранить ' + saveStage + ': ' + (error.message || 'неизвестная ошибка'),
                true);
        } finally {
            profileBusy = false;
            setButtonLoading(el('profile-save-btn'), false, 'Сохраняем...', 'Сохранить');
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        el('auth-tab-login').addEventListener('click', function () { setAuthMode('login'); });
        el('auth-tab-register').addEventListener('click', function () { setAuthMode('register'); });
        el('auth-close-btn').addEventListener('click', closeAuthModal);
        el('auth-login-form').addEventListener('submit', submitLogin);
        el('auth-register-form').addEventListener('submit', submitRegister);
        el('profile-edit-btn').addEventListener('click', async function () {
            editingProfile = true;
            editingFormNeedsPopulate = false;
            clearSelectedAvatar();
            if (window.YamikoeEconomy) await window.YamikoeEconomy.refresh();
            editingFormNeedsPopulate = true;
            renderProfile();
            el('profile-edit-username').focus();
        });
        el('profile-cancel-edit').addEventListener('click', function () {
            editingProfile = false;
            editingFormNeedsPopulate = false;
            clearSelectedAvatar();
            renderProfile();
        });
        el('profile-avatar-file-trigger').addEventListener('click', function () { el('profile-edit-avatar-file').click(); });
        el('profile-edit-avatar-file').addEventListener('change', function (event) {
            var file = event.target.files && event.target.files[0];
            if (!file) return;
            if (selectedAvatarUrl) URL.revokeObjectURL(selectedAvatarUrl);
            selectedAvatar = file;
            selectedAvatarUrl = URL.createObjectURL(file);
            el('profile-avatar-file-name').textContent = file.name;
            el('profile-avatar-image').src = selectedAvatarUrl;
            el('profile-avatar-image').style.display = 'block';
            el('profile-avatar-image').onerror = null;
            el('profile-avatar-fallback').style.display = 'none';
        });
        el('profile-edit-form').addEventListener('submit', submitProfile);
        el('profile-edit-form').addEventListener('click', handleCosmeticPickerClick);
        el('profile-edit-bg-color').addEventListener('input', function (event) {
            applyProfileBackground(event.currentTarget.value);
        });
        el('profile-sign-out-btn').addEventListener('click', async function () {
            try {
                await window.YamikoeSupabase.signOut();
                editingProfile = false;
                editingFormNeedsPopulate = false;
                renderProfile();
            } catch (error) {
                setMessage('profile-load-error', error.message || 'Не удалось выйти.', true);
            }
        });
    });

    window.addEventListener('yamikoe-auth-state', function (event) {
        var profile = event.detail && event.detail.profile;
        ['btn-profile', 'btn-mob-profile'].forEach(function (id) {
            var button = el(id);
            var label = profile && profile.username ? profile.username : 'Профиль';
            if (!button) return;
            button.title = label;
            button.setAttribute('aria-label', label);
            var span = button.querySelector('span');
            if (span) span.textContent = label;
        });
        if (el('tab-profile') && el('tab-profile').style.display !== 'none') renderProfile();
        if (event.detail && event.detail.error) setMessage('profile-load-error', event.detail.error, true);
    });

    window.openProfile = openProfile;
    window.openAuthModal = openAuthModal;
    window.closeAuthModal = closeAuthModal;
    window.renderProfile = renderProfile;
})(window, document);

(function () {
    const nativeSetAppFullscreen = window.setAppFullscreen;
    const nativePlayEpisode = window.playEpisode;
    const mobileBrowserQuery = window.matchMedia('(max-width: 768px)');
    const hasElectronFullscreen = () => window.electronAPI && window.electronAPI.setFullScreen;

    if (typeof nativeSetAppFullscreen !== 'function') {
        throw new Error('Player fullscreen handler is not available');
    }

    if (typeof nativePlayEpisode !== 'function') {
        throw new Error('Episode playback handler is not available');
    }

    const updateMobileWebClass = () => {
        document.documentElement.classList.toggle(
            'mobile-web-player',
            mobileBrowserQuery.matches && !hasElectronFullscreen()
        );
    };

    const unlockOrientation = () => {
        if (screen.orientation && typeof screen.orientation.unlock === 'function') {
            screen.orientation.unlock();
        }
    };

    updateMobileWebClass();
    if (typeof mobileBrowserQuery.addEventListener === 'function') {
        mobileBrowserQuery.addEventListener('change', updateMobileWebClass);
    } else if (typeof mobileBrowserQuery.addListener === 'function') {
        mobileBrowserQuery.addListener(updateMobileWebClass);
    }

    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) {
            unlockOrientation();
        }
    });

    window.setAppFullscreen = function (enabled) {
        enabled = Boolean(enabled);
        if (hasElectronFullscreen()) {
            return nativeSetAppFullscreen(enabled);
        }

        const player = document.getElementById('custom-player');
        const fullscreenTarget = document.getElementById('player-overlay');
        appFullscreen = enabled;
        if (player) {
            player.classList.toggle('player-fullscreen', enabled);
        }

        if (enabled) {
            if (!fullscreenTarget || typeof fullscreenTarget.requestFullscreen !== 'function') {
                appFullscreen = false;
                if (player) {
                    player.classList.remove('player-fullscreen');
                }
                console.error('Fullscreen is not supported for the player overlay in this browser.');
                return;
            }

            return fullscreenTarget.requestFullscreen()
                .then(() => {
                    if (!mobileBrowserQuery.matches) {
                        return;
                    }

                    if (!screen.orientation || typeof screen.orientation.lock !== 'function') {
                        console.info('Automatic landscape orientation is not supported by this browser.');
                        return;
                    }

                    return screen.orientation.lock('landscape').catch(error => {
                        console.warn('Could not lock the screen to landscape orientation:', error);
                    });
                })
                .catch(error => {
                    appFullscreen = false;
                    player.classList.remove('player-fullscreen');
                    console.error('Could not enter fullscreen mode:', error);
                });
        }

        unlockOrientation();
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
            return document.exitFullscreen().catch(error => {
                console.error('Could not exit fullscreen mode:', error);
            });
        }
    };

    window.playEpisode = function () {
        const result = nativePlayEpisode.apply(this, arguments);
        const overlay = document.getElementById('player-overlay');

        if (
            !appFullscreen &&
            overlay &&
            getComputedStyle(overlay).display !== 'none'
        ) {
            window.setAppFullscreen(true);
        }

        return result;
    };
})();

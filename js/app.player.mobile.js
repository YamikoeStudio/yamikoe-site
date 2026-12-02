(function () {
    const nativeSetAppFullscreen = window.setAppFullscreen;
    const mobileBrowserQuery = window.matchMedia('(max-width: 768px)');
    const hasElectronFullscreen = () => window.electronAPI && window.electronAPI.setFullScreen;

    if (typeof nativeSetAppFullscreen !== 'function') {
        throw new Error('Player fullscreen handler is not available');
    }

    const updateMobileWebClass = () => {
        document.documentElement.classList.toggle(
            'mobile-web-player',
            mobileBrowserQuery.matches && !hasElectronFullscreen()
        );
    };

    updateMobileWebClass();
    if (typeof mobileBrowserQuery.addEventListener === 'function') {
        mobileBrowserQuery.addEventListener('change', updateMobileWebClass);
    } else if (typeof mobileBrowserQuery.addListener === 'function') {
        mobileBrowserQuery.addListener(updateMobileWebClass);
    }

    window.setAppFullscreen = function (enabled) {
        const isMobileBrowser = mobileBrowserQuery.matches && !hasElectronFullscreen();

        if (!isMobileBrowser) {
            return nativeSetAppFullscreen(enabled);
        }

        appFullscreen = Boolean(enabled);
        const player = document.getElementById('custom-player');
        if (player) {
            player.classList.toggle('player-fullscreen', appFullscreen);
        }
    };
})();

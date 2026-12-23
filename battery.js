document.addEventListener('DOMContentLoaded', () => {
    const indicator = document.getElementById('battery-indicator');
    const capacitor = window.Capacitor;
    const native = typeof capacitor?.isNativePlatform === 'function' && capacitor.isNativePlatform();
    if (!native) return;

    indicator.hidden = false;
    document.body.classList.add('has-battery-indicator');

    function showLevel(level) {
        if (!Number.isFinite(level) || level < 0 || level > 100) {
            throw new Error('Nivel de batería no válido');
        }
        indicator.textContent = `Batería: ${Math.round(level)}%`;
    }

    function showError(error) {
        console.error('No se pudo consultar la batería:', error);
        indicator.textContent = 'Batería: no disponible';
    }

    if (native && capacitor.isPluginAvailable?.('BatteryStatus')) {
        const update = async () => {
            try {
                const status = await capacitor.Plugins.BatteryStatus.getLevel();
                showLevel(status.level);
            } catch (error) {
                showError(error);
            }
        };
        update();
        window.setInterval(update, 30000);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) update();
        });
    } else {
        showError(new Error('Complemento de batería no disponible; actualice la aplicación'));
    }
});

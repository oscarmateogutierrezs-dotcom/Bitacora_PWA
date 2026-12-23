const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const code = fs.readFileSync('battery.js', 'utf8');

function createPage({ native = false, plugin } = {}) {
    const listeners = {};
    const errors = [];
    const indicator = { hidden: true, textContent: '' };
    const classes = new Set();
    let interval;
    const document = {
        hidden: false,
        body: { classList: { add: value => classes.add(value) } },
        getElementById: () => indicator,
        addEventListener: (name, callback) => { listeners[name] = callback; }
    };
    const context = {
        document,
        console: { error: (...args) => errors.push(args) },
        window: {
            setInterval: callback => { interval = callback; },
            Capacitor: {
                isNativePlatform: () => native,
                isPluginAvailable: () => !!plugin,
                Plugins: { BatteryStatus: plugin }
            }
        }
    };
    vm.runInNewContext(code, context);
    listeners.DOMContentLoaded();
    return { indicator, classes, listeners, errors, getInterval: () => interval };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('native app displays the level, refreshes it and reports failures', async () => {
    let level = 41.5;
    const page = createPage({
        native: true,
        plugin: { getLevel: async () => {
            if (level === null) throw new Error('unavailable');
            return { level };
        } }
    });
    await flush();
    assert.equal(page.indicator.textContent, 'Batería: 42%');
    assert.equal(page.indicator.hidden, false);
    assert.ok(page.classes.has('has-battery-indicator'));
    level = 30;
    await page.getInterval()();
    assert.equal(page.indicator.textContent, 'Batería: 30%');
    level = null;
    page.listeners.visibilitychange();
    await flush();
    assert.equal(page.indicator.textContent, 'Batería: no disponible');
    assert.equal(page.errors.length, 1);
});

test('missing native plugin is reported in the APK but no indicator appears on the web', () => {
    const installedPage = createPage({ native: true });
    assert.equal(installedPage.indicator.textContent, 'Batería: no disponible');
    assert.equal(installedPage.errors.length, 1);
    const browserPage = createPage();
    assert.equal(browserPage.indicator.hidden, true);
    assert.equal(browserPage.errors.length, 0);
});

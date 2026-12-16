const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function setup({ getUserMedia, native = false } = {}) {
    const nodes = new Map();
    const handlers = {};
    const files = [];
    const streams = [];
    const createStream = kind => {
        const track = { kind, stopped: false, stop() { this.stopped = true; } };
        const stream = {
            getTracks: () => [track],
            getVideoTracks: () => kind === 'video' ? [track] : [],
            getAudioTracks: () => kind === 'audio' ? [track] : []
        };
        streams.push(stream);
        return stream;
    };
    const makeNode = id => ({
        id, hidden: false, open: false, disabled: false, videoWidth: 640, videoHeight: 480,
        listeners: {}, attributes: {},
        addEventListener(type, handler) { this.listeners[type] = handler; },
        setAttribute(name, value) { this.attributes[name] = value; },
        showModal() { this.open = true; },
        close() { this.open = false; }
    });
    const context = {
        console: { error() {} },
        navigator: { mediaDevices: { getUserMedia: getUserMedia || (async constraints =>
            createStream(constraints.video ? 'video' : 'audio')) } },
        File: class { constructor(chunks, name, options) { this.chunks = chunks; this.name = name; this.type = options.type; } },
        MediaStream: class { constructor(tracks) { this.tracks = tracks; } },
        window: {
            Capacitor: native ? {
                isNativePlatform: () => true,
                isPluginAvailable: () => true,
                Plugins: { CameraSettings: { open: async () => { context.openedSettings = true; } } }
            } : undefined,
            addEventListener(type, handler) { handlers[type] = handler; }
        },
        document: {
            visibilityState: 'visible',
            getElementById(id) { if (!nodes.has(id)) nodes.set(id, makeNode(id)); return nodes.get(id); },
            addEventListener(type, handler) { handlers[type] = handler; },
            createElement() {
                return {
                    getContext: () => ({ drawImage() {} }),
                    toBlob: callback => callback({ size: 20 })
                };
            }
        }
    };
    context.MediaRecorder = class {
        static isTypeSupported(type) { return type === 'video/webm'; }
        constructor() { this.state = 'inactive'; context.recorder = this; }
        start() { this.state = 'recording'; }
        stop() {
            this.state = 'inactive';
            this.ondataavailable({ data: { size: context.chunkSize || 100 } });
            this.onstop();
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync('camera.js', 'utf8'), context);
    const camera = context.initializeCamera({
        addFiles: values => files.push(...values), maxVideoSize: 20 * 1024 * 1024,
        showError: value => { context.errorMessage = value; }
    });
    return { context, nodes, files, streams, handlers, camera };
}

test('opens camera, adds a photo and records video with audio', async () => {
    const page = setup();
    await page.nodes.get('cameraToggle').listeners.click();
    assert.equal(page.nodes.get('cameraPanel').open, true);
    page.nodes.get('cameraPhoto').listeners.click();
    assert.equal(page.files[0].type, 'image/jpeg');
    await page.nodes.get('cameraRecord').listeners.click();
    assert.equal(page.camera.isBusy(), true);
    assert.equal(page.nodes.get('cameraRetry').disabled, true);
    assert.equal(page.nodes.get('cameraRecord').hidden, true);
    page.nodes.get('cameraStop').listeners.click();
    assert.equal(page.files[1].type, 'video/webm');
    assert.equal(page.nodes.get('cameraRecord').hidden, false);
    assert.equal(page.streams[1].getTracks()[0].stopped, true);
    page.nodes.get('cameraClose').listeners.click();
    assert.equal(page.streams[0].getTracks()[0].stopped, true);
});

test('recordings at 20 MB are accepted and larger recordings are rejected', async () => {
    const page = setup();
    await page.nodes.get('cameraToggle').listeners.click();
    await page.nodes.get('cameraRecord').listeners.click();
    page.context.chunkSize = 20 * 1024 * 1024;
    page.nodes.get('cameraStop').listeners.click();
    assert.equal(page.files.length, 1);
    await page.nodes.get('cameraRecord').listeners.click();
    page.context.chunkSize = 20 * 1024 * 1024 + 1;
    page.nodes.get('cameraStop').listeners.click();
    assert.equal(page.files.length, 1);
    assert.match(page.nodes.get('cameraMessage').textContent, /superó los 20 MB/);
});

test('denied Android permission offers app settings, browsers get instructions', async () => {
    const denied = async () => { const error = new Error('denied'); error.name = 'NotAllowedError'; throw error; };
    const android = setup({ getUserMedia: denied, native: true });
    await android.nodes.get('cameraToggle').listeners.click();
    assert.equal(android.nodes.get('cameraSettings').hidden, false);
    await android.nodes.get('cameraSettings').listeners.click();
    assert.equal(android.context.openedSettings, true);
    const web = setup({ getUserMedia: denied });
    await web.nodes.get('cameraToggle').listeners.click();
    assert.equal(web.nodes.get('cameraSettings').hidden, true);
    assert.match(web.nodes.get('cameraMessage').textContent, /configuración de permisos de este sitio/);
});

test('denied microphone leaves the camera available for photos', async () => {
    const track = { stop() {} };
    const video = { getTracks: () => [track], getVideoTracks: () => [track] };
    const page = setup({ getUserMedia: async constraints => {
        if (constraints.video) return video;
        const error = new Error('denied');
        error.name = 'NotAllowedError';
        throw error;
    }, native: true });
    await page.nodes.get('cameraToggle').listeners.click();
    await page.nodes.get('cameraRecord').listeners.click();
    assert.match(page.nodes.get('cameraMessage').textContent, /micrófono/);
    assert.equal(page.nodes.get('cameraSettings').hidden, false);
    assert.equal(page.nodes.get('cameraPhoto').disabled, false);
    assert.equal(page.camera.isBusy(), false);
});

test('closing while permission is pending stops the eventual stream', async () => {
    let resolve;
    const track = { stopped: false, stop() { this.stopped = true; } };
    const page = setup({ getUserMedia: () => new Promise(done => { resolve = done; }) });
    const pending = page.nodes.get('cameraToggle').listeners.click();
    page.nodes.get('cameraClose').listeners.click();
    resolve({ getTracks: () => [track] });
    await pending;
    assert.equal(track.stopped, true);
    assert.equal(page.nodes.get('cameraPanel').open, false);
});

test('cancelling the dialog releases the camera and discards an active recording', async () => {
    const page = setup();
    await page.nodes.get('cameraToggle').listeners.click();
    await page.nodes.get('cameraRecord').listeners.click();
    let prevented = false;
    page.nodes.get('cameraPanel').listeners.cancel({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(page.nodes.get('cameraPanel').open, false);
    assert.equal(page.files.length, 0);
    assert.ok(page.streams.every(stream => stream.getTracks()[0].stopped));
});

test('camera permission can be retried from the dialog', async () => {
    let attempts = 0;
    const track = { stop() {} };
    const page = setup({ getUserMedia: async () => {
        attempts++;
        if (attempts === 1) {
            const error = new Error('denied');
            error.name = 'NotAllowedError';
            throw error;
        }
        return { getTracks: () => [track] };
    } });
    await page.nodes.get('cameraToggle').listeners.click();
    assert.equal(page.nodes.get('cameraRetry').disabled, false);
    await page.nodes.get('cameraRetry').listeners.click();
    assert.equal(page.nodes.get('cameraPanel').open, true);
    assert.equal(page.nodes.get('cameraRetry').disabled, false);
    assert.equal(page.nodes.get('cameraPhoto').disabled, false);
});

test('reloading the camera stops the previous stream and keeps the dialog open', async () => {
    const page = setup();
    await page.nodes.get('cameraToggle').listeners.click();
    await page.nodes.get('cameraRetry').listeners.click();
    assert.equal(page.streams.length, 2);
    assert.equal(page.streams[0].getTracks()[0].stopped, true);
    assert.equal(page.streams[1].getTracks()[0].stopped, false);
    assert.equal(page.nodes.get('cameraPanel').open, true);
    assert.equal(page.nodes.get('cameraPhoto').disabled, false);
});

test('unsupported dialogs display an actionable error', async () => {
    const page = setup();
    page.nodes.get('cameraPanel').showModal = undefined;
    await page.nodes.get('cameraToggle').listeners.click();
    assert.match(page.context.errorMessage, /no admite la cámara integrada/);
});

test('leaving the page discards an active recording and stops both devices', async () => {
    const page = setup();
    await page.nodes.get('cameraToggle').listeners.click();
    await page.nodes.get('cameraRecord').listeners.click();
    page.context.document.visibilityState = 'hidden';
    page.handlers.visibilitychange();
    assert.equal(page.files.length, 0);
    assert.ok(page.streams.every(stream => stream.getTracks()[0].stopped));
});

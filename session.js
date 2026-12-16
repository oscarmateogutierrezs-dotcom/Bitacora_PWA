const SESSION_APIS_SUPPORTED = typeof TextEncoder !== 'undefined' &&
	typeof TextDecoder !== 'undefined';

function showCompatibilityMessage() {
	if (SESSION_APIS_SUPPORTED || typeof document === 'undefined') {
		return;
	}

	document.addEventListener('DOMContentLoaded', () => {
		const message = document.getElementById('compatibility-error');
		if (message) {
			message.hidden = false;
		}
	});
}

showCompatibilityMessage();

const SESSION_MARKER = 'session_active_2026';
const ENTRIES_STORAGE_KEY = 'bitacora_entries';
const ENTRY_STORAGE_PREFIX = 'bitacora_entry:';
const THEME_STORAGE_KEY = 'bitacora_theme';

function videoStore(mode, action) {
	return new Promise((resolve, reject) => {
		if (typeof indexedDB === 'undefined') {
			reject(new Error('Este navegador no permite guardar videos localmente.'));
			return;
		}
		let blocked = false;
		const request = indexedDB.open('bitacora_media', 1);
		request.onupgradeneeded = () => request.result.createObjectStore('videos');
		request.onerror = () => reject(request.error);
		request.onblocked = () => {
			blocked = true;
			reject(new Error('No se pudo abrir el almacenamiento de videos.'));
		};
		request.onsuccess = () => {
			const db = request.result;
			if (blocked) { db.close(); return; }
			try {
				const transaction = db.transaction('videos', mode);
				const operation = action(transaction.objectStore('videos'));
				transaction.oncomplete = () => { db.close(); resolve(operation.result); };
				transaction.onerror = () => { db.close(); reject(transaction.error); };
				transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Se canceló el almacenamiento de videos.')); };
			} catch (error) {
				db.close();
				reject(error);
			}
		};
	});
}

function saveVideo(id, file) {
	return videoStore('readwrite', store => store.put(file, id));
}

async function getVideo(id) {
	const file = await videoStore('readonly', store => store.get(id));
	if (!file) throw new Error('No se encontró el video guardado en este dispositivo.');
	return file;
}

function deleteVideo(id) {
	return videoStore('readwrite', store => store.delete(id));
}

function videoToDataUrl(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(new Error('No se pudo leer el video guardado.'));
		reader.onabort = () => reject(new Error('Se canceló la lectura del video.'));
		reader.readAsDataURL(file);
	});
}

function setTheme(theme) {
	document.documentElement.dataset.theme = theme;
	const toggle = document.querySelector('[data-theme-toggle]');
	if (toggle) {
		const darkModeEnabled = theme === 'dark';
		toggle.textContent = darkModeEnabled ? '\u2600 Modo claro' : '\u263e Modo oscuro';
		toggle.setAttribute('aria-label', darkModeEnabled ? 'Activar modo claro' : 'Activar modo oscuro');
	}

	const themeColor = document.querySelector('meta[name="theme-color"]');
	if (themeColor) {
		themeColor.content = theme === 'dark' ? '#111827' : '#f4f6f9';
	}
}

function initializeTheme() {
	if (!document.documentElement) {
		return;
	}

	let theme;
	try {
		theme = localStorage.getItem(THEME_STORAGE_KEY);
	} catch {
		theme = null;
	}

	if (theme !== 'dark' && theme !== 'light') {
		theme = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
			? 'dark'
			: 'light';
	}

	setTheme(theme);
	document.addEventListener('DOMContentLoaded', () => {
		setTheme(document.documentElement.dataset.theme);
		const toggle = document.querySelector('[data-theme-toggle]');
		if (!toggle) {
			return;
		}

		toggle.addEventListener('click', () => {
			const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
			setTheme(nextTheme);
			try {
				localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
			} catch {
				return;
			}
		});
	});
}

if (typeof document !== 'undefined') {
	initializeTheme();
}

function isOffline() {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function encodeToken(value) {
	if (!SESSION_APIS_SUPPORTED) {
		throw new Error('Este navegador no admite la codificación UTF-8 requerida.');
	}

	const bytes = new TextEncoder().encode(value);
	let binary = '';

	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}

	return btoa(binary);
}

function decodeToken(value) {
	if (!SESSION_APIS_SUPPORTED) {
		throw new Error('Este navegador no admite la decodificación UTF-8 requerida.');
	}

	const binary = atob(value);
	const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
	return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function parseSessionToken(token) {
	const session = JSON.parse(decodeToken(token));

	if (session.marker !== SESSION_MARKER ||
		typeof session.nombre !== 'string' ||
		typeof session.cargo !== 'string' ||
		session.nombre.trim() === '' ||
		session.cargo.trim() === '') {
		throw new Error('Token manipulado o inválido');
	}

	return session;
}

function getSessionToken() {
	try {
		return localStorage.getItem('sessionToken');
	} catch {
		return null;
	}
}

function saveSessionToken(token) {
	try {
		localStorage.setItem('sessionToken', token);
		return true;
	} catch {
		return false;
	}
}

function clearSessionToken() {
	try {
		localStorage.removeItem('sessionToken');
	} catch {
		return false;
	}

	return true;
}

function readEntriesStrict() {
	const entries = JSON.parse(localStorage.getItem(ENTRIES_STORAGE_KEY) || '[]');
	if (!Array.isArray(entries)) {
		throw new Error('El historial local no es válido.');
	}

	for (let index = 0; index < localStorage.length; index++) {
		const key = localStorage.key(index);
		if (!key || !key.startsWith(ENTRY_STORAGE_PREFIX)) {
			continue;
		}
		const entry = JSON.parse(localStorage.getItem(key));
		if (!entry || typeof entry !== 'object' || entry.submissionId !== key.slice(ENTRY_STORAGE_PREFIX.length)) {
			throw new Error(`El reporte local ${key} no es válido.`);
		}
		const existingIndex = entries.findIndex(savedEntry => savedEntry.submissionId === entry.submissionId);
		if (existingIndex >= 0) {
			entries[existingIndex] = entry;
		} else {
			entries.push(entry);
		}
	}
	return entries;
}

function getEntries() {
	try {
		return readEntriesStrict();
	} catch (error) {
		console.error('No se pudo leer el historial local:', error);
		return [];
	}
}

function saveEntry(entry) {
	try {
		const entries = readEntriesStrict();
		if (!entry.submissionId || !/^[A-Za-z0-9_-]{1,128}$/.test(entry.submissionId)) {
			throw new Error('El reporte necesita un identificador válido.');
		}
		localStorage.setItem(ENTRY_STORAGE_PREFIX + entry.submissionId, JSON.stringify(entry));
		const existingIndex = entries.findIndex(savedEntry => savedEntry.submissionId === entry.submissionId);
		if (existingIndex >= 0) entries[existingIndex] = entry;
		else entries.push(entry);
		return entries;
	} catch (error) {
		console.error('No se pudo guardar el reporte local:', error);
		return false;
	}
}

function requestPrecacheStatus(serviceWorker, timeout = 3000) {
	return Promise.race([
		serviceWorker.ready,
		new Promise(resolve => setTimeout(() => resolve(null), timeout))
	]).then(registration => registration?.active?.postMessage({
		type: 'GET_PRECACHE_STATUS'
	}));
}

function showServiceWorkerError(error, documentObject = document) {
	const protocol = typeof location !== 'undefined' ? location.protocol : '';
	if (protocol === 'file:') {
		return;
	}

	const message = documentObject.getElementById('service-worker-error');
	if (message) {
		if (error?.name === 'SecurityError') {
			message.textContent = 'Esta instalación no puede activar el modo sin conexión. El APK debe abrir la aplicación desde una URL HTTPS.';
		}
		message.hidden = false;
	}
}

function handlePrecacheStatus(event, documentObject = document) {
	if (event.data?.type === 'PRECACHE_STATUS' && !event.data.ok) {
		showServiceWorkerError(undefined, documentObject);
	}
}

function disableUnsupportedControls(documentObject = document) {
	if (SESSION_APIS_SUPPORTED) {
		return;
	}

	documentObject.querySelectorAll('input, button').forEach((control) => {
		control.disabled = true;
	});
}

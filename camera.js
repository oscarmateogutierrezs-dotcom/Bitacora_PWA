function initializeCamera({ addFiles, maxVideoSize, showError }) {
    const maxVideoSizeMB = maxVideoSize / (1024 * 1024);
    const panel = document.getElementById('cameraPanel');
    const preview = document.getElementById('cameraPreview');
    const message = document.getElementById('cameraMessage');
    const openButton = document.getElementById('cameraToggle');
    const photoButton = document.getElementById('cameraPhoto');
    const recordButton = document.getElementById('cameraRecord');
    const stopButton = document.getElementById('cameraStop');
    const closeButton = document.getElementById('cameraClose');
    const settingsButton = document.getElementById('cameraSettings');
    const retryButton = document.getElementById('cameraRetry');
    let stream = null;
    let audioStream = null;
    let recorder = null;
    let busy = false;
    let generation = 0;
    let discardRecording = false;

    function updateControls() {
        photoButton.disabled = !stream || busy || !!recorder;
        recordButton.disabled = !stream || busy || !!recorder;
        recordButton.hidden = !!recorder;
        retryButton.disabled = busy || !!recorder;
        stopButton.hidden = !recorder;
        stopButton.disabled = !recorder || recorder.state !== 'recording';
    }

    function stopTracks(mediaStream) {
        if (mediaStream) mediaStream.getTracks().forEach(track => track.stop());
    }

    function closeCamera() {
        generation++;
        discardRecording = true;
        if (recorder && recorder.state !== 'inactive') recorder.stop();
        stopTracks(audioStream);
        audioStream = null;
        stopTracks(stream);
        stream = null;
        preview.srcObject = null;
        if (panel.open) panel.close();
        busy = false;
        updateControls();
    }

    function showFailure(error, device) {
        console.error(`No se pudo acceder a ${device}:`, error);
        settingsButton.hidden = true;
        if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
            const capacitor = window.Capacitor;
            const native = typeof capacitor?.isNativePlatform === 'function' && capacitor.isNativePlatform();
            if (native && capacitor.isPluginAvailable?.('CameraSettings')) {
                settingsButton.hidden = false;
                message.textContent = `Permita el acceso a ${device} en los permisos de la aplicación y vuelva a intentarlo.`;
            } else if (native) {
                message.textContent = `Permita el acceso a ${device} en Ajustes del dispositivo > Aplicaciones > Bitácora > Permisos. Si no aparece, actualice la aplicación.`;
            } else {
                message.textContent = `Permita el acceso a ${device} en la configuración de permisos de este sitio en el navegador y vuelva a intentarlo.`;
            }
        } else {
            message.textContent = `No se pudo acceder a ${device}. Compruebe que esté disponible y vuelva a intentarlo.`;
        }
    }

    async function openCamera() {
        if (busy || stream || recorder) return;
        if (!panel.open) {
            if (typeof panel.showModal !== 'function') {
                showError('Este navegador no admite la cámara integrada. Actualícelo o use la galería.');
                return;
            }
            panel.showModal();
        }
        message.textContent = 'Abriendo cámara...';
        settingsButton.hidden = true;
        busy = true;
        updateControls();
        const requestGeneration = ++generation;
        try {
            if (!navigator.mediaDevices?.getUserMedia) {
                message.textContent = 'La cámara integrada requiere HTTPS y un navegador compatible.';
                return;
            }
            const requestedStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } }, audio: false
            });
            if (generation !== requestGeneration) {
                stopTracks(requestedStream);
                return;
            }
            stream = requestedStream;
            preview.srcObject = stream;
            message.textContent = `Puede tomar una foto o grabar un video de hasta ${maxVideoSizeMB} MB.`;
        } catch (error) {
            if (generation === requestGeneration) showFailure(error, 'la cámara');
        } finally {
            if (generation === requestGeneration) {
                busy = false;
                updateControls();
            }
        }
    }

    function takePhoto() {
        if (!stream || busy || recorder) return;
        if (!preview.videoWidth || !preview.videoHeight) {
            message.textContent = 'Espere a que la cámara esté lista para tomar la foto.';
            return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = preview.videoWidth;
        canvas.height = preview.videoHeight;
        const context = canvas.getContext('2d');
        if (!context) {
            message.textContent = 'No se pudo tomar la foto en este navegador.';
            return;
        }
        context.drawImage(preview, 0, 0);
        busy = true;
        updateControls();
        const requestGeneration = generation;
        canvas.toBlob(blob => {
            if (generation !== requestGeneration) return;
            busy = false;
            if (!blob) {
                message.textContent = 'No se pudo guardar la foto. Inténtelo de nuevo.';
            } else {
                addFiles([new File([blob], `foto-${Date.now()}.jpg`, { type: 'image/jpeg' })]);
                message.textContent = 'Foto agregada al reporte.';
            }
            updateControls();
        }, 'image/jpeg', 0.9);
    }

    async function startRecording() {
        if (!stream || busy || recorder) return;
        if (typeof MediaRecorder === 'undefined') {
            message.textContent = 'Este navegador no permite grabar videos. Use la galería.';
            return;
        }
        const mimeType = ['video/mp4', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) {
            message.textContent = 'Este navegador no admite un formato de video compatible.';
            return;
        }
        busy = true;
        settingsButton.hidden = true;
        updateControls();
        const requestGeneration = generation;
        let requestedAudio;
        try {
            requestedAudio = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            if (generation !== requestGeneration) {
                stopTracks(requestedAudio);
                return;
            }
            audioStream = requestedAudio;
        } catch (error) {
            if (generation === requestGeneration) {
                showFailure(error, 'el micrófono');
                busy = false;
                updateControls();
            }
            return;
        }
        try {
            const combined = new MediaStream([...stream.getVideoTracks(), ...audioStream.getAudioTracks()]);
            const chunks = [];
            let size = 0;
            let limitReached = false;
            discardRecording = false;
            const currentRecorder = new MediaRecorder(combined, { mimeType });
            recorder = currentRecorder;
            currentRecorder.ondataavailable = event => {
                if (!event.data.size) return;
                size += event.data.size;
                if (size <= maxVideoSize) chunks.push(event.data);
                else {
                    limitReached = true;
                    if (currentRecorder.state === 'recording') currentRecorder.stop();
                }
            };
            currentRecorder.onerror = event => {
                discardRecording = true;
                console.error('Error al grabar video:', event.error);
                message.textContent = 'No se pudo grabar el video. Inténtelo de nuevo.';
            };
            currentRecorder.onstop = () => {
                stopTracks(requestedAudio);
                if (audioStream === requestedAudio) audioStream = null;
                if (recorder === currentRecorder) recorder = null;
                if (generation === requestGeneration && !discardRecording) {
                    if (limitReached || size > maxVideoSize) {
                        message.textContent = `El video superó los ${maxVideoSizeMB} MB y no se agregó. Grabe uno más corto.`;
                    } else if (!size) {
                        message.textContent = 'No se pudo guardar el video. Inténtelo de nuevo.';
                    } else {
                        addFiles([new File(chunks, `video-${Date.now()}.${mimeType === 'video/mp4' ? 'mp4' : 'webm'}`, { type: mimeType })]);
                        message.textContent = 'Video agregado al reporte.';
                    }
                }
                updateControls();
            };
            currentRecorder.start(1000);
            message.textContent = `Grabando video con sonido. Máximo ${maxVideoSizeMB} MB.`;
        } catch (error) {
            stopTracks(audioStream);
            audioStream = null;
            recorder = null;
            if (generation === requestGeneration) {
                console.error('No se pudo iniciar la grabación:', error);
                message.textContent = 'No se pudo iniciar la grabación en este navegador.';
            }
        } finally {
            if (generation === requestGeneration) {
                busy = false;
                updateControls();
            }
        }
    }

    openButton.addEventListener('click', openCamera);
    retryButton.addEventListener('click', () => {
        if (busy || recorder) return;
        stopTracks(stream);
        stream = null;
        preview.srcObject = null;
        return openCamera();
    });
    photoButton.addEventListener('click', takePhoto);
    recordButton.addEventListener('click', startRecording);
    stopButton.addEventListener('click', () => {
        if (recorder && recorder.state === 'recording') {
            recorder.stop();
            updateControls();
        }
    });
    closeButton.addEventListener('click', closeCamera);
    panel.addEventListener('cancel', event => {
        event.preventDefault();
        closeCamera();
    });
    settingsButton.addEventListener('click', async () => {
        try {
            await window.Capacitor.Plugins.CameraSettings.open();
        } catch (error) {
            console.error('No se pudo abrir la configuración:', error);
            message.textContent = 'No se pudo abrir la configuración. Abra Ajustes > Aplicaciones > Bitácora > Permisos.';
        }
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') closeCamera();
    });
    window.addEventListener('pagehide', closeCamera);
    updateControls();
    return { close: closeCamera, isBusy: () => busy || !!recorder };
}

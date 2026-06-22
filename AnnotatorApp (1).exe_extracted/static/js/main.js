document.addEventListener('DOMContentLoaded', () => {
    // --- State Elements ---
    let audioElement = new Audio();
    let isPlaying = false;
    let logsArray = [];
    let currentFile = "";
    let currentMotifFile = "Unknown_Motif_Audio";
    let currentEmotionFile = "Unknown_Emotion_Audio";
    
    // --- DOM Elements ---
    const dropZone = document.getElementById('drop-zone');
    const browseBtn = document.getElementById('browse-btn');
    const fileInput = document.getElementById('file-input');
    const playBtn = document.getElementById('play-btn');
    const playIcon = playBtn.querySelector('i');
    
    const currentTimeEl = document.getElementById('current-time');
    const totalTimeEl = document.getElementById('total-time');
    const timeline = document.getElementById('timeline');
    const progress = document.getElementById('progress');
    
    const setStartBtn = document.getElementById('set-start-btn');
    const setEndBtn = document.getElementById('set-end-btn');
    const startInput = document.getElementById('start-input');
    const endInput = document.getElementById('end-input');
    
    const startMarker = document.getElementById('start-marker');
    const endMarker = document.getElementById('end-marker');
    
    const addLogBtn = document.getElementById('add-log-btn');
    const exportBtn = document.getElementById('export-btn');
    const logsBody = document.getElementById('logs-body');

    // Form inputs
    const dateInput = document.getElementById('date-year');
    const thalamInput = document.getElementById('thalam');
    const kalamInput = document.getElementById('kalam');
    const ragamInput = document.getElementById('ragam');
    const mozhiInput = document.getElementById('mozhi');
    const pannInput = document.getElementById('pann');
    const instrumentsInput = document.getElementById('instruments');
    const melamInput = document.getElementById('melam');
    const songTypeInput = document.getElementById('song-type');
    const alapanaTypeInput = document.getElementById('alapana-type');
    const niravalInput = document.getElementById('niraval');
    const kalpanaswaramInput = document.getElementById('kalpanaswaram');
    const sangathiInput = document.getElementById('sangathi');
    const composerInput = document.getElementById('composer');
    const paadiyavarInput = document.getElementById('paadiyavar');
    const songDescriptionInput = document.getElementById('song_description');
    const narrationInput = document.getElementById('narration');
    const nameInput = document.getElementById('name');

    // --- Initialization ---
    renderLogs();
    
    // --- Tamil Transliteration Logic ---
    let transliterationEnabled = true;
    const tamilToggle = document.getElementById('tamil-toggle');
    if(tamilToggle) {
        transliterationEnabled = tamilToggle.checked;
        tamilToggle.addEventListener('change', e => {
            transliterationEnabled = e.target.checked;
        });
    }

    // Toggle with Ctrl+G
    document.addEventListener('keydown', e => {
        if(e.ctrlKey && e.key.toLowerCase() === 'g') {
            e.preventDefault();
            if(tamilToggle) {
                tamilToggle.checked = !tamilToggle.checked;
                transliterationEnabled = tamilToggle.checked;
            }
        }
    });

    const isInputEl = el => el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
    
    async function transliterateWord(word) {
        if(!word.trim()) return word;
        try {
            const url = `https://inputtools.google.com/request?text=${encodeURIComponent(word)}&itc=ta-t-i0-und&num=1`;
            const response = await fetch(url);
            const data = await response.json();
            if(data[0] === 'SUCCESS' && data[1] && data[1][0] && data[1][0][1] && data[1][0][1].length > 0) {
                return data[1][0][1][0];
            }
        } catch(e) {
            console.error("Transliteration error:", e);
        }
        return word;
    }

    document.addEventListener('keydown', async function(e) {
        if(!transliterationEnabled) return;
        if(e.key === ' ' || e.key === 'Enter') {
            const el = e.target;
            if(isInputEl(el) && (el.type === 'text' || el.type === 'search' || el.classList.contains('select2-search__field')) || el.tagName === 'TEXTAREA') {
                // Ignore time inputs
                if(el.classList.contains('time-input')) return;
                
                // Get caret position
                const start = el.selectionStart;
                const end = el.selectionEnd;
                if(start !== end) return; // ignore if text is selected
                
                const val = el.value;
                const textBeforeCaret = val.substring(0, start);
                
                // Find previous word
                const match = textBeforeCaret.match(/([a-zA-Z]+)$/);
                if(match) {
                    const wordToTransliterate = match[1];
                    const wordStart = match.index;
                    
                    // Don't default space key natively if we find a word (we add it after transliteration)
                    e.preventDefault();
                    
                    const tamilWord = await transliterateWord(wordToTransliterate);
                    
                    const isSelect2 = el.classList.contains('select2-search__field');
                    const appendChar = isSelect2 ? '' : (e.key === ' ' ? ' ' : '\n');
                    
                    const newTextBeforeCaret = val.substring(0, wordStart) + tamilWord + appendChar;
                    el.value = newTextBeforeCaret + val.substring(end);
                    
                    // Restore cursor
                    el.selectionStart = el.selectionEnd = newTextBeforeCaret.length;
                    
                    // Trigger input event
                    if (isSelect2 && typeof $ !== 'undefined') {
                        $(el).trigger('input');
                    } else {
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                }
            }
        }
    });
    
    // Preset Date to current Date
    const today = new Date();
    dateInput.value = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')} / ${today.getFullYear()}`;

    // --- Event Listeners ---
    
    // --- Dynamic "Other" Select Handlers ---
    const selectIdsWithOther = ['thalam', 'ragam', 'mozhi', 'pann', 'song-type'];
    selectIdsWithOther.forEach(id => {
        const selectEl = document.getElementById(id);
        const otherInput = document.getElementById(id + '-other');
        if(selectEl && otherInput) {
            selectEl.addEventListener('change', () => {
                if(selectEl.value === 'Other') {
                    otherInput.style.display = 'block';
                } else {
                    otherInput.style.display = 'none';
                    otherInput.value = '';
                }
            });
        }
    });

    // Initialize Select2 for searchable dropdowns
    if (typeof $ !== 'undefined') {
        const selectSelectors = selectIdsWithOther.map(id => '#' + id).join(', ');
        $(selectSelectors).select2({
            width: '100%'
        });
        
        // Ensure Select2 triggers the native change event so our logic for "Other" still works
        $(selectSelectors).on('change', function() {
            this.dispatchEvent(new Event('change'));
        });
    }

    const instOtherCb = document.getElementById('instrument-other-cb');
    const instOtherInput = document.getElementById('instruments-other');
    if(instOtherCb && instOtherInput) {
        instOtherCb.addEventListener('change', () => {
            if(instOtherCb.checked) {
                instOtherInput.style.display = 'block';
            } else {
                instOtherInput.style.display = 'none';
                instOtherInput.value = '';
            }
        });
    }

    // File Upload Handlers
    browseBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length) {
            handleFile(e.target.files[0]);
        }
    });

    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('dragover');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('dragover');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
        if (e.dataTransfer.files.length) {
            handleFile(e.dataTransfer.files[0]);
        }
    });

    function handleFile(file) {
        if (file && file.type.startsWith('audio/')) {
            currentFile = file.name;
            
            // Upload to server
            const formData = new FormData();
            formData.append('file', file);
            dropZone.querySelector('p').textContent = `Uploading: ${file.name}...`;

            fetch('/upload', {
                method: 'POST',
                body: formData
            })
            .then(res => res.json())
            .then(data => {
                if (data.status === 'success') {
                    dropZone.querySelector('p').textContent = `Loaded & Uploaded: ${file.name}`;
                } else {
                    alert("Upload failed: " + data.message);
                    dropZone.querySelector('p').textContent = `Loaded (Upload Failed): ${file.name}`;
                }
            })
            .catch(err => {
                console.error("Error uploading file:", err);
                alert("Error uploading file.");
                dropZone.querySelector('p').textContent = `Loaded (Upload Failed): ${file.name}`;
            });

            // Load locally for playback
            const reader = new FileReader();
            reader.onload = (e) => {
                audioElement.src = e.target.result;
                audioElement.load();
                playIcon.className = "fa-solid fa-play";
                isPlaying = false;
                resetMarkers();
            };
            reader.readAsDataURL(file);

            // Also load into Motif and Emotion
            if (typeof wsMotif !== 'undefined' && wsMotif) {
                currentMotifFile = file.name;
                loadAudioToWS(file, wsMotif);
            }
            if (typeof wsEmotion !== 'undefined' && wsEmotion) {
                currentEmotionFile = file.name;
                loadAudioToWS(file, wsEmotion);
            }
        } else {
            alert("Please drop an audio file.");
        }
    }


    // Audio Metadata Loaded
    audioElement.addEventListener('loadedmetadata', () => {
        totalTimeEl.textContent = formatTime(audioElement.duration);
    });

    // Audio Time Update
    audioElement.addEventListener('timeupdate', () => {
        currentTimeEl.textContent = formatTime(audioElement.currentTime);
        const percent = (audioElement.currentTime / audioElement.duration) * 100;
        progress.style.width = `${percent}%`;
    });

    // Audio Ended
    audioElement.addEventListener('ended', () => {
        isPlaying = false;
        playIcon.className = "fa-solid fa-play";
    });

    // Play/Pause Button
    playBtn.addEventListener('click', () => {
        if(!audioElement.src || audioElement.src.endsWith('/audio/')) {
            alert("Please select an audio file first.");
            return;
        }

        if(isPlaying) {
            audioElement.pause();
            playIcon.className = "fa-solid fa-play";
        } else {
            audioElement.play();
            playIcon.className = "fa-solid fa-pause";
        }
        isPlaying = !isPlaying;
    });

    // Timeline Click
    timeline.addEventListener('click', (e) => {
        if(!audioElement.duration) return;
        const rect = timeline.getBoundingClientRect();
        const pos = (e.clientX - rect.left) / rect.width;
        audioElement.currentTime = pos * audioElement.duration;
    });

    // Set Start Time
    setStartBtn.addEventListener('click', () => {
        if(!audioElement.duration) return;
        const time = audioElement.currentTime;
        startInput.value = formatTime(time);
        
        // Setup Marker
        const percent = (time / audioElement.duration) * 100;
        startMarker.style.left = `${percent}%`;
        startMarker.style.display = 'block';
    });

    // Set End Time
    setEndBtn.addEventListener('click', () => {
        if(!audioElement.duration) return;
        const time = audioElement.currentTime;
        endInput.value = formatTime(time);
        
        // Setup Marker
        const percent = (time / audioElement.duration) * 100;
        endMarker.style.left = `${percent}%`;
        endMarker.style.display = 'block';
    });

    // Component Time Markers
    document.querySelectorAll('.mark-time-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            if(!audioElement.duration || isNaN(audioElement.currentTime)) return;
            const targetId = e.currentTarget.dataset.target;
            const targetInput = document.getElementById(targetId);
            if(targetInput) {
                targetInput.value = formatTime(audioElement.currentTime);
            }
        });
    });

    // Add Log
    addLogBtn.addEventListener('click', () => {
        // Validate Inputs
        if(!currentFile) return alert("Select an audio file first.");
        if(!startInput.value) return alert("Please set a start time.");
        if(!endInput.value) return alert("Please set an end time.");
        if(!nameInput.value) return alert("Please enter a label name (பெயர்).");
        if(!thalamInput.value) return alert("Please select or enter தாளம்.");
        if(!ragamInput.value) return alert("Please select or enter ராகம்.");
        if(!songDescriptionInput.value.trim()) return alert("Please enter பாடல் விளக்கம்.");
        if(!narrationInput.value.trim()) return alert("Please enter பாடல் விவரிப்பு.");

        const [dateStr, yearStr] = dateInput.value.split('/').map(s => s.trim());

        function getTamilText(selectEl, otherElId) {
            if (!selectEl) return '';
            if (selectEl.value === 'Other') {
                return document.getElementById(otherElId)?.value || 'மற்றவை';
            }
            if (!selectEl.value) return '';
            return selectEl.options[selectEl.selectedIndex].text;
        }

        const instOtherInput = document.getElementById('instruments-other');
        let selectedInstruments = [];
        document.querySelectorAll('input[name="instrument"]:checked').forEach(cb => {
            if(cb.value === 'Other') {
                selectedInstruments.push(instOtherInput && instOtherInput.value.trim() ? instOtherInput.value.trim() : 'மற்றவை');
            } else {
                selectedInstruments.push(cb.value);
            }
        });
        const instrumentsStr = selectedInstruments.join(', ');

        // Create log object
        const logEntry = {
            id: Date.now().toString(),
            date: dateStr || '',
            year: yearStr || '',
            start: startInput.value,
            end: endInput.value,
            name: nameInput.value,
            thalam: getTamilText(thalamInput, 'thalam-other'),
            kalam: kalamInput.value,
            ragam: getTamilText(ragamInput, 'ragam-other'),
            mozhi: getTamilText(mozhiInput, 'mozhi-other'),
            pann: getTamilText(pannInput, 'pann-other'),
            instruments: instrumentsStr,
            melam: melamInput ? melamInput.value : '',
            song_type: getTamilText(songTypeInput, 'song-type-other'),
            alapana_type: alapanaTypeInput.value,
            alapana_type_start: document.getElementById('alapana-type-start')?.value || '',
            alapana_type_end: document.getElementById('alapana-type-end')?.value || '',
            niraval: niravalInput.value,
            niraval_start: document.getElementById('niraval-start')?.value || '',
            niraval_end: document.getElementById('niraval-end')?.value || '',
            kalpanaswaram: kalpanaswaramInput.value,
            kalpanaswaram_start: document.getElementById('kalpanaswaram-start')?.value || '',
            kalpanaswaram_end: document.getElementById('kalpanaswaram-end')?.value || '',
            sangathi: sangathiInput.value,
            sangathi_start: document.getElementById('sangathi-start')?.value || '',
            sangathi_end: document.getElementById('sangathi-end')?.value || '',
            composer: composerInput.value,
            paadiyavar: paadiyavarInput.value,
            song_description: songDescriptionInput.value,
            narration: narrationInput.value,
            filename: currentFile
        };

        logsArray.push(logEntry);
        renderLogs();
        
        // Reset Inputs (keep date, file, and dropdowns for ease of adding multiple, only reset time/name)
        document.querySelectorAll('input[name="instrument"]').forEach(cb => cb.checked = false);
        const instOtherInputForReset = document.getElementById('instruments-other');
        if(instOtherInputForReset) {
            instOtherInputForReset.style.display = 'none';
            instOtherInputForReset.value = '';
        }
        startInput.value = '';
        endInput.value = '';
        document.querySelectorAll('.time-capture-btn-group input').forEach(inp => inp.value = '');
        kalamInput.value = '';
        niravalInput.value = '';
        kalpanaswaramInput.value = '';
        composerInput.value = '';
        paadiyavarInput.value = '';
        songDescriptionInput.value = '';
        narrationInput.value = '';
        nameInput.value = '';
        resetMarkers();
        updateSongDetailsDisplay();
    });

    // Export / Save CSV
    exportBtn.addEventListener('click', () => {
        if(logsArray.length === 0) {
            alert("No logs to save.");
            return;
        }

        // Send to backend
        fetch('/save', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(logsArray)
        })
        .then(res => res.json())
        .then(data => {
            if(data.status === 'success') {
                alert("Logs successfully appended to CSV and saved on the server!");
                // Clear active logs if preferred
                logsArray = [];
                renderLogs();
            } else {
                alert("Failed to save: " + data.message);
            }
        })
        .catch(err => {
            console.error(err);
            alert("Error connecting to server to save logs.");
        });
    });

    // --- Helper Functions ---

    function updateSongDetailsDisplay() {
        const motifDetails = document.getElementById('motif-song-details');
        const emotionDetails = document.getElementById('emotion-song-details');

        if (logsArray.length === 0) {
            if (motifDetails) motifDetails.style.display = 'none';
            if (emotionDetails) emotionDetails.style.display = 'none';
            return;
        }

        const lastLog = logsArray[logsArray.length - 1];
        
        const songName = lastLog.name || '-';
        const thalam = lastLog.thalam || '-';
        const ragam = lastLog.ragam || '-';
        const pann = lastLog.pann || '-';
        
        const detailsText = `பாடல்: ${songName} | தாளம்: ${thalam} | ராகம்: ${ragam} | பண்: ${pann}`;
        
        if (motifDetails) {
            motifDetails.textContent = detailsText;
            motifDetails.style.display = 'block';
        }
        if (emotionDetails) {
            emotionDetails.textContent = detailsText;
            emotionDetails.style.display = 'block';
        }
    }


    function formatTime(seconds) {
        if(isNaN(seconds)) return "00:00.0";
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 10);
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${ms}`;
    }

    function resetMarkers() {
        startInput.value = '';
        endInput.value = '';
        document.querySelectorAll('.time-capture-btn-group input').forEach(inp => inp.value = '');
        startMarker.style.display = 'none';
        endMarker.style.display = 'none';
    }

    function renderLogs() {
        logsBody.innerHTML = '';
        
        if(logsArray.length === 0) {
            logsBody.innerHTML = '<tr class="empty-row"><td colspan="20">இன்னும் சிறுகுறிப்புகள் இல்லை.</td></tr>';
            return;
        }

        logsArray.forEach(log => {
            const tr = document.createElement('tr');
            
            // Build cell contents
            tr.innerHTML = `
                <td>${log.start}</td>
                <td>${log.end}</td>
                <td><strong>${log.name}</strong></td>
                <td>${log.thalam ? `<span class="tag-badge">${log.thalam}</span>` : '-'}</td>
                <td>${log.kalam ? `<span class="tag-badge">${log.kalam}</span>` : '-'}</td>
                <td>${log.ragam ? `<span class="tag-badge">${log.ragam}</span>` : '-'}</td>
                <td>${log.mozhi ? `<span class="tag-badge">${log.mozhi}</span>` : '-'}</td>
                <td>${log.pann ? `<span class="tag-badge">${log.pann}</span>` : '-'}</td>
                <td>${log.instruments ? `<span class="tag-badge">${log.instruments}</span>` : '-'}</td>
                <td>${log.song_type ? `<span class="tag-badge">${log.song_type}</span>` : '-'}</td>
                <td>${log.alapana_type ? `<span class="tag-badge">${log.alapana_type}</span>` : '-'}</td>
                <td>${log.niraval ? `<span class="tag-badge">${log.niraval}</span>` : '-'}</td>
                <td>${log.kalpanaswaram ? `<span class="tag-badge">${log.kalpanaswaram}</span>` : '-'}</td>
                <td>${log.sangathi ? `<span class="tag-badge">${log.sangathi}</span>` : '-'}</td>
                <td>${log.composer ? `<span class="tag-badge">${log.composer}</span>` : '-'}</td>
                <td>${log.paadiyavar ? `<span class="tag-badge">${log.paadiyavar}</span>` : '-'}</td>
                <td>${log.song_description ? `<span class="tag-badge">${log.song_description}</span>` : '-'}</td>
                <td>${log.narration ? `<span class="tag-badge">${log.narration}</span>` : '-'}</td>
                <td>
                    <button class="icon-btn delete-log" data-id="${log.id}" title="Delete Log">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </td>
            `;
            
            logsBody.appendChild(tr);
        });
    }

    // Handle Log Deletion
    logsBody.addEventListener('click', (e) => {
        const btn = e.target.closest('.delete-log');
        if (!btn) return;
        const id = btn.dataset.id;
        logsArray = logsArray.filter(l => l.id !== id);
        renderLogs();
        updateSongDetailsDisplay();
    });

    // ==========================================
    // TABS LOGIC
    // ==========================================
    const tabs = document.querySelectorAll('.nav-tab');
    const panes = document.querySelectorAll('.tab-pane');
    
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            panes.forEach(p => p.classList.remove('active'));
            
            tab.classList.add('active');
            const target = tab.getAttribute('data-tab');
            document.getElementById(target).classList.add('active');
            
            // Re-render wavesurfer if needed when tab is visible
            if (target === 'tab-motif' && wsMotif) wsMotif.drawBuffer();
            if (target === 'tab-emotion' && wsEmotion) wsEmotion.drawBuffer();
        });
    });

    // ==========================================
    // AUDIO & WAVESURFER LOGIC FOR NEW INTERFACES
    // ==========================================
    let wsMotif, wsEmotion;
    let wsMotifRegions, wsEmotionRegions;

    function initWaveSurfer(containerId) {
        return WaveSurfer.create({
            container: `#${containerId}`,
            waveColor: 'violet',
            progressColor: 'purple',
            cursorColor: '#333',
            barWidth: 2,
            barRadius: 3,
            cursorWidth: 1,
            height: 128,
            barGap: 2,
            normalize: true
        });
    }

    function formatWaveTime(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 100);
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
    }

    /**
     * Parses a time string like "mm:ss.ms" or "mm:ss" back to total seconds.
     * Returns NaN if the string is invalid or empty.
     */
    function parseTimeToSeconds(str) {
        if (!str || !str.trim()) return NaN;
        // Accepts formats: "01:23.45", "1:23.4", "01:23"
        const match = str.trim().match(/^(\d+):(\d{1,2})(?:\.(\d+))?$/);
        if (!match) return NaN;
        const mins = parseInt(match[1], 10);
        const secs = parseInt(match[2], 10);
        const fracStr = match[3] || '0';
        // Normalise fraction: "45" → 0.45, "4" → 0.4, "450" → 0.45 (treat as hundredths)
        const frac = parseFloat('0.' + fracStr);
        return mins * 60 + secs + frac;
    }

    if(typeof WaveSurfer !== 'undefined') {
        wsMotif = initWaveSurfer('motif-waveform');
        wsEmotion = initWaveSurfer('emotion-waveform');
        
        // Timeline embedded inside the waveform (no external container = no duplication)
        wsMotif.registerPlugin(WaveSurfer.Timeline.create());
        wsEmotion.registerPlugin(WaveSurfer.Timeline.create());

        wsMotifRegions = wsMotif.registerPlugin(WaveSurfer.Regions.create());
        wsEmotionRegions = wsEmotion.registerPlugin(WaveSurfer.Regions.create());

        // Wire up time displays
        function wireTimeDisplay(wsInstance, prefix) {
            const curEl = document.getElementById(`${prefix}-current-time`);
            const totEl = document.getElementById(`${prefix}-total-time`);
            if (!curEl || !totEl) return;
            wsInstance.on('ready', () => {
                const d = wsInstance.getDuration();
                totEl.textContent = formatWaveTime(d);
            });
            wsInstance.on('timeupdate', (ct) => {
                curEl.textContent = formatWaveTime(ct);
            });
        }
        wireTimeDisplay(wsMotif, 'motif');
        wireTimeDisplay(wsEmotion, 'emotion');

        // Setup Controls
        setupWaveSurferControls('motif', wsMotif, wsMotifRegions);
        setupWaveSurferControls('emotion', wsEmotion, wsEmotionRegions);
    }

    function loadAudioToWS(file, wsInstance) {
        const url = URL.createObjectURL(file);
        wsInstance.load(url);
    }

    function setupWaveSurferControls(prefix, wsInstance, wsRegions) {
        const playBtn = document.getElementById(`${prefix}-play-pause-btn`);
        const addRegionBtn = document.getElementById(`${prefix}-add-region-btn`);
        const zoomInBtn = document.getElementById(`${prefix}-zoom-in`);
        const zoomOutBtn = document.getElementById(`${prefix}-zoom-out`);
        const tableBody = document.getElementById(`${prefix}-regions-table-body`);
        
        if(playBtn) {
            playBtn.addEventListener('click', () => {
                wsInstance.playPause();
                playBtn.innerHTML = wsInstance.isPlaying() ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
            });
            wsInstance.on('pause', () => playBtn.innerHTML = '<i class="fa-solid fa-play"></i>');
            wsInstance.on('play', () => playBtn.innerHTML = '<i class="fa-solid fa-pause"></i>');
        }

        // Track zoom level manually (WaveSurfer v7 has no .params)
        let currentZoom = 50;
        if(zoomInBtn) zoomInBtn.addEventListener('click', () => {
            currentZoom = currentZoom * 1.5;
            wsInstance.zoom(currentZoom);
        });
        if(zoomOutBtn) zoomOutBtn.addEventListener('click', () => {
            currentZoom = Math.max(10, currentZoom / 1.5);
            wsInstance.zoom(currentZoom);
        });

        if(addRegionBtn) {
            addRegionBtn.addEventListener('click', () => {
                if (prefix === 'emotion') {
                    wsRegions.getRegions().forEach(r => r.remove());
                }
                const totalDur = wsInstance.getDuration() || 10;
                const currentTime = wsInstance.getCurrentTime() || 0;
                const r = wsRegions.addRegion({
                    start: currentTime,
                    end: Math.min(currentTime + 5, totalDur),
                    color: 'rgba(99, 102, 241, 0.25)',
                    drag: true,
                    resize: true,
                    id: 'reg_' + Math.random().toString(36).substring(2, 9)
                });
                renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
            });
        }
        
        // --- WaveSurfer v7 Region Event Logic ---
        // Catch-all plugin events
        wsRegions.on('region-created', (region) => {
            if (prefix === 'emotion') {
                wsRegions.getRegions().forEach(r => {
                    if (r.id !== region.id) r.remove();
                });
            }
            attachRegionEvents(region, prefix, wsInstance, wsRegions, tableBody);
            renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
        });

        wsRegions.on('region-updated', (region) => {
            renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
        });

        wsRegions.on('region-removed', () => {
            renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
        });

        // Use pointerup on the entire waveform container as a final insurance policy
        const waveContainer = document.querySelector(`#${prefix}-waveform`);
        if (waveContainer) {
            waveContainer.addEventListener('pointerup', () => {
                // Short delay to allow WaveSurfer to finish updating the region object's properties
                setTimeout(() => {
                    renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
                }, 150);
            }, true);
        }

        // --- Time-Tag Controls (Set Start / Set End / Tag Region) ---
        const tagStartInput = document.getElementById(`${prefix}-tag-start`);
        const tagEndInput   = document.getElementById(`${prefix}-tag-end`);
        const setStartTagBtn = document.getElementById(`${prefix}-set-start-btn`);
        const setEndTagBtn   = document.getElementById(`${prefix}-set-end-btn`);
        const tagRegionBtn   = document.getElementById(`${prefix}-tag-region-btn`);

        if (setStartTagBtn && tagStartInput) {
            setStartTagBtn.addEventListener('click', () => {
                const ct = wsInstance.getCurrentTime();
                if (isNaN(ct)) return;
                tagStartInput.value = formatWaveTime(ct);
                // Flash button to give acknowledgement
                setStartTagBtn.style.transform = 'scale(0.92)';
                setTimeout(() => setStartTagBtn.style.transform = '', 150);
            });
        }

        if (setEndTagBtn && tagEndInput) {
            setEndTagBtn.addEventListener('click', () => {
                const ct = wsInstance.getCurrentTime();
                if (isNaN(ct)) return;
                tagEndInput.value = formatWaveTime(ct);
                setEndTagBtn.style.transform = 'scale(0.92)';
                setTimeout(() => setEndTagBtn.style.transform = '', 150);
            });
        }

        if (tagRegionBtn) {
            tagRegionBtn.addEventListener('click', () => {
                const startSec = parseTimeToSeconds(tagStartInput ? tagStartInput.value : '');
                const endSec   = parseTimeToSeconds(tagEndInput   ? tagEndInput.value   : '');
                const totalDur = wsInstance.getDuration() || 0;

                if (isNaN(startSec) || isNaN(endSec)) {
                    alert('Please set valid Start and End times before tagging.');
                    return;
                }
                if (startSec >= endSec) {
                    alert('Start time must be earlier than End time.');
                    return;
                }
                if (endSec > totalDur && totalDur > 0) {
                    alert(`End time (${formatWaveTime(endSec)}) exceeds audio duration (${formatWaveTime(totalDur)}).`);
                    return;
                }

                if (prefix === 'emotion') {
                    wsRegions.getRegions().forEach(r => r.remove());
                }

                // Add region at the specified times
                const r = wsRegions.addRegion({
                    start: startSec,
                    end: endSec,
                    color: 'rgba(16, 185, 129, 0.22)',
                    drag: true,
                    resize: true,
                    id: 'reg_' + Math.random().toString(36).substring(2, 9)
                });

                // Clear the inputs after tagging
                if (tagStartInput) tagStartInput.value = '';
                if (tagEndInput)   tagEndInput.value   = '';

                // Scroll table into view
                if (tableBody) {
                    tableBody.closest('section')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }

                // Visual flash on the Tag Region button
                tagRegionBtn.style.background = 'var(--success)';
                setTimeout(() => tagRegionBtn.style.background = '', 600);
            });
        }
    }

    function attachRegionEvents(region, prefix, wsInstance, wsRegions, tableBody) {
        // Individual region events for immediate responsiveness
        region.on('update', () => {
            // Optional: realtime update while dragging
            // renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
        });

        region.on('update-end', () => {
            renderRegionsList(prefix, wsInstance, wsRegions, tableBody);
        });
        
        region.on('click', () => {
            region.play();
        });
    }

    function renderRegionsList(prefix, wsInstance, wsRegions, tableBody) {
        if(!tableBody) return;
        // Sort regions by start time so the table matches the wave visually
        const regions = wsRegions.getRegions().sort((a, b) => a.start - b.start);
        if(regions.length === 0) {
            tableBody.innerHTML = `<tr class="empty-row"><td colspan="10">No regions added.</td></tr>`;
            return;
        }

        tableBody.innerHTML = '';
        regions.forEach(r => {
            const tr = document.createElement('tr');
            
            // Common columns
            const playHtml = `<td><button class="icon-btn play-region-btn" style="color:var(--success); border:none; background:transparent;" data-id="${r.id}"><i class="fa-solid fa-play"></i></button></td>`;
            const startHtml = `<td>${formatWaveTime(r.start)}</td>`;
            const endHtml = `<td>${formatWaveTime(r.end)}</td>`;
            
            if (prefix === 'motif') {
                tr.innerHTML = playHtml + startHtml + endHtml + `
                    <td><input type="text" class="styled-input motif-input" data-id="${r.id}" value="${r.content || ''}" placeholder="Enter motif layers..."></td>
                    <td>
                        <button class="icon-btn save-region-db-btn" data-id="${r.id}" style="color:var(--success); border:none; background:transparent;" title="Save Log to DB"><i class="fa-solid fa-floppy-disk"></i></button>
                        <button class="icon-btn download-region-btn" data-id="${r.id}" style="color:var(--primary); border:none; background:transparent;" title="Save Audio"><i class="fa-solid fa-download"></i></button>
                        <button class="icon-btn delete-region-btn" data-id="${r.id}" style="color:var(--danger); border:none; background:transparent;" title="Delete Region"><i class="fa-solid fa-xmark"></i></button>
                    </td>
                `;
            } else if (prefix === 'emotion') {
                const emotionOptions = [
                    "நகை – Laughter / Joy",
                    "அழுகை – Crying / Sorrow",
                    "இளிவரல் – Shame / Humiliation",
                    "மருட்கை – Astonishment / Wonder",
                    "அச்சம் – Fear",
                    "பெருமிதம் – Pride / Delight",
                    "வெகுளி – Anger",
                    "உவகை – Pleasure / Happiness"
                ];
                
                function makeSelect(val, cls, id, placeholder) {
                    let opts = `<option value="">${placeholder}</option>`;
                    emotionOptions.forEach(opt => {
                        opts += `<option value="${opt}" ${val === opt ? 'selected' : ''}>${opt}</option>`;
                    });
                    return `<select class="styled-input ${cls}" data-id="${id}" style="min-width: 140px;">${opts}</select>`;
                }

                tr.innerHTML = playHtml + startHtml + endHtml + `
                    <td>${makeSelect(r.emotion1, 'emotion1-select', r.id, 'Select Primary')}</td>
                    <td>${makeSelect(r.emotion2, 'emotion2-select', r.id, '2nd Emotion')}</td>
                    <td>${makeSelect(r.emotion3, 'emotion3-select', r.id, '3rd Emotion')}</td>
                    <td>
                        <button class="icon-btn save-region-db-btn" data-id="${r.id}" style="color:var(--success); border:none; background:transparent;" title="Save Log to DB"><i class="fa-solid fa-floppy-disk"></i></button>
                        <button class="icon-btn download-region-btn" data-id="${r.id}" style="color:var(--primary); border:none; background:transparent;" title="Save Audio"><i class="fa-solid fa-download"></i></button>
                        <button class="icon-btn delete-region-btn" data-id="${r.id}" style="color:var(--danger); border:none; background:transparent;" title="Delete Region"><i class="fa-solid fa-xmark"></i></button>
                    </td>
                `;
            }
            
            tableBody.appendChild(tr);
        });

        // Attach region events for new elements
        tableBody.querySelectorAll('.play-region-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const id = e.currentTarget.dataset.id;
                const r = wsRegions.getRegions().find(reg => reg.id === id);
                if(r) {
                    r.play();
                    // Enforce precise stopping
                    const stopListener = (currentTime) => {
                        if(currentTime >= r.end) {
                            wsInstance.pause();
                            wsInstance.un('timeupdate', stopListener);
                        }
                    };
                    wsInstance.on('timeupdate', stopListener);
                    // Handle manual pause
                    wsInstance.once('pause', () => wsInstance.un('timeupdate', stopListener));
                }
            });
        });

        tableBody.querySelectorAll('.delete-region-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const id = e.currentTarget.dataset.id;
                const r = wsRegions.getRegions().find(reg => reg.id === id);
                if(r) r.remove();
            });
        });
        
        tableBody.querySelectorAll('.download-region-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const id = e.currentTarget.dataset.id;
                const r = wsRegions.getRegions().find(reg => reg.id === id);
                if(r) downloadRegionAudio(wsInstance, r, prefix);
            });
        });

        tableBody.querySelectorAll('.save-region-db-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const id = e.currentTarget.dataset.id;
                const r = wsRegions.getRegions().find(reg => reg.id === id);
                if(r) {
                    const row = btn.closest('tr');
                    const payload = [];
                    if (prefix === 'motif') {
                        payload.push({
                            filename: currentMotifFile,
                            start: formatWaveTime(r.start),
                            end: formatWaveTime(r.end),
                            motif: r.content || ''
                        });
                        try {
                            const res = await fetch('/save_motif', {
                                method: 'POST',
                                headers: {'Content-Type': 'application/json'},
                                body: JSON.stringify(payload)
                            });
                            const data = await res.json();
                            if(data.status === 'success') {
                                row.style.backgroundColor = 'rgba(16, 185, 129, 0.1)';
                                btn.style.display = 'none'; // Hide save button when saved
                                alert('Motif Log Saved successfully!');
                            }
                        } catch(e) { console.error('Error saving motif', e); }
                    } else if (prefix === 'emotion') {
                        payload.push({
                            filename: currentEmotionFile,
                            start: formatWaveTime(r.start),
                            end: formatWaveTime(r.end),
                            emotion1: r.emotion1 || '',
                            emotion2: r.emotion2 || '',
                            emotion3: r.emotion3 || ''
                        });
                        try {
                            const res = await fetch('/save_emotion', {
                                method: 'POST',
                                headers: {'Content-Type': 'application/json'},
                                body: JSON.stringify(payload)
                            });
                            const data = await res.json();
                            if(data.status === 'success') {
                                row.style.backgroundColor = 'rgba(16, 185, 129, 0.1)';
                                btn.style.display = 'none'; // Hide save button when saved
                                alert('Emotion Log Saved successfully!');
                            }
                        } catch(e) { console.error('Error saving emotion', e); }
                    }
                }
            });
        });

        // Keep content synced
        if(prefix === 'motif') {
            tableBody.querySelectorAll('.motif-input').forEach(inp => {
                inp.addEventListener('input', (e) => {
                    const r = wsRegions.getRegions().find(reg => reg.id === e.target.dataset.id);
                    if(r) r.content = e.target.value;
                });
            });
        }
        if(prefix === 'emotion') {
            tableBody.querySelectorAll('.emotion1-select').forEach(inp => {
                inp.addEventListener('change', (e) => {
                    const r = wsRegions.getRegions().find(reg => reg.id === e.target.dataset.id);
                    if(r) r.emotion1 = e.target.value;
                });
            });
            tableBody.querySelectorAll('.emotion2-select').forEach(inp => {
                inp.addEventListener('change', (e) => {
                    const r = wsRegions.getRegions().find(reg => reg.id === e.target.dataset.id);
                    if(r) r.emotion2 = e.target.value;
                });
            });
            tableBody.querySelectorAll('.emotion3-select').forEach(inp => {
                inp.addEventListener('change', (e) => {
                    const r = wsRegions.getRegions().find(reg => reg.id === e.target.dataset.id);
                    if(r) r.emotion3 = e.target.value;
                });
            });
        }
    }

    // Connect export buttons to download a CSV mapping for Motif and Emotion respectively!
    const exportMotifBtn = document.getElementById('export-motif-btn');
    if (exportMotifBtn) {
        exportMotifBtn.addEventListener('click', () => {
            if (!wsMotifRegions) return;
            const regions = wsMotifRegions.getRegions();
            let csvContent = "data:text/csv;charset=utf-8,Start Time,End Time,Motif Layers\n";
            regions.forEach(r => {
                csvContent += `${formatWaveTime(r.start)},${formatWaveTime(r.end)},"${(r.content || '').replace(/"/g, '""')}"\n`;
            });
            const encodedUri = encodeURI(csvContent);
            const link = document.createElement("a");
            link.setAttribute("href", encodedUri);
            link.setAttribute("download", "motif_annotations.csv");
            document.body.appendChild(link);
            link.click();
            link.remove();
        });
    }

    const exportEmotionBtn = document.getElementById('export-emotion-btn');
    if (exportEmotionBtn) {
        exportEmotionBtn.addEventListener('click', () => {
            if (!wsEmotionRegions) return;
            const regions = wsEmotionRegions.getRegions();
            let csvContent = "data:text/csv;charset=utf-8,Start Time,End Time,Primary Emotion (Score 1),2nd Emotion,3rd Emotion\n";
            regions.forEach(r => {
                csvContent += `${formatWaveTime(r.start)},${formatWaveTime(r.end)},"${(r.emotion1 || '').replace(/"/g, '""')}","${(r.emotion2 || '').replace(/"/g, '""')}","${(r.emotion3 || '').replace(/"/g, '""')}"\n`;
            });
            const encodedUri = encodeURI(csvContent);
            const link = document.createElement("a");
            link.setAttribute("href", encodedUri);
            link.setAttribute("download", "emotion_annotations.csv");
            document.body.appendChild(link);
            link.click();
            link.remove();
        });
    }

    // --- AUDIO REGION DOWNLOAD LOGIC ---
    async function downloadRegionAudio(wsInstance, r, prefix) {
        const originalUrl = wsInstance.getMediaElement().src; 
        if (!originalUrl) {
            alert("No audio source available. Please load an audio file first.");
            return;
        }
        try {
            const response = await fetch(originalUrl);
            const arrayBuffer = await response.arrayBuffer();
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
            
            const startSample = Math.floor(r.start * audioBuffer.sampleRate);
            const endSample = Math.floor(r.end * audioBuffer.sampleRate);
            const frameCount = endSample - startSample;
            
            if (frameCount <= 0) return;

            const offlineCtx = new window.OfflineAudioContext(audioBuffer.numberOfChannels, frameCount, audioBuffer.sampleRate);
            const source = offlineCtx.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(offlineCtx.destination);
            source.start(0, r.start, frameCount / audioBuffer.sampleRate);
            
            const renderedBuffer = await offlineCtx.startRendering();
            const wavBlob = bufferToWav(renderedBuffer);
            const url = URL.createObjectURL(wavBlob);
            const a = document.createElement('a');
            a.href = url;
            
            // Generate filename based on motif/emotion metadata
            let filename = prefix + "_clip_" + Math.floor(r.start) + "sTo" + Math.floor(r.end) + "s";
            if (prefix === 'motif' && r.content) {
                filename += "_" + r.content.replace(/[^a-z0-9]/gi, '_').toLowerCase();
            } else if (prefix === 'emotion' && r.emotion1) {
                filename += "_" + r.emotion1.replace(/[^a-z0-9]/gi, '_').toLowerCase();
            }
            
            a.download = filename + '.wav';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch(e) {
            console.error("Audio save error:", e);
            alert("An error occurred while trying to save the audio.");
        }
    }

    function bufferToWav(abuffer) {
        let numOfChan = abuffer.numberOfChannels,
        length = abuffer.length * numOfChan * 2 + 44,
        buffer = new ArrayBuffer(length),
        view = new DataView(buffer),
        channels = [], i, sample,
        pos = 0;

        setUint32(0x46464952); // "RIFF"
        setUint32(length - 8); // file length - 8
        setUint32(0x45564157); // "WAVE"

        setUint32(0x20746d66); // "fmt " chunk
        setUint32(16); // length = 16
        setUint16(1); // PCM (uncompressed)
        setUint16(numOfChan);
        setUint32(abuffer.sampleRate);
        setUint32(abuffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
        setUint16(numOfChan * 2); // block-align
        setUint16(16); // 16-bit (hardcoded in this plugin)

        setUint32(0x61746164); // "data" - chunk
        setUint32(length - pos - 4); // chunk length

        for(i = 0; i < abuffer.numberOfChannels; i++)
            channels.push(abuffer.getChannelData(i));

        let offset = 0;
        while(pos < length) {
            for(i = 0; i < numOfChan; i++) {
                sample = Math.max(-1, Math.min(1, channels[i][offset])); 
                sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767)|0; 
                view.setInt16(pos, sample, true); 
                pos += 2;
            }
            offset++; 
        }

        return new Blob([buffer], {type: "audio/wav"});

        function setUint16(data) { view.setUint16(pos, data, true); pos += 2; }
        function setUint32(data) { view.setUint32(pos, data, true); pos += 4; }
    }

});

document.addEventListener('DOMContentLoaded', () => {
  const els = id => document.getElementById(id);
  const topicInput = els('topicInput');
  const detailsInput = els('detailsInput');
  const durationInput = els('durationInput');
  const generateScriptBtn = els('generateScriptBtn');
  const scriptOutput = els('scriptOutput');
  const parseBtn = els('parseBtn');
  const pasteBtn = els('pasteBtn');
  const generateVoiceBtn = els('generateVoiceBtn');
  const downloadAllVoiceBtn = els('downloadAllVoiceBtn');
  const resetBtn = els('resetBtn');
  const voiceList = els('voiceList');
  const sceneCount = els('sceneCount');
  const progressSection = els('progressSection');
  const progressFill = els('progressFill');
  const progressText = els('progressText');
  const apiTokenInput = els('apiTokenInput');
  const outputPathInput = els('outputPath');
  const saveSettingsBtn = els('saveSettingsBtn');

  let visuals = [];
  let results = {};

  const token = localStorage.getItem('hf_token') || '';
  if (token) apiTokenInput.value = token;
  const outPath = localStorage.getItem('output_path') || 'Downloads/Narration';
  if (outPath) outputPathInput.value = outPath;

  function getApiToken() {
    return apiTokenInput.value.trim() || token;
  }

  function showToast(msg) {
    const container = document.querySelector('.toast-container') || (() => {
      const c = document.createElement('div');
      c.className = 'toast-container';
      document.body.appendChild(c);
      return c;
    })();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => { el.remove(); }, 3000);
  }

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
    });
  });

  generateScriptBtn.addEventListener('click', async () => {
    const topic = topicInput.value.trim();
    if (!topic) { showToast('Enter a story idea first.'); return; }
    const duration_seconds = parseInt(durationInput.value) || 30;
    const details = detailsInput.value.trim();
    generateScriptBtn.disabled = true;
    generateScriptBtn.textContent = 'Generating...';
    try {
      const res = await fetch('/api/generate-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, duration_seconds, details })
      });
      const data = await res.json();
      if (data.script) {
        scriptOutput.value = data.script;
        scriptOutput.readOnly = false;
        parseBtn.disabled = false;
        showToast('Script generated! Review and click Parse.');
      } else {
        showToast('Generation failed.');
      }
    } catch (e) {
      showToast('Error: ' + e.message);
    }
    generateScriptBtn.disabled = false;
    generateScriptBtn.textContent = 'Generate Script';
  });

  pasteBtn.addEventListener('click', () => {
    scriptOutput.readOnly = false;
    scriptOutput.focus();
    showToast('Paste your script, then click Parse Visual Prompts.');
  });

  parseBtn.addEventListener('click', async () => {
    const script = scriptOutput.value;
    if (!script.trim()) { showToast('Script is empty.'); return; }
    try {
      const res = await fetch('/api/parse-visuals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ script })
      });
      const data = await res.json();
      visuals = data.visuals || [];
      results = {};
      if (visuals.length === 0) {
        showToast('No [visual: ...] tags found.');
        return;
      }
      renderVoiceList();
      generateVoiceBtn.disabled = false;
      document.querySelector('[data-tab="voice"]').click();
      showToast(`Found ${visuals.length} scenes for narration.`);
    } catch (e) {
      showToast('Error: ' + e.message);
    }
  });

  generateVoiceBtn.addEventListener('click', () => {
    const token = getApiToken();
    let fullUrl = `/api/generate-all-speech?texts=${encodeURIComponent(JSON.stringify(visuals))}`;
    if (token) fullUrl += `&token=${encodeURIComponent(token)}`;
    generateVoiceBtn.disabled = true;
    generateVoiceBtn.textContent = 'Generating...';
    progressSection.style.display = 'flex';
    progressFill.style.width = '0%';
    progressText.textContent = `0/${visuals.length}`;

    visuals.forEach(v => { v.status = 'pending'; });
    renderVoiceList();

    const evtSource = new EventSource(fullUrl);
    evtSource.onmessage = (e) => {
      const data = JSON.parse(e.data);
      if (data.status === 'complete') {
        evtSource.close();
        generateVoiceBtn.disabled = false;
        generateVoiceBtn.textContent = 'Generate All Voice';
        downloadAllVoiceBtn.disabled = false;
        showToast('All voice clips generated!');
        return;
      }
      const idx = data.index;
      results[idx] = data;
      if (data.status === 'done') {
        updateVoiceCard(idx, data.audio_b64, data.format, 'done');
      } else if (data.status === 'failed') {
        updateVoiceCard(idx, null, null, 'failed', data.error);
      }
      updateProgress();
    };
    evtSource.onerror = () => {
      evtSource.close();
      generateVoiceBtn.disabled = false;
      generateVoiceBtn.textContent = 'Generate All Voice';
      showToast('Connection lost. Try again.');
    };
  });

  function updateVoiceCard(index, audioB64, format, status, error) {
    const card = document.querySelector(`[data-index="${index}"]`);
    if (!card) return;
    card.className = `voice-card ${status}`;
    const badge = card.querySelector('.voice-badge');
    badge.textContent = status === 'done' ? 'Done' : status === 'failed' ? 'Failed' : 'Generating';
    badge.className = `voice-badge ${status}`;

    const statusIcon = card.querySelector('.voice-status-icon');
    const audioPlayer = card.querySelector('.audio-player');
    const playBtn = card.querySelector('.play-btn');
    const dlBtn = card.querySelector('.download-voice-btn');

    if (status === 'done' && audioB64) {
      statusIcon.textContent = '';
      const audioSrc = `data:audio/${format || 'wav'};base64,${audioB64}`;
      audioPlayer.src = audioSrc;
      audioPlayer.style.display = 'block';
      playBtn.style.display = 'inline-flex';
      playBtn.onclick = () => {
        if (audioPlayer.paused) {
          audioPlayer.play();
        } else {
          audioPlayer.pause();
          audioPlayer.currentTime = 0;
        }
      };
      audioPlayer.onended = () => {
        playBtn.textContent = 'Play';
      };
      audioPlayer.onplay = () => {
        playBtn.textContent = 'Pause';
      };
      audioPlayer.onpause = () => {
        playBtn.textContent = 'Play';
      };
      if (dlBtn) {
        dlBtn.style.display = 'inline-flex';
        dlBtn.onclick = () => downloadAudio(audioSrc, index, format);
      }
    } else if (status === 'failed') {
      statusIcon.textContent = '';
      playBtn.style.display = 'none';
      if (dlBtn) dlBtn.style.display = 'none';
      const errorEl = card.querySelector('.voice-error');
      if (errorEl) errorEl.textContent = error || 'Generation failed';
    }
  }

  function updateProgress() {
    const done = Object.values(results).filter(r => r.status === 'done' || r.status === 'failed').length;
    const total = visuals.length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    progressFill.style.width = `${pct}%`;
    progressText.textContent = `${done}/${total} (${pct}%)`;
  }

  function renderVoiceList() {
    voiceList.innerHTML = '';
    sceneCount.textContent = `${visuals.length} scenes`;
    visuals.forEach(v => {
      const card = document.createElement('div');
      card.className = 'voice-card pending';
      card.dataset.index = v.index;
      card.innerHTML = `
        <div class="voice-card-header">
          <span class="voice-card-index">Scene ${v.index}</span>
          <span class="voice-badge pending">Pending</span>
        </div>
        <div class="voice-card-prompt">${escapeHtml(v.prompt)}</div>
        <div class="voice-status-icon"></div>
        <audio class="audio-player" style="display:none" preload="none"></audio>
        <div class="voice-error" style="color:var(--danger);font-size:12px;margin-bottom:6px"></div>
        <div class="voice-card-actions">
          <button class="btn btn-sm btn-primary play-btn" style="display:none">Play</button>
          <button class="btn btn-sm btn-secondary download-voice-btn" style="display:none">Download</button>
        </div>
      `;
      voiceList.appendChild(card);
    });
  }

  downloadAllVoiceBtn.addEventListener('click', async () => {
    for (const v of visuals) {
      const r = results[v.index];
      if (r && r.audio_b64) {
        const audioSrc = `data:audio/${r.format || 'wav'};base64,${r.audio_b64}`;
        downloadAudio(audioSrc, v.index, r.format);
        await new Promise(r => setTimeout(r, 300));
      }
    }
    showToast('Downloads started.');
  });

  resetBtn.addEventListener('click', () => {
    visuals = [];
    results = {};
    voiceList.innerHTML = '';
    sceneCount.textContent = '0 scenes';
    progressSection.style.display = 'none';
    generateVoiceBtn.disabled = true;
    downloadAllVoiceBtn.disabled = true;
    scriptOutput.value = '';
    parseBtn.disabled = true;
  });

  saveSettingsBtn.addEventListener('click', () => {
    const t = apiTokenInput.value.trim();
    if (t) {
      localStorage.setItem('hf_token', t);
      showToast('API token saved.');
    }
    const p = outputPathInput.value.trim();
    if (p) {
      localStorage.setItem('output_path', p);
    }
  });

  function downloadAudio(audioSrc, index, format) {
    const a = document.createElement('a');
    a.href = audioSrc;
    a.download = `scene_${String(index).padStart(3, '0')}_narration.${format || 'wav'}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function escapeHtml(text) {
    const d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML;
  }
});

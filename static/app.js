/**
 * The Invisible Interpreter — Prototype v1 Frontend Client
 * --------------------------------------------------------
 * - Streams 16kHz mono PCM audio over WebSocket exclusively to multilingual Faster-Whisper (`backend/transcription.py`).
 * - Maintains the latest pre-generated phrase completion bundle pushed from
 *   the backend's 30-second rolling Ollama cache (`backend/judgment.py`).
 * - Separate Interpreter Language (speech recognition, phrase suggestions, TTS voice)
 *   and Interface (UI) Language (buttons, menus, help overlay) selectable via a popup modal
 *   for English, German, Spanish, Czech, and Filipino.
 */

(() => {
  // UI Elements
  const listeningPill = document.getElementById("listening-pill");
  const listeningLabel = document.getElementById("listening-label");
  const connectionBadge = document.getElementById("connection-badge");
  const connectionStateEl = document.getElementById("connection-state");
  const contextSnippetEl = document.getElementById("context-snippet");

  const blurTarget = document.getElementById("blur-target");
  const micOverlay = document.getElementById("mic-overlay");
  const btnOverlayMic = document.getElementById("btn-overlay-mic");
  const btnSettingsOverlay = document.getElementById("btn-settings-overlay");
  const settingsModal = document.getElementById("settings-modal");
  const settingsModalBody = document.getElementById("settings-modal-body");
  const settingsModalTitle = document.getElementById("settings-modal-title");
  const btnCloseSettingsModal = document.getElementById("btn-close-settings-modal");
  const btnReset = document.getElementById("btn-reset");
  const uiResetText = document.getElementById("ui-reset-text");
  const uiOverlaySettingsText = document.getElementById("ui-overlay-settings-text");
  const bottomControls = document.querySelector(".bottom-controls");
  const btnHelpHeader = document.getElementById("btn-help-header");
  const btnHelpOverlay = document.getElementById("btn-help-overlay");
  const helpModal = document.getElementById("help-modal");
  const btnCloseHelp = document.getElementById("btn-close-help");

  const btnLangOverlay = document.getElementById("btn-lang-overlay");
  const btnLangSettings = document.getElementById("btn-lang-settings");
  const overlayLangSummary = document.getElementById("overlay-lang-summary");
  const settingsLangSummary = document.getElementById("settings-lang-summary");
  const langModal = document.getElementById("lang-modal");
  const btnCloseLang = document.getElementById("btn-close-lang");
  const interpLangGrid = document.getElementById("interp-lang-grid");
  const uiLangGrid = document.getElementById("ui-lang-grid");

  const btnTtsQuick = document.getElementById("btn-tts-quick");
  const ttsQuickIcon = document.getElementById("tts-quick-icon");
  const ttsToggleBtn = document.getElementById("tts-toggle-btn");
  const ttsToggleIcon = document.getElementById("tts-toggle-icon");
  const ttsToggleText = document.getElementById("tts-toggle-text");

  const btnAutoQuick = document.getElementById("btn-auto-quick");
  const autoQuickLabel = document.getElementById("auto-quick-label");
  const autoToggleBtn = document.getElementById("auto-toggle-btn");
  const autoToggleText = document.getElementById("auto-toggle-text");
  const hesitationSliderEl = document.getElementById("hesitation-slider");
  const hesitationValEl = document.getElementById("hesitation-value");

  const calmIdleBox = document.getElementById("calm-idle-box");
  const suggestionsList = document.getElementById("suggestions-list");

  const settingsMenu = document.getElementById("settings-menu");
  const btnSettings = document.getElementById("btn-settings");
  const countSliderEl = document.getElementById("suggestion-count-slider");
  const countValEl = document.getElementById("suggestion-count-value");
  const detailSliderEl = document.getElementById("detail-slider");
  const detailValEl = document.getElementById("detail-value");

  const btnPauseMic = document.getElementById("btn-pause-mic");
  const btnPrimaryAction = document.getElementById("btn-primary-action");
  const primaryActionText = document.getElementById("primary-action-text");

  // Translatable UI text elements
  const uiLiveContextTag = document.getElementById("ui-live-context-tag");
  const uiCalmDesc = document.getElementById("ui-calm-desc");
  const uiPauseMicText = document.getElementById("ui-pause-mic-text");
  const uiSuggestionsLabel = document.getElementById("ui-suggestions-label");
  const uiDetailLabel = document.getElementById("ui-detail-label");
  const uiWordsUnit = document.getElementById("ui-words-unit");
  const uiLanguageLabel = document.getElementById("ui-language-label");
  const uiTtsLabel = document.getElementById("ui-tts-label");
  const uiAutoLabel = document.getElementById("ui-auto-label");
  const uiHesitationLabel = document.getElementById("ui-hesitation-label");
  const uiSettingsBtnText = document.getElementById("ui-settings-btn-text");
  const uiOverlayMicText = document.getElementById("ui-overlay-mic-text");
  const uiOverlayHelpText = document.getElementById("ui-overlay-help-text");
  const langModalTitle = document.getElementById("lang-modal-title");
  const uiInterpLangTitle = document.getElementById("ui-interp-lang-title");
  const uiInterfaceLangTitle = document.getElementById("ui-interface-lang-title");
  const helpModalTitle = document.getElementById("help-modal-title");
  const uiHelpIntro = document.getElementById("ui-help-intro");
  const uiHelpSteps = document.getElementById("ui-help-steps");

  // State
  let ws = null;
  let isConnected = false;
  let isListening = false;
  let hasStartedMic = false;
  let audioCtx = null;
  let mediaStream = null;
  let workletNode = null;
  let suggestionCount = parseInt(countSliderEl.value, 10) || 4;
  let detailWords = parseInt(detailSliderEl.value, 10) || 6;
  let interpreterLanguage = "english";
  let uiLanguage = "english";
  let latestTranscript = "";

  // TTS (Audio Whisper) State & Mic Auto-Muting Gate
  let ttsEnabled = false;
  let isTtsSpeaking = false;
  let ttsUnmuteTimer = null;
  let lastAutoSpokenText = "";
  let lastAutoSpokenAt = 0;

  // Auto Hesitation Detection State
  let autoMode = false;
  let hesitationSeconds = parseFloat(hesitationSliderEl ? hesitationSliderEl.value : "2.0") || 2.0;

  const LANG_BCP47_MAP = {
    english: "en-US",
    german: "de-DE",
    spanish: "es-ES",
  };

  const LANG_DISPLAY_NAMES = {
    english: "English",
    german: "Deutsch",
    spanish: "Español",
  };

  const UI_TRANSLATIONS = {
    english: {
      connected: "Connected",
      disconnected: "Disconnected",
      listening: "Listening",
      micOff: "Mic Off",
      liveContext: "LIVE CONTEXT",
      listeningPlaceholder: "Listening for conversation...",
      calmDesc: 'Press <strong>I\'m Stuck</strong> whenever you need a hint. <span class="desktop-only">(Spacebar)</span>',
      pauseMic: "Pause microphone",
      suggestionsLabel: "Suggestions:",
      detailLabel: "Detail:",
      wordsUnit: "words",
      languagesLabel: "Languages:",
      ttsLabel: "Audio Whisper:",
      ttsOn: "On (Auto-speak top hint)",
      ttsOff: "Off (Tap bubble to hear)",
      autoLabel: "Auto Detect:",
      autoOn: "Auto (Pause + Voice + Button)",
      autoOff: "Manual (Button + \"Interpreter\")",
      hesitationLabel: "Pause Delay:",
      settings: "Settings",
      reset: "Reset",
      imStuck: "I'm Stuck",
      turnMicOn: "Turn Mic On",
      turnOnMicrophone: "Turn On Microphone",
      howToUse: "How to use",
      langModalTitle: "Language Settings",
      interpLangTitle: "Interpreter Language (Speech & Suggestions)",
      interfaceLangTitle: "Interface Language (Buttons & Menus)",
      overlayLangPrefix: "Languages",
      helpIntro: "<strong>Invisible Interpreter</strong> helps you complete sentences in real-time conversations by suggesting natural next phrases whenever you get stuck.",
      helpSteps: [
        "<strong>Turn on the microphone</strong> and speak naturally — it listens quietly in the background.",
        "<strong>Get suggestions</strong> anytime by pressing <strong>\"I'm Stuck\"</strong> (or <strong>Spacebar</strong>), saying <strong>\"Interpreter\"</strong>, or enabling <strong>AUTO</strong> hesitation detection.",
        "<strong>Audio Whisper (TTS):</strong> Tap any suggestion bubble to hear it in your headphones, or turn on <strong>Audio Whisper</strong> (🔊) to automatically hear the top suggestion.",
        "<strong>Pause</strong> anytime with the Pause button or the top-right mic pill, and adjust count, length, pause delay, or languages in <strong>Settings</strong>.",
      ],
    },
    german: {
      connected: "Verbunden",
      disconnected: "Getrennt",
      listening: "Hört zu",
      micOff: "Mikro aus",
      liveContext: "LIVE-KONTEXT",
      listeningPlaceholder: "Hört dem Gespräch zu...",
      calmDesc: 'Drücke <strong>Ich hänge fest</strong>, sag <strong>„Interpreter“</strong> oder nutze <strong>AUTO</strong>. <span class="desktop-only">(Leertaste)</span>',
      pauseMic: "Mikrofon pausieren",
      suggestionsLabel: "Vorschläge:",
      detailLabel: "Länge:",
      wordsUnit: "Wörter",
      languagesLabel: "Sprachen:",
      ttsLabel: "Audio-Flüstern:",
      ttsOn: "An (Top-Vorschlag sprechen)",
      ttsOff: "Aus (Tippen zum Hören)",
      autoLabel: "Auto-Erkennung:",
      autoOn: "Auto (Pause + Stimme + Taste)",
      autoOff: "Manuell (Taste + „Interpreter“)",
      hesitationLabel: "Pausen-Verzögerung:",
      settings: "Einstellungen",
      reset: "Zurücksetzen",
      imStuck: "Ich hänge fest",
      turnMicOn: "Mikrofon einschalten",
      turnOnMicrophone: "Mikrofon einschalten",
      howToUse: "Anleitung",
      langModalTitle: "Spracheinstellungen",
      interpLangTitle: "Dolmetscher-Sprache (Sprache & Vorschläge)",
      interfaceLangTitle: "Oberflächen-Sprache (Menüs & Tasten)",
      overlayLangPrefix: "Sprachen",
      helpIntro: "<strong>Invisible Interpreter</strong> hilft dir, Sätze in Echtzeit-Gesprächen zu vervollständigen, indem passende nächste Phrasen vorgeschlagen werden.",
      helpSteps: [
        "<strong>Schalte das Mikrofon ein</strong> und sprich ganz natürlich — es hört leise im Hintergrund zu.",
        "<strong>Vorschläge abrufen:</strong> Drücke <strong>„Ich hänge fest“</strong> (oder <strong>Leertaste</strong>), sag <strong>„Interpreter“</strong> oder aktiviere die <strong>AUTO</strong>-Pausenerkennung.",
        "<strong>Audio-Flüstern (TTS):</strong> Tippe auf eine Vorschlagsblase, um sie über Kopfhörer zu hören, oder aktiviere <strong>Audio-Flüstern</strong> (🔊).",
        "<strong>Pausiere</strong> jederzeit und passe Anzahl, Länge, Pausen-Verzögerung oder Sprachen in den <strong>Einstellungen</strong> an.",
      ],
    },
    spanish: {
      connected: "Conectado",
      disconnected: "Desconectado",
      listening: "Escuchando",
      micOff: "Mic apagado",
      liveContext: "CONTEXTO EN VIVO",
      listeningPlaceholder: "Escuchando la conversación...",
      calmDesc: 'Pulsa <strong>Me atasqué</strong>, di <strong>«Interpreter»</strong> o activa <strong>AUTO</strong>. <span class="desktop-only">(Espacio)</span>',
      pauseMic: "Pausar micrófono",
      suggestionsLabel: "Sugerencias:",
      detailLabel: "Detalle:",
      wordsUnit: "palabras",
      languagesLabel: "Idiomas:",
      ttsLabel: "Susurro de audio:",
      ttsOn: "Activo (Hablar 1ª pista)",
      ttsOff: "Inactivo (Toca para oír)",
      autoLabel: "Auto-detección:",
      autoOn: "Auto (Pausa + Voz + Botón)",
      autoOff: "Manual (Botón + «Interpreter»)",
      hesitationLabel: "Pausa de duda:",
      settings: "Ajustes",
      reset: "Reiniciar",
      imStuck: "Me atasqué",
      turnMicOn: "Activar micrófono",
      turnOnMicrophone: "Activar micrófono",
      howToUse: "Cómo usar",
      langModalTitle: "Ajustes de idioma",
      interpLangTitle: "Idioma del intérprete (Voz y sugerencias)",
      interfaceLangTitle: "Idioma de la interfaz (Botones y menús)",
      overlayLangPrefix: "Idiomas",
      helpIntro: "<strong>Invisible Interpreter</strong> te ayuda a completar frases en conversaciones en tiempo real sugiriendo continuaciones naturales cuando te quedas atascado.",
      helpSteps: [
        "<strong>Activa el micrófono</strong> y habla con naturalidad — escucha en silencio en segundo plano.",
        "<strong>Obtén sugerencias:</strong> Pulsa <strong>«Me atasqué»</strong> (o <strong>Espacio</strong>), di <strong>«Interpreter»</strong> o activa la detección automática <strong>AUTO</strong>.",
        "<strong>Susurro de audio (TTS):</strong> Toca cualquier sugerencia para oírla en tus auriculares, o activa el <strong>Susurro de audio</strong> (🔊).",
        "<strong>Pausa</strong> en cualquier momento y ajusta la cantidad, longitud, pausa de duda o idiomas en <strong>Ajustes</strong>.",
      ],
    },
    czech: {
      connected: "Připojeno",
      disconnected: "Odpojeno",
      listening: "Poslouchá",
      micOff: "Mikrofon vyp.",
      liveContext: "ŽIVÝ KONTEXT",
      listeningPlaceholder: "Poslouchám konverzaci...",
      calmDesc: 'Stiskněte <strong>Nevím jak dál</strong>, kdykoli potřebujete nápovědu. <span class="desktop-only">(Mezerník)</span>',
      pauseMic: "Pozastavit mikrofon",
      suggestionsLabel: "Návrhy:",
      detailLabel: "Délka:",
      wordsUnit: "slov",
      languagesLabel: "Jazyky:",
      ttsLabel: "Hlasová nápověda:",
      ttsOn: "Zap. (Číst hlavní návrh)",
      ttsOff: "Vyp. (Klepnutím přehrát)",
      settings: "Nastavení",
      imStuck: "Nevím jak dál",
      turnMicOn: "Zapnout mikrofon",
      turnOnMicrophone: "Zapnout mikrofon",
      howToUse: "Jak používat",
      langModalTitle: "Nastavení jazyka",
      interpLangTitle: "Jazyk tlumočníka (Řeč a návrhy)",
      interfaceLangTitle: "Jazyk rozhraní (Tlačítka a menu)",
      overlayLangPrefix: "Jazyky",
      helpIntro: "<strong>Invisible Interpreter</strong> vám pomáhá dokončovat věty v rozhovorech v reálném čase tím, že navrhuje přirozená pokračování, když se zarazíte.",
      helpSteps: [
        "<strong>Zapněte mikrofon</strong> a mluvte přirozeně — aplikace tiše poslouchá na pozadí.",
        "<strong>Stiskněte „Nevím jak dál“</strong> (nebo <strong>Mezerník</strong>), kdykoli potřebujete pomoci dokončit větu.",
        "<strong>Hlasová nápověda (TTS):</strong> Klepněte na libovolnou bublinu s návrhem pro přehrání do sluchátek, nebo zapněte <strong>Hlasovou nápovědu</strong> (🔊).",
        "<strong>Pozastavte</strong> mikrofon kdykoli tlačítkem pauzy a upravte počet, délku nebo jazyky v <strong>Nastavení</strong>.",
      ],
    },
    filipino: {
      connected: "Konektado",
      disconnected: "Hindi konektado",
      listening: "Nakikinig",
      micOff: "Patay ang Mic",
      liveContext: "LIVE NA KONTEKSTO",
      listeningPlaceholder: "Nakikinig sa usapan...",
      calmDesc: 'Pindutin ang <strong>Natigilan Ako</strong> kapag kailangan mo ng tulong. <span class="desktop-only">(Spacebar)</span>',
      pauseMic: "I-pause ang mikropono",
      suggestionsLabel: "Mga mungkahi:",
      detailLabel: "Haba:",
      wordsUnit: "salita",
      languagesLabel: "Mga Wika:",
      ttsLabel: "Bulong na Audio:",
      ttsOn: "Bukas (Basahin ang #1)",
      ttsOff: "Patay (I-tap para marinig)",
      settings: "Mga Setting",
      imStuck: "Natigilan Ako",
      turnMicOn: "Buksan ang Mic",
      turnOnMicrophone: "Buksan ang Mikropono",
      howToUse: "Paano gamitin",
      langModalTitle: "Mga Setting ng Wika",
      interpLangTitle: "Wika ng Interpreter (Boses at Mungkahi)",
      interfaceLangTitle: "Wika ng Interface (Mga Button at Menu)",
      overlayLangPrefix: "Wika",
      helpIntro: "Tinutulungan ka ng <strong>Invisible Interpreter</strong> na buuin ang iyong mga pangungusap sa totoong-oras na usapan sa pamamagitan ng pagmumungkahi ng susunod na parirala.",
      helpSteps: [
        "<strong>Buksan ang mikropono</strong> at magsalita nang natural — tahimik itong nakikinig sa background.",
        "<strong>Pindutin ang \"Natigilan Ako\"</strong> (o <strong>Spacebar</strong>) kapag kailangan mo ng tulong sa pagtapos ng pangungusap.",
        "<strong>Bulong na Audio (TTS):</strong> I-tap ang anumang mungkahi para marinig sa headphones, o buksan ang <strong>Bulong na Audio</strong> (🔊).",
        "<strong>I-pause</strong> anumang oras at baguhin ang bilang, haba, o wika sa <strong>Mga Setting</strong>.",
      ],
    },
  };

  function t() {
    return UI_TRANSLATIONS[uiLanguage] || UI_TRANSLATIONS.english;
  }

  // Rolling pre-generated cache pushed continuously from the server
  let warmCache = {
    phrases: Array.from({ length: 4 }, () => ({ text: "..." })),
  };

  function connectWebSocket() {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const basePath = window.location.pathname.endsWith("/")
      ? window.location.pathname
      : `${window.location.pathname}/`;
    ws = new WebSocket(`${protocol}//${window.location.host}${basePath}ws`);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      isConnected = true;
      updateUIState();
      ws.send(
        JSON.stringify({
          type: "update_settings",
          count: suggestionCount,
          detail_words: detailWords,
          language: interpreterLanguage,
          tts_enabled: ttsEnabled,
          auto_mode: autoMode,
          hesitation_seconds: hesitationSeconds,
        })
      );
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleServerMessage(msg);
      } catch (err) {
        console.error("Failed to parse server message:", err);
      }
    };

    ws.onclose = () => {
      isConnected = false;
      updateUIState();
      setTimeout(connectWebSocket, 1500);
    };
  }

  function handleServerMessage(msg) {
    if (msg.type === "session_init") {
      if (msg.cache) {
        warmCache = msg.cache;
      }
    } else if (msg.type === "transcript_update") {
      if (msg.last_snippet) {
        latestTranscript = msg.full_text || msg.last_snippet;
        contextSnippetEl.textContent = msg.last_snippet;
        contextSnippetEl.classList.remove("placeholder");
      }
    } else if (msg.type === "cache_update") {
      if (msg.cache) {
        warmCache = msg.cache;
      }
    } else if (msg.type === "im_stuck_result") {
      if (msg.all_cached) {
        warmCache = msg.all_cached;
      }
      // If triggered by backend auto hesitation or "Hey Interpreter" voice command, auto-speak if TTS is ON
      const isAutoOrVoice = Boolean(msg.auto_reason);
      renderSuggestionsList(msg.suggestions, isAutoOrVoice);
    }
  }

  // Apply UI Language translations across all DOM labels and buttons
  function applyUITranslations() {
    const tr = t();
    if (uiLiveContextTag) uiLiveContextTag.textContent = tr.liveContext;
    if (contextSnippetEl.classList.contains("placeholder")) {
      contextSnippetEl.textContent = tr.listeningPlaceholder;
    }
    if (uiCalmDesc) uiCalmDesc.innerHTML = tr.calmDesc;
    if (uiPauseMicText) uiPauseMicText.textContent = tr.pauseMic;
    if (uiSuggestionsLabel) uiSuggestionsLabel.textContent = tr.suggestionsLabel;
    if (uiDetailLabel) uiDetailLabel.textContent = tr.detailLabel;
    if (uiWordsUnit) uiWordsUnit.textContent = tr.wordsUnit;
    if (uiLanguageLabel) uiLanguageLabel.textContent = tr.languagesLabel;
    if (uiTtsLabel) uiTtsLabel.textContent = tr.ttsLabel;
    if (uiAutoLabel) uiAutoLabel.textContent = tr.autoLabel;
    if (uiHesitationLabel) uiHesitationLabel.textContent = tr.hesitationLabel;
    if (uiSettingsBtnText) uiSettingsBtnText.textContent = tr.settings;
    if (uiOverlaySettingsText) uiOverlaySettingsText.textContent = tr.settings;
    if (settingsModalTitle) settingsModalTitle.textContent = tr.settings;
    if (uiResetText) uiResetText.textContent = tr.reset || "Reset";
    if (uiOverlayMicText) uiOverlayMicText.textContent = tr.turnOnMicrophone;
    if (uiOverlayHelpText) uiOverlayHelpText.textContent = tr.howToUse;
    if (langModalTitle) langModalTitle.textContent = tr.langModalTitle;
    if (uiInterpLangTitle) uiInterpLangTitle.textContent = tr.interpLangTitle;
    if (uiInterfaceLangTitle) uiInterfaceLangTitle.textContent = tr.interfaceLangTitle;
    if (helpModalTitle) helpModalTitle.textContent = tr.howToUse;
    if (uiHelpIntro) uiHelpIntro.innerHTML = tr.helpIntro;
    if (uiHelpSteps) {
      uiHelpSteps.innerHTML = tr.helpSteps.map((s) => `<li>${s}</li>`).join("");
    }

    const interpName = LANG_DISPLAY_NAMES[interpreterLanguage] || "English";
    const uiName = LANG_DISPLAY_NAMES[uiLanguage] || "English";
    if (overlayLangSummary) {
      overlayLangSummary.textContent =
        interpreterLanguage === uiLanguage
          ? `${tr.overlayLangPrefix}: ${interpName}`
          : `${interpName} · UI: ${uiName}`;
    }
    if (settingsLangSummary) {
      settingsLangSummary.textContent = `${interpName} / ${uiName}`;
    }

    updateTtsUI();
    updateAutoUI();
    updateUIState();
  }

  function updateAutoUI() {
    const tr = t();
    if (btnAutoQuick) {
      btnAutoQuick.classList.toggle("on", autoMode);
      btnAutoQuick.classList.toggle("off", !autoMode);
      btnAutoQuick.setAttribute("aria-pressed", String(autoMode));
      if (autoQuickLabel) {
        autoQuickLabel.textContent = "AUTO";
      }
    }
    if (autoToggleBtn && autoToggleText) {
      autoToggleBtn.classList.toggle("on", autoMode);
      autoToggleBtn.classList.toggle("off", !autoMode);
      autoToggleBtn.setAttribute("aria-pressed", String(autoMode));
      autoToggleText.textContent = autoMode ? tr.autoOn : tr.autoOff;
    }
  }

  function toggleAutoMode() {
    autoMode = !autoMode;
    updateAutoUI();
    pushSettingsUpdate();
  }

  // Sync TTS buttons in Primary Action Row and Settings Menu
  function updateTtsUI() {
    const tr = t();
    if (btnTtsQuick && ttsQuickIcon) {
      btnTtsQuick.classList.toggle("on", ttsEnabled);
      btnTtsQuick.classList.toggle("off", !ttsEnabled);
      btnTtsQuick.setAttribute("aria-pressed", String(ttsEnabled));
      ttsQuickIcon.textContent = ttsEnabled ? "🔊" : "🔇";
    }
    if (ttsToggleBtn && ttsToggleIcon && ttsToggleText) {
      ttsToggleBtn.classList.toggle("on", ttsEnabled);
      ttsToggleBtn.classList.toggle("off", !ttsEnabled);
      ttsToggleBtn.setAttribute("aria-pressed", String(ttsEnabled));
      ttsToggleIcon.textContent = ttsEnabled ? "🔊" : "🔇";
      ttsToggleText.textContent = ttsEnabled ? tr.ttsOn : tr.ttsOff;
    }
  }

  function toggleTts() {
    ttsEnabled = !ttsEnabled;
    updateTtsUI();
    pushSettingsUpdate();
    if (!ttsEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      clearSpeakingHighlights();
      releaseTtsMicGate();
    } else if (ttsEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  function clearSpeakingHighlights() {
    document.querySelectorAll(".is-speaking").forEach((el) => {
      el.classList.remove("is-speaking");
    });
  }

  function releaseTtsMicGate() {
    if (ttsUnmuteTimer) {
      clearTimeout(ttsUnmuteTimer);
    }
    ttsUnmuteTimer = setTimeout(() => {
      isTtsSpeaking = false;
    }, 150);
  }

  function speakPhrase(text, bubbleEl = null, source = "auto") {
    if (!("speechSynthesis" in window)) return;
    const cleaned = (text || "").trim();
    if (!cleaned || cleaned === "...") return;

    if (ttsUnmuteTimer) {
      clearTimeout(ttsUnmuteTimer);
      ttsUnmuteTimer = null;
    }

    window.speechSynthesis.cancel();
    clearSpeakingHighlights();

    const utterance = new SpeechSynthesisUtterance(cleaned);
    const targetBcp47 = LANG_BCP47_MAP[interpreterLanguage] || "en-US";
    utterance.lang = targetBcp47;
    utterance.rate = 1.08;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    if (voices && voices.length > 0) {
      const langPrefix = targetBcp47.split("-")[0].toLowerCase();
      const matchingVoice =
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix) && v.localService) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (matchingVoice) {
        utterance.voice = matchingVoice;
      }
    }

    isTtsSpeaking = true;
    if (bubbleEl) {
      bubbleEl.classList.add("is-speaking");
    }

    utterance.onend = () => {
      if (bubbleEl) bubbleEl.classList.remove("is-speaking");
      releaseTtsMicGate();
    };

    utterance.onerror = () => {
      if (bubbleEl) bubbleEl.classList.remove("is-speaking");
      releaseTtsMicGate();
    };

    window.speechSynthesis.speak(utterance);

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "tts_spoken",
          text: cleaned,
          source: source,
        })
      );
    }
  }

  // Sync all UI states (connection badge, blur overlay, pause button, primary button label)
  function updateUIState() {
    const tr = t();
    if (isConnected) {
      connectionStateEl.textContent = tr.connected;
      connectionBadge.classList.add("connected");
    } else {
      connectionStateEl.textContent = tr.disconnected;
      connectionBadge.classList.remove("connected");
    }

    if (isListening) {
      listeningPill.classList.remove("off");
      listeningPill.classList.add("on");
      listeningLabel.textContent = tr.listening;
    } else {
      listeningPill.classList.remove("on");
      listeningPill.classList.add("off");
      listeningLabel.textContent = tr.micOff;
    }

    if (!isListening && !hasStartedMic) {
      blurTarget.classList.add("blurred");
      micOverlay.classList.remove("hidden");
    } else {
      blurTarget.classList.remove("blurred");
      micOverlay.classList.add("hidden");
    }

    if (isListening) {
      btnPauseMic.classList.remove("hidden");
      btnPrimaryAction.classList.remove("turn-mic-on");
      primaryActionText.textContent = tr.imStuck;
    } else {
      btnPauseMic.classList.add("hidden");
      if (hasStartedMic) {
        btnPrimaryAction.classList.add("turn-mic-on");
        primaryActionText.textContent = tr.turnMicOn;
      } else {
        btnPrimaryAction.classList.remove("turn-mic-on");
        primaryActionText.textContent = tr.imStuck;
      }
    }
  }

  // Show the latest set of suggestions from cache and log to backend
  function showLatestSuggestions() {
    if (!isListening) return;
    const currentItems = (warmCache.phrases || []).slice(0, suggestionCount);
    renderSuggestionsList(currentItems, true);
    updateUIState();

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "im_stuck",
          count: suggestionCount,
          detail_words: detailWords,
          language: interpreterLanguage,
          context: latestTranscript,
        })
      );
    }
  }

  function renderSuggestionsList(items, shouldAutoSpeak = false) {
    if (!items || items.length === 0) return;

    calmIdleBox.classList.add("hidden");
    suggestionsList.classList.remove("hidden");
    suggestionsList.innerHTML = "";

    const visibleItems = items.slice(0, suggestionCount);
    let firstBubbleEl = null;
    let firstText = "";

    visibleItems.forEach((item, idx) => {
      const trimmedWords = (item.text || "").split(/\s+/).slice(0, detailWords).join(" ");
      const bubble = document.createElement("div");
      bubble.className = idx === 0 ? "suggestion-bubble-primary" : "suggestion-bubble-alt";
      bubble.style.animationDelay = `${idx * 25}ms`;
      bubble.setAttribute("role", "button");
      bubble.setAttribute("tabindex", "0");

      const textSpan = document.createElement("span");
      textSpan.textContent = trimmedWords;

      const iconSpan = document.createElement("span");
      iconSpan.className = "bubble-tts-icon";
      iconSpan.setAttribute("aria-hidden", "true");
      iconSpan.textContent = "🔊";

      bubble.appendChild(textSpan);
      bubble.appendChild(iconSpan);

      bubble.addEventListener("click", () => {
        speakPhrase(trimmedWords, bubble, "tap");
      });

      suggestionsList.appendChild(bubble);

      if (idx === 0) {
        firstBubbleEl = bubble;
        firstText = trimmedWords;
      }
    });

    if (shouldAutoSpeak && ttsEnabled && firstText && firstText !== "...") {
      const now = performance.now();
      // Prevent duplicate back-to-back auto-TTS if both local cache reveal and im_stuck_result fire
      if (firstText !== lastAutoSpokenText || now - lastAutoSpokenAt > 1800) {
        lastAutoSpokenText = firstText;
        lastAutoSpokenAt = now;
        speakPhrase(firstText, firstBubbleEl, "auto");
      }
    }
  }

  // Audio Capture: 16kHz PCM AudioWorklet -> Faster-Whisper
  async function startListening() {
    if (isListening) return;
    if ("speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.audioWorklet.addModule("static/audio-processor.js");

      const source = audioCtx.createMediaStreamSource(mediaStream);
      workletNode = new AudioWorkletNode(audioCtx, "pcm16-downsampler");

      workletNode.port.onmessage = (e) => {
        if (isListening && !isTtsSpeaking && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(e.data);
        }
      };

      source.connect(workletNode);
      isListening = true;
      hasStartedMic = true;
      updateUIState();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "listening_toggled", listening: true }));
      }
    } catch (err) {
      console.error("Failed to access microphone:", err);
      alert("Could not access microphone. Please allow microphone permissions in your browser.");
    }
  }

  function stopListening() {
    if (!isListening) return;
    isListening = false;
    if (workletNode) {
      workletNode.disconnect();
      workletNode = null;
    }
    if (audioCtx) {
      audioCtx.close();
      audioCtx = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    updateUIState();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "listening_toggled", listening: false }));
    }
  }

  function toggleListening() {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(
        "invisible_interpreter_settings",
        JSON.stringify({
          suggestionCount,
          detailWords,
          interpreterLanguage,
          uiLanguage,
          ttsEnabled,
          autoMode,
          hesitationSeconds,
        })
      );
    } catch (_) {}
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem("invisible_interpreter_settings");
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.suggestionCount === "number") {
        suggestionCount = Math.max(1, Math.min(10, saved.suggestionCount));
        countSliderEl.value = String(suggestionCount);
        countValEl.textContent = String(suggestionCount);
      }
      if (typeof saved.detailWords === "number") {
        detailWords = Math.max(1, Math.min(12, saved.detailWords));
        detailSliderEl.value = String(detailWords);
        detailValEl.textContent = String(detailWords);
      }
      if (saved.interpreterLanguage && LANG_DISPLAY_NAMES[saved.interpreterLanguage]) {
        interpreterLanguage = saved.interpreterLanguage;
        if (interpLangGrid) {
          interpLangGrid.querySelectorAll(".lang-option-btn").forEach((b) => {
            b.classList.toggle("selected", b.getAttribute("data-lang") === interpreterLanguage);
          });
        }
      }
      if (saved.uiLanguage && UI_TRANSLATIONS[saved.uiLanguage]) {
        uiLanguage = saved.uiLanguage;
        if (uiLangGrid) {
          uiLangGrid.querySelectorAll(".lang-option-btn").forEach((b) => {
            b.classList.toggle("selected", b.getAttribute("data-lang") === uiLanguage);
          });
        }
      }
      if (typeof saved.ttsEnabled === "boolean") {
        ttsEnabled = saved.ttsEnabled;
      }
      if (typeof saved.autoMode === "boolean") {
        autoMode = saved.autoMode;
      }
      if (typeof saved.hesitationSeconds === "number") {
        hesitationSeconds = Math.max(1.0, Math.min(4.5, saved.hesitationSeconds));
        if (hesitationSliderEl) hesitationSliderEl.value = String(hesitationSeconds);
        if (hesitationValEl) hesitationValEl.textContent = hesitationSeconds.toFixed(1);
      }
    } catch (_) {}
  }

  function resetSession() {
    latestTranscript = "";
    contextSnippetEl.classList.add("placeholder");
    contextSnippetEl.textContent = t().listeningPlaceholder;
    suggestionsList.classList.add("hidden");
    suggestionsList.innerHTML = "";
    calmIdleBox.classList.remove("hidden");
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      clearSpeakingHighlights();
      releaseTtsMicGate();
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "clear_context" }));
    }
  }

  function openSettingsModal() {
    if (!settingsModal || !settingsModalBody) return;
    settingsMenu.classList.remove("collapsed");
    settingsModalBody.appendChild(settingsMenu);
    settingsModal.classList.remove("hidden");
  }

  function closeSettingsModal() {
    if (!settingsModal || settingsModal.classList.contains("hidden")) return;
    settingsMenu.classList.add("collapsed");
    if (bottomControls && btnSettings) {
      bottomControls.insertBefore(settingsMenu, btnSettings);
    }
    btnSettings.classList.remove("open");
    btnSettings.setAttribute("aria-expanded", "false");
    settingsModal.classList.add("hidden");
  }

  function pushSettingsUpdate() {
    saveSettings();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: "update_settings",
          count: suggestionCount,
          detail_words: detailWords,
          language: interpreterLanguage,
          tts_enabled: ttsEnabled,
          auto_mode: autoMode,
          hesitation_seconds: hesitationSeconds,
        })
      );
    }
  }

  function closeSettingsMenu() {
    if (!settingsMenu.classList.contains("collapsed")) {
      settingsMenu.classList.add("collapsed");
      btnSettings.classList.remove("open");
      btnSettings.setAttribute("aria-expanded", "false");
    }
  }

  // Settings Sliders & Collapsible Menu
  btnSettings.addEventListener("click", (e) => {
    e.stopPropagation();
    const isCollapsed = settingsMenu.classList.toggle("collapsed");
    btnSettings.classList.toggle("open", !isCollapsed);
    btnSettings.setAttribute("aria-expanded", String(!isCollapsed));
  });

  // Auto-collapse settings menu whenever any other element on the site is clicked/pressed
  document.addEventListener("pointerdown", (e) => {
    if (
      !settingsMenu.classList.contains("collapsed") &&
      !settingsMenu.contains(e.target) &&
      !btnSettings.contains(e.target) &&
      (!langModal || langModal.classList.contains("hidden") || !langModal.contains(e.target))
    ) {
      closeSettingsMenu();
    }
  });

  countSliderEl.addEventListener("input", () => {
    suggestionCount = parseInt(countSliderEl.value, 10) || 4;
    countValEl.textContent = String(suggestionCount);
    pushSettingsUpdate();
  });

  detailSliderEl.addEventListener("input", () => {
    detailWords = parseInt(detailSliderEl.value, 10) || 6;
    detailValEl.textContent = String(detailWords);
    pushSettingsUpdate();
  });

  if (btnTtsQuick) btnTtsQuick.addEventListener("click", toggleTts);
  if (ttsToggleBtn) ttsToggleBtn.addEventListener("click", toggleTts);
  if (btnAutoQuick) btnAutoQuick.addEventListener("click", toggleAutoMode);
  if (autoToggleBtn) autoToggleBtn.addEventListener("click", toggleAutoMode);

  if (hesitationSliderEl) {
    hesitationSliderEl.addEventListener("input", () => {
      hesitationSeconds = parseFloat(hesitationSliderEl.value) || 2.0;
      if (hesitationValEl) hesitationValEl.textContent = hesitationSeconds.toFixed(1);
      pushSettingsUpdate();
    });
  }

  // Language Popup Overlay Logic
  function openLangModal() {
    langModal.classList.remove("hidden");
  }

  function closeLangModal() {
    langModal.classList.add("hidden");
  }

  if (btnLangOverlay) btnLangOverlay.addEventListener("click", openLangModal);
  if (btnLangSettings) btnLangSettings.addEventListener("click", openLangModal);
  if (btnCloseLang) btnCloseLang.addEventListener("click", closeLangModal);
  if (langModal) {
    langModal.addEventListener("click", (e) => {
      if (e.target === langModal) closeLangModal();
    });
  }

  if (interpLangGrid) {
    interpLangGrid.querySelectorAll(".lang-option-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.getAttribute("data-lang");
        if (!chosen || chosen === interpreterLanguage) return;
        interpreterLanguage = chosen;
        interpLangGrid.querySelectorAll(".lang-option-btn").forEach((b) => {
          b.classList.toggle("selected", b.getAttribute("data-lang") === interpreterLanguage);
        });
        latestTranscript = "";
        contextSnippetEl.classList.add("placeholder");
        applyUITranslations();
        pushSettingsUpdate();
      });
    });
  }

  if (uiLangGrid) {
    uiLangGrid.querySelectorAll(".lang-option-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.getAttribute("data-lang");
        if (!chosen) return;
        uiLanguage = chosen;
        uiLangGrid.querySelectorAll(".lang-option-btn").forEach((b) => {
          b.classList.toggle("selected", b.getAttribute("data-lang") === uiLanguage);
        });
        saveSettings();
        applyUITranslations();
      });
    });
  }

  // Button Listeners
  listeningPill.addEventListener("click", () => toggleListening());
  btnOverlayMic.addEventListener("click", () => startListening());
  btnPauseMic.addEventListener("click", () => stopListening());

  btnPrimaryAction.addEventListener("click", () => {
    if (!isListening) {
      startListening();
    } else {
      showLatestSuggestions();
    }
  });

  if (btnReset) btnReset.addEventListener("click", resetSession);
  if (btnSettingsOverlay) btnSettingsOverlay.addEventListener("click", openSettingsModal);
  if (btnCloseSettingsModal) btnCloseSettingsModal.addEventListener("click", closeSettingsModal);
  if (settingsModal) {
    settingsModal.addEventListener("click", (e) => {
      if (e.target === settingsModal) closeSettingsModal();
    });
  }

  // Help Modal open / close
  function openHelpModal() {
    helpModal.classList.remove("hidden");
  }

  function closeHelpModal() {
    helpModal.classList.add("hidden");
  }

  if (btnHelpHeader) btnHelpHeader.addEventListener("click", openHelpModal);
  if (btnHelpOverlay) btnHelpOverlay.addEventListener("click", openHelpModal);
  if (btnCloseHelp) btnCloseHelp.addEventListener("click", closeHelpModal);
  if (helpModal) {
    helpModal.addEventListener("click", (e) => {
      if (e.target === helpModal) closeHelpModal();
    });
  }

  // Spacebar shows latest suggestions when listening; Escape closes modals
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (langModal && !langModal.classList.contains("hidden")) {
        closeLangModal();
        return;
      }
      if (settingsModal && !settingsModal.classList.contains("hidden")) {
        closeSettingsModal();
        return;
      }
      if (helpModal && !helpModal.classList.contains("hidden")) {
        closeHelpModal();
        return;
      }
    }
    if (
      e.target.tagName === "INPUT" ||
      e.target.tagName === "TEXTAREA" ||
      e.target.tagName === "SELECT"
    ) {
      return;
    }
    if (e.code === "Space" || e.key === " ") {
      e.preventDefault();
      if (isListening) {
        showLatestSuggestions();
      }
    }
  });

  loadSettings();
  applyUITranslations();
  connectWebSocket();
})();

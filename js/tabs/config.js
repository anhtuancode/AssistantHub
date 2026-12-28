/**
 * Page 1: Cấu hình & Bảo mật (Config Tab Controller)
 * Quản lý thông tin tài khoản MindX LMS và cấu hình Google Gemini API Key.
 */

import { toast, showConfirm } from '../services/toast.js';
import { ICONS } from '../services/icons.js';
import { apiRequest, clearLocalCaches } from '../services/apiBridge.js';
import {
  migrateFromLocalStorageOnce,
  saveLmsConfig,
  loadLmsConfig,
  saveAiConfig,
  loadAiConfig,
  chromeStorageSet
} from '../services/storageService.js';
import {
  exportPreferencesSnapshot,
  validateBackupPayload,
  restorePreferencesSnapshot,
  collectStorageStats,
  formatDiagnosticsReport
} from '../services/backupService.js';
import {
  CUSTOM_CRITERIA_TEMPLATES,
  DEFAULT_COMMENT_STYLE_CONFIG,
  loadCommentStyleConfig,
  saveCommentStyleConfig
} from '../config/commentStyles.js';
import {
  getProviderConfig,
  detectProviderFromKey,
  pickBestEconomicalModel,
  filterEconomicalModels,
  isExcludedModel
} from '../config/aiProviders.js';

const STORAGE_KEY_GEMINI_MODELS = 'mindx_gemini_models_cache';
const STORAGE_KEY_AI_MODELS_BY_PROVIDER = 'mindx_ai_models_by_provider';

const DEFAULT_API_KEYS = { gemini: '', openai: '', groq: '', deepseek: '', openrouter: '' };
const DEFAULT_PROVIDER_MODELS = { gemini: 'auto', openai: 'auto', groq: 'auto', deepseek: 'auto', openrouter: 'auto' };

let currentCommentStyleConfig = { ...DEFAULT_COMMENT_STYLE_CONFIG };
let isCommentStyleBound = false;
let isDiagnosticsBound = false;
let manualProviderSelected = false;
let autoFetchTimer = null;
let aiKeyPersistTimer = null;
let criteriaSaveTimer = null;
let lastDiagnosticsData = { journalEntries: [], journalDropped: 0, logs: [] };
let aiState = {
  provider: 'gemini',
  apiKeys: { ...DEFAULT_API_KEYS },
  models: { ...DEFAULT_PROVIDER_MODELS }
};
let modelsByProvider = {};

function readChromeStorage(key) {
  return new Promise((resolve) => {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get(key, (res) => resolve(res ? res[key] : undefined));
        return;
      }
    } catch (_) {}
    resolve(undefined);
  });
}

function writeChromeStorage(key, value) {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ [key]: value });
    }
  } catch (_) {}
}

function persistAiConfig() {
  const activeProvider = aiState.provider || 'gemini';
  const payload = {
    provider: activeProvider,
    key: aiState.apiKeys[activeProvider] || '',
    model: aiState.models[activeProvider] || 'auto',
    apiKeys: { ...DEFAULT_API_KEYS, ...aiState.apiKeys },
    models: { ...DEFAULT_PROVIDER_MODELS, ...aiState.models }
  };
  saveAiConfig(payload).catch(() => {});
}

function persistModelsCache(providerId, models) {
  modelsByProvider[providerId] = models;
  try {
    localStorage.setItem(STORAGE_KEY_AI_MODELS_BY_PROVIDER, JSON.stringify(modelsByProvider));
    if (providerId === 'gemini') {
      localStorage.setItem(STORAGE_KEY_GEMINI_MODELS, JSON.stringify(models));
    }
  } catch (_) {}
  writeChromeStorage(STORAGE_KEY_AI_MODELS_BY_PROVIDER, modelsByProvider);
}

function updateProviderUI(providerId) {
  const cfg = getProviderConfig(providerId);
  const badge = document.getElementById('cfg-ai-provider-badge');
  const keyInp = document.getElementById('cfg-gemini-key');
  const providerSel = document.getElementById('cfg-ai-provider');
  if (providerSel && providerSel.value !== cfg.id) providerSel.value = cfg.id;
  if (badge) badge.textContent = cfg.badge || cfg.name;
  if (keyInp) keyInp.placeholder = cfg.placeholder || 'Nhập API Key...';
}

function setAutoModelNote(modelName = '') {
  const noteEl = document.getElementById('cfg-ai-auto-model-note');
  if (!noteEl) return;
  if (!modelName) {
    noteEl.style.display = 'none';
    noteEl.textContent = '';
    return;
  }
  noteEl.style.display = 'block';
  noteEl.textContent = `✨ Tự động chọn: ${modelName} (Tối ưu tốc độ & tiết kiệm token)`;
}

function populateGeminiModelOptions(models = [], preferredValue = null) {
  const modelSel = document.getElementById('cfg-gemini-model');
  if (!modelSel) return;

  const currentVal = preferredValue || modelSel.value || 'auto';
  modelSel.innerHTML = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = 'Tự động (Khuyên dùng — Tối ưu tốc độ & token)';
  modelSel.appendChild(autoOpt);

  models.forEach((m) => {
    if (!m || !m.id) return;
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.displayName && m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id;
    modelSel.appendChild(opt);
  });

  const hasOption = Array.from(modelSel.options).some(opt => opt.value === currentVal);
  modelSel.value = hasOption ? currentVal : 'auto';
}

export async function initConfigTab() {
  await loadSavedConfigs();
  bindConfigEvents();
  const loadedStyle = await loadCommentStyleConfig();
  if (loadedStyle.mode !== 'custom' || !String(loadedStyle.customCriteria || '').trim()) {
    currentCommentStyleConfig = await saveCommentStyleConfig({
      ...loadedStyle,
      mode: 'custom',
      customCriteria: String(loadedStyle.customCriteria || '').trim() || CUSTOM_CRITERIA_TEMPLATES[0].criteria
    });
  } else {
    currentCommentStyleConfig = loadedStyle;
  }
  renderCommentStyleUI();
  bindCommentStyleEvents();
  bindDiagnosticsAndBackupEvents();
}

function getInitials(name = '', email = '') {
  const cleanName = String(name || '').trim();
  if (cleanName) {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  }
  const cleanEmail = String(email || '').trim();
  if (cleanEmail) return cleanEmail.slice(0, 2).toUpperCase();
  return 'MX';
}

export function renderLmsAccountCard({ email = '', name = '', connected = false, canRefresh = false, statusText = '', statusTone = '' } = {}) {
  const emailInp = document.getElementById('cfg-lms-email');
  const nameInp = document.getElementById('cfg-lms-name');
  const avatarEl = document.getElementById('cfg-account-avatar');
  const nameDisplayEl = document.getElementById('cfg-account-name-display');
  const emailDisplayEl = document.getElementById('cfg-account-email-display');
  const statusEl = document.getElementById('cfg-lms-status');
  const loginBtn = document.getElementById('btn-cfg-login-lms');
  const disconnectBtn = document.getElementById('btn-cfg-disconnect-lms');

  const resolvedEmail = String(email || (emailInp ? emailInp.value : '') || '').trim();
  const resolvedName = String(name || (nameInp ? nameInp.value : '') || '').trim();

  if (emailInp && email !== undefined) emailInp.value = resolvedEmail;
  if (nameInp && name !== undefined) nameInp.value = resolvedName;

  if (avatarEl) {
    avatarEl.textContent = getInitials(resolvedName, resolvedEmail);
    avatarEl.classList.toggle('connected', Boolean(connected));
  }
  if (nameDisplayEl) {
    nameDisplayEl.textContent = resolvedName || (resolvedEmail ? resolvedEmail.split('@')[0] : 'Chưa đăng nhập');
  }
  if (emailDisplayEl) {
    emailDisplayEl.textContent = resolvedEmail || 'Kết nối tài khoản MindX để tự động đồng bộ lớp & lịch dạy';
  }
  if (statusEl) {
    statusEl.style.display = 'inline-block';
    if (statusText) {
      statusEl.textContent = statusText;
      statusEl.className = `tag ${statusTone || 'tag-blue'} hub-caption`;
    } else if (connected) {
      statusEl.textContent = canRefresh ? 'Đã kết nối · Tự gia hạn' : 'Đã kết nối';
      statusEl.className = `tag ${canRefresh ? 'tag-green' : 'tag-amber'} hub-caption`;
    } else {
      statusEl.textContent = 'Chưa kết nối';
      statusEl.className = 'tag tag-gray hub-caption';
    }
  }
  if (loginBtn) {
    const label = connected ? 'Kết nối lại' : 'Kết nối MindX LMS';
    loginBtn.className = `btn ${connected ? 'btn-secondary' : 'btn-primary'} btn-sm ui-btn-cfg-login-lms`;
    loginBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg> ${label}`;
  }
  if (disconnectBtn) {
    disconnectBtn.hidden = !connected;
  }
}

export async function connectLmsInteractive({ onStatus = null } = {}) {
  if (typeof onStatus === 'function') {
    onStatus('Đang kiểm tra phiên hoặc mở trang đăng nhập MindX LMS...', 'info');
  }
  const data = await apiRequest('/api/automation/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ interactive: true })
  });
  if (data.success) {
    const current = getLmsConfig();
    const resolvedEmail = String(data.email || current.email || '').trim();
    const resolvedName = String(current.name || data.fullName || '').trim();
    await saveLmsConfig({
      url: 'https://lms.mindx.edu.vn',
      email: resolvedEmail,
      name: resolvedName
    }).catch(() => {});
    if (resolvedName) {
      try { localStorage.setItem('mindx_teacher_name', resolvedName); } catch (_) {}
    }
    renderLmsAccountCard({
      email: resolvedEmail,
      name: resolvedName,
      connected: true,
      canRefresh: data.canRefresh !== false
    });
    if (typeof onStatus === 'function') {
      onStatus(data.message || 'Kết nối MindX LMS thành công!', 'success');
    }
  } else if (typeof onStatus === 'function') {
    onStatus(data.error || 'Không thể kết nối MindX LMS.', 'error');
  }
  return data;
}

async function loadSavedConfigs() {
  try {
    await migrateFromLocalStorageOnce();

    const lms = await loadLmsConfig();
    const savedEmail = lms?.email ? String(lms.email).trim() : '';
    const savedName = lms?.name ? String(lms.name).trim() : '';
    if (savedName) {
      try {
        if (!localStorage.getItem('mindx_teacher_name')) {
          localStorage.setItem('mindx_teacher_name', savedName);
        }
      } catch (_) {}
    }
    renderLmsAccountCard({
      email: savedEmail,
      name: savedName,
      connected: false
    });

    const chromeModels = await readChromeStorage(STORAGE_KEY_AI_MODELS_BY_PROVIDER);
    if (chromeModels && typeof chromeModels === 'object') {
      modelsByProvider = chromeModels;
    } else {
      const localModelsRaw = localStorage.getItem(STORAGE_KEY_AI_MODELS_BY_PROVIDER);
      if (localModelsRaw) {
        modelsByProvider = JSON.parse(localModelsRaw) || {};
      } else {
        const legacyRaw = localStorage.getItem(STORAGE_KEY_GEMINI_MODELS);
        if (legacyRaw) {
          const legacyModels = JSON.parse(legacyRaw);
          if (Array.isArray(legacyModels) && legacyModels.length > 0) {
            modelsByProvider.gemini = legacyModels;
          }
        }
      }
    }

    const saved = await loadAiConfig();
    if (saved && typeof saved === 'object') {
      const provider = saved.provider || 'gemini';
      aiState.provider = provider;
      aiState.apiKeys = { ...DEFAULT_API_KEYS, ...(saved.apiKeys || {}) };
      aiState.models = { ...DEFAULT_PROVIDER_MODELS, ...(saved.models || {}) };
      if (saved.key && !aiState.apiKeys[provider]) {
        aiState.apiKeys[provider] = saved.key;
      }
      if (saved.model && !saved.models?.[provider]) {
        aiState.models[provider] = saved.model;
      }
    }

    const activeProvider = aiState.provider || 'gemini';
    updateProviderUI(activeProvider);

    const keyInp = document.getElementById('cfg-gemini-key');
    if (keyInp) keyInp.value = aiState.apiKeys[activeProvider] || '';

    const cachedList = filterEconomicalModels(activeProvider, modelsByProvider[activeProvider] || []);
    modelsByProvider[activeProvider] = cachedList;
    const savedModel = aiState.models[activeProvider] || 'auto';
    const resolvedSavedModel = (savedModel !== 'auto' && isExcludedModel(activeProvider, savedModel)) ? 'auto' : savedModel;
    aiState.models[activeProvider] = resolvedSavedModel;
    populateGeminiModelOptions(cachedList, resolvedSavedModel);
  } catch (err) {
    console.warn('[Config] Lỗi đọc cấu hình:', err);
  }
}

export function getLmsConfig() {
  const emailInp = document.getElementById('cfg-lms-email');
  const nameInp = document.getElementById('cfg-lms-name');

  return {
    url: 'https://lms.mindx.edu.vn',
    email: emailInp ? emailInp.value.trim() : '',
    name: nameInp ? nameInp.value.trim() : '',
    pass: ''
  };
}

export function getGeminiConfig() {
  const providerSel = document.getElementById('cfg-ai-provider');
  const keyInp = document.getElementById('cfg-gemini-key');
  const modelSel = document.getElementById('cfg-gemini-model');

  const provider = (providerSel ? providerSel.value : aiState.provider) || 'gemini';
  const key = keyInp ? keyInp.value.trim() : (aiState.apiKeys[provider] || '');
  const model = modelSel ? modelSel.value : (aiState.models[provider] || 'auto');

  return {
    provider,
    key,
    model: model || 'auto',
    apiKeys: { ...DEFAULT_API_KEYS, ...aiState.apiKeys, [provider]: key }
  };
}

let configBound = false;
function bindConfigEvents() {
  if (configBound) return;
  configBound = true;

  const toggleGeminiKey = document.getElementById('btn-toggle-gemini-key');
  const geminiKeyInp = document.getElementById('cfg-gemini-key');
  if (toggleGeminiKey && geminiKeyInp) {
    toggleGeminiKey.onclick = () => {
      const isPass = geminiKeyInp.type === 'password';
      geminiKeyInp.type = isPass ? 'text' : 'password';
      toggleGeminiKey.innerHTML = isPass ? ICONS.eyeOff(16) : ICONS.eye(16);
      toggleGeminiKey.setAttribute('aria-pressed', String(isPass));
      toggleGeminiKey.setAttribute('aria-label', isPass ? 'Ẩn API Key' : 'Hiện API Key');
    };
  }

  // Đổi tên hiển thị inline trên Profile Card (dùng cho lời chào Tổng quan & Báo bài Zalo)
  const btnEditName = document.getElementById('btn-edit-teacher-name');
  const nameRow = document.getElementById('cfg-account-name-row');
  const nameEditBox = document.getElementById('cfg-account-name-edit');
  const nameInp = document.getElementById('cfg-lms-name');
  const btnSaveName = document.getElementById('btn-save-teacher-name');

  const commitTeacherName = () => {
    const cfg = getLmsConfig();
    saveLmsConfig(cfg).catch(() => {});
    if (cfg.name) {
      try { localStorage.setItem('mindx_teacher_name', cfg.name); } catch (_) {}
    }
    const nameDisplayEl = document.getElementById('cfg-account-name-display');
    const avatarEl = document.getElementById('cfg-account-avatar');
    const greetingEl = document.getElementById('dash-greeting');
    if (nameDisplayEl) nameDisplayEl.textContent = cfg.name || (cfg.email ? cfg.email.split('@')[0] : 'Chưa đăng nhập');
    if (avatarEl) avatarEl.textContent = getInitials(cfg.name, cfg.email);
    if (greetingEl && cfg.name) greetingEl.textContent = `Xin chào, ${cfg.name}!`;
    if (nameEditBox) nameEditBox.hidden = true;
    if (nameRow) nameRow.hidden = false;
  };

  if (btnEditName && nameRow && nameEditBox && nameInp) {
    btnEditName.addEventListener('click', () => {
      nameRow.hidden = true;
      nameEditBox.hidden = false;
      nameInp.focus();
      nameInp.select();
    });
    nameInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        commitTeacherName();
      } else if (e.key === 'Escape') {
        nameEditBox.hidden = true;
        nameRow.hidden = false;
      }
    });
    if (btnSaveName) {
      btnSaveName.addEventListener('click', () => {
        commitTeacherName();
        toast.success('Đã cập nhật tên hiển thị.');
      });
    }
  }

  const providerSel = document.getElementById('cfg-ai-provider');
  const modelSel = document.getElementById('cfg-gemini-model');

  async function fetchAndSelectOptimalModels(providerId, apiKey, { silent = false } = {}) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return;

    const btnRefresh = document.getElementById('btn-cfg-refresh-models');
    const oldText = btnRefresh ? btnRefresh.textContent : '↻ Tải model';
    if (btnRefresh) {
      btnRefresh.disabled = true;
      btnRefresh.textContent = '⏳ Đang tải...';
    }

    try {
      const data = await apiRequest('/api/gemini/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId, apiKey: cleanKey, forceRefresh: true })
      });

      if (data.success && Array.isArray(data.models) && data.models.length > 0) {
        const bestModel = pickBestEconomicalModel(providerId, data.models) || data.recommendedModel;
        persistModelsCache(providerId, data.models);
        populateGeminiModelOptions(data.models, bestModel);
        aiState.models[providerId] = bestModel;
        persistAiConfig();

        const matchedObj = data.models.find((m) => m.id === bestModel);
        const displayLabel = matchedObj && matchedObj.displayName && matchedObj.displayName !== matchedObj.id
          ? `${matchedObj.displayName} (${matchedObj.id})`
          : bestModel;
        setAutoModelNote(displayLabel);
        if (!silent) {
          toast.success(`Đã tải ${data.models.length} model (Tự động chọn: ${bestModel}).`);
        }
      } else if (!silent) {
        toast.error(`Không thể tải danh sách model: ${data.error || 'Vui lòng kiểm tra lại API Key.'}`);
      }
    } catch (err) {
      if (!silent) toast.error(`Lỗi tải model: ${err.message}`);
    } finally {
      if (btnRefresh) {
        btnRefresh.disabled = false;
        btnRefresh.textContent = oldText;
      }
    }
  }

  function scheduleAutoDetectAndFetch(rawKey) {
    const cleanKey = String(rawKey || '').trim();
    if (!cleanKey) return;

    if (!manualProviderSelected) {
      const detected = detectProviderFromKey(cleanKey);
      if (detected && detected !== aiState.provider) {
        aiState.provider = detected;
        updateProviderUI(detected);
      }
    }

    const activeProvider = aiState.provider || 'gemini';
    aiState.apiKeys[activeProvider] = cleanKey;
    if (aiKeyPersistTimer) {
      clearTimeout(aiKeyPersistTimer);
      aiKeyPersistTimer = null;
    }
    persistAiConfig();

    if (autoFetchTimer) clearTimeout(autoFetchTimer);
    autoFetchTimer = setTimeout(() => {
      fetchAndSelectOptimalModels(aiState.provider, cleanKey, { silent: true });
    }, 600);
  }

  if (providerSel) {
    providerSel.addEventListener('change', () => {
      manualProviderSelected = true;
      const nextProvider = providerSel.value || 'gemini';
      aiState.provider = nextProvider;
      updateProviderUI(nextProvider);

      const savedKey = aiState.apiKeys[nextProvider] || '';
      if (geminiKeyInp) geminiKeyInp.value = savedKey;

      const cachedList = filterEconomicalModels(nextProvider, modelsByProvider[nextProvider] || []);
      modelsByProvider[nextProvider] = cachedList;
      const savedModel = aiState.models[nextProvider] || 'auto';
      const resolvedSavedModel = (savedModel !== 'auto' && isExcludedModel(nextProvider, savedModel)) ? 'auto' : savedModel;
      aiState.models[nextProvider] = resolvedSavedModel;
      populateGeminiModelOptions(cachedList, resolvedSavedModel);
      setAutoModelNote('');
      persistAiConfig();

      if (savedKey && cachedList.length === 0) {
        scheduleAutoDetectAndFetch(savedKey);
      }
    });
  }

  if (geminiKeyInp) {
    geminiKeyInp.addEventListener('input', () => {
      const activeProvider = aiState.provider || 'gemini';
      aiState.apiKeys[activeProvider] = geminiKeyInp.value.trim();
      if (aiKeyPersistTimer) clearTimeout(aiKeyPersistTimer);
      aiKeyPersistTimer = setTimeout(() => {
        aiKeyPersistTimer = null;
        persistAiConfig();
      }, 250);
    });

    geminiKeyInp.addEventListener('paste', () => {
      setTimeout(() => scheduleAutoDetectAndFetch(geminiKeyInp.value), 0);
    });

    ['blur', 'change'].forEach((evtName) => {
      geminiKeyInp.addEventListener(evtName, () => {
        scheduleAutoDetectAndFetch(geminiKeyInp.value);
      });
    });
  }

  if (modelSel) {
    modelSel.addEventListener('change', () => {
      const activeProvider = aiState.provider || 'gemini';
      aiState.models[activeProvider] = modelSel.value || 'auto';
      persistAiConfig();
      if (modelSel.value !== 'auto') {
        setAutoModelNote('');
      }
    });
  }

  // Kết nối MindX LMS 1-chạm (tự bắt phiên hoặc mở trang đăng nhập chính chủ).
  const btnLoginLms = document.getElementById('btn-cfg-login-lms');
  if (btnLoginLms) {
    btnLoginLms.onclick = async () => {
      btnLoginLms.disabled = true;
      renderLmsAccountCard({
        statusText: '⏳ Đang kết nối MindX LMS...',
        statusTone: 'tag-blue'
      });

      try {
        const data = await connectLmsInteractive();
        if (data.success) {
          toast.success(data.message || 'Kết nối MindX LMS thành công!');
        } else {
          renderLmsAccountCard({
            connected: false,
            statusText: data.error || 'Kết nối thất bại',
            statusTone: 'tag-red'
          });
          toast.error(data.error || 'Không thể kết nối MindX LMS.');
        }
      } catch (err) {
        renderLmsAccountCard({
          connected: false,
          statusText: `Lỗi kết nối: ${err.message}`,
          statusTone: 'tag-red'
        });
      } finally {
        btnLoginLms.disabled = false;
      }
    };
  }

  const disconnectLms = document.getElementById('btn-cfg-disconnect-lms');
  if (disconnectLms) {
    disconnectLms.onclick = async () => {
      if (btnLoginLms?.disabled) return;
      const confirmed = await showConfirm('Xóa phiên và token gia hạn trong MeoHub? Bạn sẽ cần kết nối lại để đồng bộ LMS.', {
        title: 'Ngắt kết nối MindX LMS', confirmText: 'Ngắt kết nối', cancelText: 'Hủy', danger: true
      });
      if (!confirmed) return;
      disconnectLms.disabled = true;
      try {
        const result = await apiRequest('/api/automation/disconnect', { method: 'POST' });
        if (!result.success) throw new Error(result.error);
        renderLmsAccountCard({
          email: '',
          connected: false,
          statusText: 'Đã ngắt kết nối',
          statusTone: 'tag-gray'
        });
        toast.info('Đã ngắt kết nối MindX LMS.');
      } catch (err) {
        toast.error(err.message);
      } finally {
        disconnectLms.disabled = false;
      }
    };
  }

  // Nút Tải danh sách model mới nhất từ nhà cung cấp AI
  const btnRefreshModels = document.getElementById('btn-cfg-refresh-models');
  if (btnRefreshModels) {
    btnRefreshModels.addEventListener('click', async () => {
      const config = getGeminiConfig();
      if (!config.key) {
        toast.warning('Vui lòng nhập API Key trước khi tải danh sách model.');
        return;
      }
      await fetchAndSelectOptimalModels(config.provider, config.key, { silent: false });
    });
  }

  // Nút Kiểm tra kết nối AI
  const btnTestAi = document.getElementById('btn-cfg-test-ai');
  const statusAi = document.getElementById('cfg-ai-status');
  if (btnTestAi) {
    btnTestAi.addEventListener('click', async () => {
      const config = getGeminiConfig();
      if (!config.key) {
        toast.warning('Vui lòng nhập API Key AI.');
        return;
      }

      const providerCfg = getProviderConfig(config.provider);
      btnTestAi.disabled = true;
      if (statusAi) {
        statusAi.style.display = 'inline-block';
        statusAi.textContent = `⏳ Đang kiểm tra kết nối ${providerCfg.name}...`;
        statusAi.className = 'tag tag-blue';
      }

      try {
        const data = await apiRequest('/api/gemini/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: config.provider, apiKey: config.key, model: config.model })
        });

        if (data.success) {
          if (statusAi) {
            statusAi.textContent = data.resolvedModel
              ? `Kết nối ${providerCfg.badge} thành công (${data.resolvedModel})! ✓`
              : `Kết nối ${providerCfg.badge} thành công! ✓`;
            statusAi.className = 'tag tag-green';
          }
          const modelsRes = await apiRequest('/api/gemini/models', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ provider: config.provider, apiKey: config.key, forceRefresh: false })
          }).catch(() => null);
          if (modelsRes && modelsRes.success && Array.isArray(modelsRes.models) && modelsRes.models.length > 0) {
            persistModelsCache(config.provider, modelsRes.models);
            populateGeminiModelOptions(modelsRes.models, config.model);
          }
        } else {
          if (statusAi) {
            statusAi.textContent = `Thất bại: ${data.error || 'API Key không hợp lệ'}`;
            statusAi.className = 'tag tag-red';
          }
        }
      } catch (err) {
        if (statusAi) {
          statusAi.textContent = `Lỗi mạng: ${err.message}`;
          statusAi.className = 'tag tag-red';
        }
      } finally {
        btnTestAi.disabled = false;
      }
    });
  }
}

function renderCommentStyleUI() {
  const templatesBox = document.getElementById('style-custom-templates');
  const criteriaArea = document.getElementById('cfg-style-custom-criteria');
  const radioPara = document.getElementById('cfg-style-output-paragraph');
  const radioBullets = document.getElementById('cfg-style-output-bullets');
  const radioLenShort = document.getElementById('cfg-style-length-short');
  const radioLenBalanced = document.getElementById('cfg-style-length-balanced');
  const radioLenDetailed = document.getElementById('cfg-style-length-detailed');

  if (templatesBox) {
    templatesBox.innerHTML = '';
    CUSTOM_CRITERIA_TEMPLATES.forEach((tpl) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      const isSame = (currentCommentStyleConfig.customCriteria || '').trim() === tpl.criteria;
      chip.className = `style-chip-btn${isSame ? ' active' : ''}`;
      chip.textContent = tpl.label;
      chip.addEventListener('click', async () => {
        currentCommentStyleConfig = await saveCommentStyleConfig({
          ...currentCommentStyleConfig,
          mode: 'custom',
          customCriteria: tpl.criteria
        });
        renderCommentStyleUI();
        toast.success(`Đã áp dụng mẫu tiêu chí: ${tpl.label}`);
      });
      templatesBox.appendChild(chip);
    });
  }

  if (criteriaArea && criteriaArea.value !== currentCommentStyleConfig.customCriteria) {
    criteriaArea.value = currentCommentStyleConfig.customCriteria || '';
  }
  if (radioPara) radioPara.checked = currentCommentStyleConfig.outputFormat !== 'bullets';
  if (radioBullets) radioBullets.checked = currentCommentStyleConfig.outputFormat === 'bullets';

  const len = currentCommentStyleConfig.itemLength || 'balanced';
  if (radioLenShort) radioLenShort.checked = len === 'short';
  if (radioLenBalanced) radioLenBalanced.checked = len !== 'short' && len !== 'detailed';
  if (radioLenDetailed) radioLenDetailed.checked = len === 'detailed';
}

function showStyleSavedBadge() {
  const badge = document.getElementById('cfg-style-save-status');
  if (!badge) return;
  badge.style.display = 'inline-block';
  badge.textContent = '✓ Đã lưu';
}

function bindCommentStyleEvents() {
  if (isCommentStyleBound) return;
  isCommentStyleBound = true;

  const criteriaArea = document.getElementById('cfg-style-custom-criteria');
  const radioPara = document.getElementById('cfg-style-output-paragraph');
  const radioBullets = document.getElementById('cfg-style-output-bullets');
  const radioLenShort = document.getElementById('cfg-style-length-short');
  const radioLenBalanced = document.getElementById('cfg-style-length-balanced');
  const radioLenDetailed = document.getElementById('cfg-style-length-detailed');
  const btnSaveStyle = document.getElementById('btn-save-comment-style');

  if (criteriaArea) {
    const handleCriteriaSave = async () => {
      if (criteriaSaveTimer) {
        clearTimeout(criteriaSaveTimer);
        criteriaSaveTimer = null;
      }
      currentCommentStyleConfig = await saveCommentStyleConfig({
        ...currentCommentStyleConfig,
        mode: 'custom',
        customCriteria: criteriaArea.value
      });
      const templatesBox = document.getElementById('style-custom-templates');
      if (templatesBox) {
        templatesBox.querySelectorAll('.style-chip-btn').forEach(btn => {
          const tpl = CUSTOM_CRITERIA_TEMPLATES.find(t => t.label === btn.textContent);
          btn.classList.toggle('active', Boolean(tpl && tpl.criteria === criteriaArea.value.trim()));
        });
      }
      showStyleSavedBadge();
    };
    criteriaArea.addEventListener('input', () => {
      if (criteriaSaveTimer) clearTimeout(criteriaSaveTimer);
      criteriaSaveTimer = setTimeout(() => {
        criteriaSaveTimer = null;
        handleCriteriaSave().catch(() => {});
      }, 300);
    });
    criteriaArea.addEventListener('change', handleCriteriaSave);
  }

  [radioPara, radioBullets].forEach((radio) => {
    if (!radio) return;
    radio.addEventListener('change', async () => {
      if (!radio.checked) return;
      currentCommentStyleConfig = await saveCommentStyleConfig({
        ...currentCommentStyleConfig,
        mode: 'custom',
        outputFormat: radio.value === 'bullets' ? 'bullets' : 'paragraph'
      });
      showStyleSavedBadge();
      toast.info(`Kiểu xuất: ${radio.value === 'bullets' ? 'Gạch đầu dòng' : 'Đoạn văn liền mạch'}`);
    });
  });

  [radioLenShort, radioLenBalanced, radioLenDetailed].forEach((radio) => {
    if (!radio) return;
    radio.addEventListener('change', async () => {
      if (!radio.checked) return;
      const val = (radio.value === 'short' || radio.value === 'detailed') ? radio.value : 'balanced';
      currentCommentStyleConfig = await saveCommentStyleConfig({
        ...currentCommentStyleConfig,
        mode: 'custom',
        itemLength: val
      });
      showStyleSavedBadge();
    });
  });

  if (btnSaveStyle) {
    btnSaveStyle.addEventListener('click', async () => {
      if (criteriaSaveTimer) {
        clearTimeout(criteriaSaveTimer);
        criteriaSaveTimer = null;
      }
      const latestCriteria = criteriaArea ? criteriaArea.value : currentCommentStyleConfig.customCriteria;
      const selectedFormat = (radioBullets && radioBullets.checked) ? 'bullets' : 'paragraph';
      const selectedLength = (radioLenShort && radioLenShort.checked)
        ? 'short'
        : ((radioLenDetailed && radioLenDetailed.checked) ? 'detailed' : 'balanced');
      currentCommentStyleConfig = await saveCommentStyleConfig({
        ...currentCommentStyleConfig,
        mode: 'custom',
        customCriteria: latestCriteria,
        outputFormat: selectedFormat,
        itemLength: selectedLength
      });
      renderCommentStyleUI();
      showStyleSavedBadge();
      toast.success('Đã lưu cấu hình tiêu chí nhận xét AI!');
    });
  }
}

function renderStorageStatsUI() {
  const el = document.getElementById('cfg-storage-summary');
  if (!el) return null;
  const stats = collectStorageStats({
    localStorageObj: typeof localStorage !== 'undefined' ? localStorage : null
  });
  el.textContent = `Tổng ${stats.totalKeys} khóa (~${stats.approxKb} KB) • Bản nháp: ${stats.activeDrafts} đang mở, ${stats.savedDrafts} đã lưu, ${stats.expiredDrafts} hết hạn • Tùy chỉnh giáo trình/SB: ${stats.overrideKeys}`;
  return stats;
}

function formatJournalTimestamp(ts) {
  if (!ts) return '--:--';
  const d = new Date(ts);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function renderFillJournalUI(entries = [], dropped = 0) {
  const container = document.getElementById('cfg-fill-journal-list');
  if (!container) return;
  container.textContent = '';

  if (!Array.isArray(entries) || entries.length === 0) {
    const empty = document.createElement('div');
    empty.textContent = 'Chưa có lịch sử lưu nhận xét nào cho tài khoản hiện tại.';
    container.appendChild(empty);
    return;
  }

  if (dropped > 0) {
    const note = document.createElement('div');
    note.className = 'text-muted';
    note.textContent = `(Đã tự động xoay vòng ${dropped} bản ghi cũ nhất)`;
    container.appendChild(note);
  }

  for (const row of entries) {
    const item = document.createElement('div');
    item.className = 'diag-journal-row';

    const main = document.createElement('span');
    main.className = 'diag-journal-main';
    const sessionPart = row.sessionNumber ? ` • B${row.sessionNumber}` : '';
    main.textContent = `${row.classCode || row.classId || '-'}${sessionPart} — ${row.studentName || row.studentId || '-'}`;

    const meta = document.createElement('span');
    meta.className = 'diag-journal-meta';

    const statusTag = document.createElement('span');
    const statusText = String(row.status || row.phase || 'UNKNOWN').toUpperCase();
    const isOk = /VERIFIED|SAVED|SUCCESS|OK/.test(statusText);
    const isErr = /ERROR|FAIL|TIMEOUT|UNVERIFIED/.test(statusText);
    statusTag.className = `tag ${isOk ? 'tag-green' : (isErr ? 'tag-red' : 'tag-gray')}`;
    statusTag.textContent = row.errorCode ? `${statusText} (${row.errorCode})` : statusText;

    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatJournalTimestamp(row.at);

    meta.appendChild(statusTag);
    meta.appendChild(timeSpan);
    item.appendChild(main);
    item.appendChild(meta);
    container.appendChild(item);
  }
}

function renderSystemLogsUI(logs = []) {
  const codeEl = document.getElementById('cfg-system-logs-code');
  if (!codeEl) return;
  if (!Array.isArray(logs) || logs.length === 0) {
    codeEl.textContent = '(Chưa có nhật ký hoạt động nền)';
    return;
  }
  codeEl.textContent = logs
    .map(entry => (typeof entry === 'string'
      ? entry
      : `[${entry?.time || '--:--:--'}] [${entry?.level || 'INFO'}] ${entry?.message || ''}`))
    .join('\n');
}

async function loadDiagnosticsData({ silent = true } = {}) {
  renderStorageStatsUI();
  try {
    const [journalRes, logsRes] = await Promise.all([
      apiRequest('/api/automation/fill-journal?limit=30').catch(() => ({ success: false, entries: [], dropped: 0 })),
      apiRequest('/api/automation/logs?limit=60').catch(() => ({ success: false, logs: [] }))
    ]);
    const journalEntries = Array.isArray(journalRes?.entries) ? journalRes.entries : [];
    const journalDropped = Number(journalRes?.dropped || 0);
    const logs = Array.isArray(logsRes?.logs) ? logsRes.logs : [];
    lastDiagnosticsData = { journalEntries, journalDropped, logs };
    renderFillJournalUI(journalEntries, journalDropped);
    renderSystemLogsUI(logs);
    if (!silent) toast.success('Đã cập nhật nhật ký hệ thống.');
  } catch (err) {
    if (!silent) toast.error(`Không tải được nhật ký: ${err.message}`);
  }
}

function bindDiagnosticsAndBackupEvents() {
  if (isDiagnosticsBound) return;
  isDiagnosticsBound = true;

  const detailsCard = document.getElementById('card-diagnostics-tools');
  const btnExport = document.getElementById('btn-cfg-export-backup');
  const btnImport = document.getElementById('btn-cfg-import-backup');
  const fileInput = document.getElementById('cfg-import-backup-file');
  const btnCleanup = document.getElementById('btn-cfg-cleanup-cache');
  const btnRefresh = document.getElementById('btn-cfg-refresh-diagnostics');
  const btnCopy = document.getElementById('btn-cfg-copy-diagnostics');

  if (detailsCard) {
    detailsCard.addEventListener('toggle', () => {
      if (detailsCard.open) {
        loadDiagnosticsData({ silent: true });
      }
    });
  }

  if (btnExport) {
    btnExport.addEventListener('click', async () => {
      try {
        const version = (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '1.5.6';
        const snapshot = await exportPreferencesSnapshot({
          localStorageObj: typeof localStorage !== 'undefined' ? localStorage : null,
          loadCommentStyle: loadCommentStyleConfig,
          appVersion: version
        });
        const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateTag = new Date().toISOString().slice(0, 10).replaceAll('-', '');
        a.href = url;
        a.download = `meohub-settings-backup-${dateTag}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success('Đã xuất tệp sao lưu cài đặt (không bao gồm API Key & token).');
      } catch (err) {
        toast.error(`Lỗi xuất sao lưu: ${err.message}`);
      }
    });
  }

  if (btnImport && fileInput) {
    btnImport.addEventListener('click', () => {
      fileInput.click();
    });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const check = validateBackupPayload(text);
        if (!check.valid) {
          toast.error(check.errors.join(' ') || 'Tệp sao lưu không hợp lệ.');
          return;
        }
        const skippedNote = check.skippedKeys.length > 0
          ? `\n\nSẽ tự động bỏ qua ${check.skippedKeys.length} khóa nhạy cảm/không hợp lệ.`
          : '';
        const ok = await showConfirm(
          `Sẽ khôi phục các mục sau:\n• ${check.summary.join('\n• ')}${skippedNote}`,
          { title: 'Xác nhận khôi phục cài đặt', confirmText: 'Khôi phục' }
        );
        if (!ok) return;

        const res = await restorePreferencesSnapshot(text, {
          localStorageObj: typeof localStorage !== 'undefined' ? localStorage : null,
          saveCommentStyle: saveCommentStyleConfig,
          chromeStorageSet
        });
        if (!res.success) {
          toast.error(res.errors.join(' ') || 'Không thể khôi phục cài đặt.');
          return;
        }

        if (res.restoredKeys.includes('commentStyleConfig')) {
          currentCommentStyleConfig = await loadCommentStyleConfig();
          renderCommentStyleUI();
        }
        if (res.restoredKeys.includes('mindx_teacher_name')) {
          const restoredName = localStorage.getItem('mindx_teacher_name') || '';
          const nameInp = document.getElementById('cfg-lms-name');
          const nameDisplayEl = document.getElementById('cfg-account-name-display');
          if (nameInp && restoredName) nameInp.value = restoredName;
          if (nameDisplayEl && restoredName) nameDisplayEl.textContent = restoredName;
          const greetingEl = document.getElementById('dash-greeting');
          if (greetingEl && restoredName) greetingEl.textContent = `Xin chào, ${restoredName}!`;
        }
        renderStorageStatsUI();
        toast.success(`Đã khôi phục ${res.restoredKeys.length} mục cài đặt.`);
      } catch (err) {
        toast.error(`Lỗi đọc tệp sao lưu: ${err.message}`);
      } finally {
        fileInput.value = '';
      }
    });
  }

  if (btnCleanup) {
    btnCleanup.addEventListener('click', async () => {
      const ok = await showConfirm(
        'Dọn các bản nháp hết hạn (đã lưu > 7 ngày, nháp bỏ dở > 30 ngày) và xóa bộ nhớ đệm danh sách lớp/buổi học? Không ảnh hưởng API Key hay đăng nhập LMS.',
        { title: 'Dọn dẹp bộ nhớ cục bộ', confirmText: 'Dọn dẹp ngay' }
      );
      if (!ok) return;
      btnCleanup.disabled = true;
      try {
        const { cleanupExpiredSessionDrafts } = await import('./students.js');
        const removedDrafts = cleanupExpiredSessionDrafts();
        await clearLocalCaches();
        renderStorageStatsUI();
        toast.success(`Đã dọn ${removedDrafts} bản nháp hết hạn và làm sạch cache lớp/buổi học.`);
      } catch (err) {
        toast.error(`Lỗi dọn dẹp: ${err.message}`);
      } finally {
        btnCleanup.disabled = false;
      }
    });
  }

  if (btnRefresh) {
    btnRefresh.addEventListener('click', () => {
      loadDiagnosticsData({ silent: false });
    });
  }

  if (btnCopy) {
    btnCopy.addEventListener('click', async () => {
      try {
        if (lastDiagnosticsData.logs.length === 0 && lastDiagnosticsData.journalEntries.length === 0) {
          await loadDiagnosticsData({ silent: true });
        }
        const version = (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '1.5.6';
        const aiCfg = getGeminiConfig();
        const disconnectBtn = document.getElementById('btn-cfg-disconnect-lms');
        const report = formatDiagnosticsReport({
          appVersion: version,
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
          lmsConnected: Boolean(disconnectBtn && !disconnectBtn.hidden),
          aiProvider: aiCfg.provider,
          aiModel: aiCfg.model,
          storageStats: collectStorageStats({ localStorageObj: typeof localStorage !== 'undefined' ? localStorage : null }),
          journalEntries: lastDiagnosticsData.journalEntries,
          journalDropped: lastDiagnosticsData.journalDropped,
          logs: lastDiagnosticsData.logs
        });
        await navigator.clipboard.writeText(report);
        toast.success('Đã sao chép báo cáo chẩn đoán (đã lọc toàn bộ khóa bí mật).');
      } catch (err) {
        toast.error(`Không sao chép được báo cáo: ${err.message}`);
      }
    });
  }
}

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const AI_DIR = path.join(ROOT_DIR, 'ai');
const DATA_DIR = process.env.TRADENOVA_DATA_DIR || path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const JOURNAL_PATH = path.join(DATA_DIR, 'journal.json');

for (const d of [DATA_DIR, UPLOADS_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

const DEFAULT_SETTINGS = {
  geminiApiKey: '',
  openaiApiKey: '',
  claudeApiKey: '',
  aiProvider: 'auto',
  deltaEnv: 'india',
  deltaApiKey: '',
  deltaApiSecret: '',
  defaultStyle: 'Binary 1m',
  language: 'Hinglish',
};

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      const out = { ...DEFAULT_SETTINGS };
      Object.keys(DEFAULT_SETTINGS).forEach((k) => {
        if (typeof raw[k] === 'string') out[k] = raw[k];
      });
      return out;
    }
  } catch {
    // ignore corrupt settings
  }
  return {
    ...DEFAULT_SETTINGS,
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    claudeApiKey: process.env.ANTHROPIC_API_KEY || '',
  };
}

function saveSettings(partial) {
  const cur = loadSettings();
  const next = { ...cur };
  Object.keys(DEFAULT_SETTINGS).forEach((k) => {
    if (typeof partial[k] === 'string') next[k] = partial[k].trim();
  });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}

function maskApiKey(key) {
  if (!key || key.length < 10) return key ? '****' : '';
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}

module.exports = {
  ROOT_DIR,
  PUBLIC_DIR,
  AI_DIR,
  DATA_DIR,
  UPLOADS_DIR,
  SETTINGS_PATH,
  JOURNAL_PATH,
  loadSettings,
  saveSettings,
  maskApiKey,
};

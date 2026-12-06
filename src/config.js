'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const AI_DIR = path.join(ROOT_DIR, 'ai');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const JOURNAL_PATH = path.join(DATA_DIR, 'journal.json');

for (const d of [DATA_DIR, UPLOADS_DIR]) {
  fs.mkdirSync(d, { recursive: true });
}

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      return {
        geminiApiKey: typeof raw.geminiApiKey === 'string' ? raw.geminiApiKey : '',
        defaultStyle: raw.defaultStyle || 'Intraday',
        language: raw.language || 'Hinglish',
      };
    }
  } catch {
    // ignore corrupt settings
  }
  return {
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    defaultStyle: 'Intraday',
    language: 'Hinglish',
  };
}

function saveSettings(partial) {
  const cur = loadSettings();
  const next = {
    geminiApiKey:
      typeof partial.geminiApiKey === 'string'
        ? partial.geminiApiKey.trim()
        : cur.geminiApiKey,
    defaultStyle: partial.defaultStyle || cur.defaultStyle,
    language: partial.language || cur.language,
  };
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

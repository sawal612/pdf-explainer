const path = require('path');
const dotenv = require('dotenv');

dotenv.config({
  path: path.join(__dirname, '..', '.env'),
  quiet: true,
});

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-lite';

function getConfig() {
  return {
    geminiModel: (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
    getGeminiApiKey() {
      return (process.env.GEMINI_API_KEY || '').trim();
    },
  };
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  getConfig,
};

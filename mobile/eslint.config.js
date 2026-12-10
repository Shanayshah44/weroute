// https://docs.expo.dev/guides/using-eslint/
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  globalIgnores(['dist/*', '.expo/*', 'android/*', 'ios/*']),
  expoConfig,
  {
    files: ['app.config.ts', 'eslint.config.js'],
    languageOptions: { globals: { process: 'readonly', require: 'readonly', module: 'writable' } },
  },
]);

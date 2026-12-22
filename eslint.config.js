// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', '.expo/*'],
  },
  {
    files: ['src/**'],
    rules: {
      // Predictable: keys and ids come from the platform's random generator (src/lib/api.ts).
      'no-restricted-properties': ['error', { object: 'Math', property: 'random' }],
    },
  },
]);

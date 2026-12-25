const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// pusher-js's React Native build requires @react-native-community/netinfo. The
// linked @mediconnect/api-client resolves pusher-js from its own pnpm store,
// which cannot see mobile/node_modules, so the package is mapped here.
config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  '@react-native-community/netinfo': path.resolve(__dirname, 'node_modules/@react-native-community/netinfo'),
};

// Error reporting is off without a DSN, and then nothing of Sentry's is added to the build (its Metro steps put a
// snippet into every bundle). With one: the app uses neither session replay nor the feedback form, so their code is left
// out (about 2 MB of the SDK otherwise arrives with them). No options file, and nothing here uploads or needs an account.
module.exports = process.env.EXPO_PUBLIC_SENTRY_DSN
  ? require('@sentry/react-native/metro').withSentryConfig(config, { includeWebReplay: false, includeWebFeedback: false, optionsFile: false })
  : config;

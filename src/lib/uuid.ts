import { uuid } from 'expo';
import { Platform } from 'react-native';

/** A random UUID. Phones have no Web Crypto (Hermes), so theirs comes from the native generator. */
export const newUuid = (): string => (Platform.OS === 'web' ? crypto.randomUUID() : uuid.v4());

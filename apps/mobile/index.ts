// The app's entry point. Polyfills must run before any module that might use what they add, so
// they are imported before Expo Router loads the app (ES imports run in order).
import './src/polyfills/temporal';
import 'expo-router/entry';

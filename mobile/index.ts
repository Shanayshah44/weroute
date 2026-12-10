// Custom entry point: background tasks must be registered before anything else runs, because the
// OS can launch the app in the background (no UI) just to deliver location updates.
import './src/location/task';
import 'expo-router/entry';

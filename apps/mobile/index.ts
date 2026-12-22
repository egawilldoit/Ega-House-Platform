// Background entry points must be registered before the router: Android can
// start this bundle with no UI (headless stop, background sync).
import "./src/background/registerSyncTask";
import "./src/background/registerHeadlessStop";
import "expo-router/entry";

import type { CapacitorConfig } from '@capacitor/cli'

/**
 * Native wrapper configuration.
 *
 * The Android APK is the real distribution channel for Vietnamese car head
 * units — many of them have no Play Services at all, so sideloading an APK is
 * how software actually gets onto them. That is exactly how VietMap S2 is
 * installed.
 */
const config: CapacitorConfig = {
  appId: 'vn.vietmap2.app',
  appName: 'VietMap 2.0',
  webDir: 'dist',

  android: {
    // Many cheap head units ship elderly WebViews; this keeps behaviour
    // predictable rather than silently degrading.
    webContentsDebuggingEnabled: false,
    // Dashcams expose plain-HTTP APIs on their own Wi-Fi. A browser blocks that
    // as mixed content; native does not, which is one of the concrete things
    // the wrapper unlocks.
    allowMixedContent: true,
  },

  plugins: {
    Geolocation: {
      // Background location is the headline reason for wrapping: browsers
      // suspend watchPosition once the page is hidden, which ends navigation
      // the moment the driver's screen turns off.
      permissions: ['location', 'coarseLocation'],
    },
  },
}

export default config

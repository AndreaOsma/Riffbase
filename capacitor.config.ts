/** Capacitor native shell config: app id/name, web bundle dir, optional live-reload server URL. */
import type { CapacitorConfig } from "@capacitor/cli";

const appId = process.env.CAP_APP_ID || "com.riffbase.app";
const appName = process.env.CAP_APP_NAME || "Riffbase";
const remoteUrl = process.env.CAP_REMOTE_URL || "";

const config: CapacitorConfig = {
  appId,
  appName,
  webDir: "dist",
  ios: {
    contentInset: "automatic",
    useSwiftPackageManager: true,
  },
  android: {
    allowMixedContent: remoteUrl.startsWith("http://"),
  },
  server: remoteUrl
    ? {
        url: remoteUrl,
        cleartext: remoteUrl.startsWith("http://"),
      }
    : undefined,
};

export default config;

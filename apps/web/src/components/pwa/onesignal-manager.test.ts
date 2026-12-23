import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  __resetOneSignalStateForTests,
  loadAndInitOneSignalOnce,
  requestOneSignalPushPermission,
  type OneSignalGlobal,
} from "./onesignal-manager.js";

const originalWindow = (globalThis as { window?: unknown }).window;
const originalDocument = (globalThis as { document?: unknown }).document;
const originalNotification = (globalThis as { Notification?: unknown }).Notification;

afterEach(() => {
  __resetOneSignalStateForTests();
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  if (originalDocument === undefined) {
    delete (globalThis as { document?: unknown }).document;
  } else {
    (globalThis as { document?: unknown }).document = originalDocument;
  }
  if (originalNotification === undefined) {
    delete (globalThis as { Notification?: unknown }).Notification;
  } else {
    (globalThis as { Notification?: unknown }).Notification = originalNotification;
  }
});

describe("@aeropool/web OneSignal Web SDK v16 initialization", () => {
  it("keeps the OneSignal SDK in useRef (never useState) so class constructors are not invoked without new", () => {
    const sourcePath = path.resolve(
      process.cwd(),
      "src/components/pwa/onesignal-manager.tsx",
    );
    const source = fs.readFileSync(sourcePath, "utf8");

    assert.match(source, /useRef<OneSignalGlobal \| null>\(null\)/);
    assert.doesNotMatch(source, /useState<OneSignalGlobal \| null>/);
    assert.doesNotMatch(source, /setOneSignalRef\(/);
  });

  it("initializes a class-based OneSignal SDK only once with isolated /push/onesignal/ SW scope", async () => {
    let initCalls = 0;
    let capturedOptions: Record<string, unknown> | null = null;
    const deferred: Array<(os: OneSignalGlobal) => void | Promise<void>> = [];

    class FakeOneSignalSdk {
      public static async init(options: Record<string, unknown>) {
        initCalls += 1;
        capturedOptions = options;
      }
      public static async login() {}
      public static async logout() {}
      public static Notifications = {
        permission: false,
        isPushSupported: () => true,
        requestPermission: async () => {},
      };
      public static User = {
        PushSubscription: {
          optedIn: false,
          optIn: async () => {},
        },
      };
    }

    // Confirm this genuinely behaves like OneSignal v16's ES6 class constructor.
    assert.equal(typeof FakeOneSignalSdk, "function");
    assert.throws(
      () => (FakeOneSignalSdk as unknown as () => void)(),
      TypeError,
    );

    const appendedScripts: Array<{ src: string }> = [];
    (globalThis as { window?: unknown }).window = {
      location: { hostname: "localhost" },
      OneSignalDeferred: deferred,
    };
    (globalThis as { document?: unknown }).document = {
      querySelector: () => null,
      createElement: () => ({ src: "", defer: false, async: false, onerror: null }),
      head: {
        appendChild: (node: { src: string }) => {
          appendedScripts.push(node);
        },
      },
    };

    const p1 = loadAndInitOneSignalOnce("app-id-123");
    const p2 = loadAndInitOneSignalOnce("app-id-123");
    const p3 = loadAndInitOneSignalOnce("other-app-id");

    assert.equal(deferred.length, 1);
    assert.equal(appendedScripts.length, 1);

    await deferred[0]!(FakeOneSignalSdk);
    const [os1, os2, os3] = await Promise.all([p1, p2, p3]);

    assert.equal(initCalls, 1);
    assert.equal(os1, FakeOneSignalSdk);
    assert.equal(os2, FakeOneSignalSdk);
    assert.equal(os3, FakeOneSignalSdk);
    assert.ok(capturedOptions);
    const opts = capturedOptions as Record<string, unknown>;
    assert.equal(opts.serviceWorkerPath, "push/onesignal/OneSignalSDKWorker.js");
    assert.deepEqual(opts.serviceWorkerParam, { scope: "/push/onesignal/" });
  });

  it("degrades safely to null when SDK init throws and handles permission states via ref", async () => {
    const deferred: Array<(os: OneSignalGlobal) => void | Promise<void>> = [];
    class FailingOneSignalSdk {
      public static async init() {
        throw new Error("Push blocked");
      }
      public static async login() {}
      public static async logout() {}
    }

    (globalThis as { window?: unknown }).window = {
      location: { hostname: "localhost" },
      OneSignalDeferred: deferred,
    };
    (globalThis as { document?: unknown }).document = {
      querySelector: () => null,
      createElement: () => ({ src: "", defer: false, async: false, onerror: null }),
      head: { appendChild: () => {} },
    };

    const initPromise = loadAndInitOneSignalOnce("app-id-fail");
    await deferred[0]!(FailingOneSignalSdk);
    assert.equal(await initPromise, null);

    // Granted -> opts in and returns "hidden"
    let optInCalls = 0;
    const sdkRef: { current: OneSignalGlobal | null } = {
      current: class GrantedSdk {
        public static async init() {}
        public static async login() {}
        public static async logout() {}
        public static Notifications = {
          permission: true,
          requestPermission: async () => {
            (globalThis as { Notification?: unknown }).Notification = { permission: "granted" };
          },
        };
        public static User = {
          PushSubscription: {
            optedIn: false,
            optIn: async () => {
              optInCalls += 1;
            },
          },
        };
      },
    };
    (globalThis as { Notification?: unknown }).Notification = { permission: "default" };
    assert.equal(await requestOneSignalPushPermission(sdkRef.current), "hidden");
    assert.equal(optInCalls, 1);

    // Denied -> returns "denied"
    (globalThis as { Notification?: unknown }).Notification = { permission: "denied" };
    sdkRef.current = {
      init: async () => {},
      login: async () => {},
      logout: async () => {},
      Notifications: {
        permission: false,
        requestPermission: async () => {
          throw new Error("User dismissed or blocked");
        },
      },
    };
    assert.equal(await requestOneSignalPushPermission(sdkRef.current), "denied");

    // Default + throwing -> degrades safely to "ready"
    (globalThis as { Notification?: unknown }).Notification = { permission: "default" };
    assert.equal(await requestOneSignalPushPermission(sdkRef.current), "ready");
    assert.equal(await requestOneSignalPushPermission(null), "ready");
  });
});

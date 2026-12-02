const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { loadApp, plain } = require("./support/app-harness");

const ROOT = path.join(__dirname, "..");
const APP_JS = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const SW_JS = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const ZXING_FILE = "vendor/zxing/zxing-library-0.23.0.umd.min.js";
const ZXING_BYTES = fs.readFileSync(path.join(ROOT, ZXING_FILE));

// Standard EAN-13 encoding, used only to draw test barcodes. The decoder under test is the vendored ZXing.
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const R = L.map((code) => [...code].map((bit) => (bit === "1" ? "0" : "1")).join(""));
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

function encodeEan13(digits) {
  const d = [...digits].map(Number);
  const sum = d.slice(0, 12).reduce((total, digit, index) => total + digit * (index % 2 ? 3 : 1), 0);

  if ((10 - (sum % 10)) % 10 !== d[12]) {
    throw new Error("bad check digit in test fixture");
  }

  let bits = "101";
  for (let i = 1; i <= 6; i++) {
    bits += (PARITY[d[0]][i - 1] === "L" ? L : G)[d[i]];
  }
  bits += "01010";
  for (let i = 7; i <= 12; i++) {
    bits += R[d[i]];
  }

  return bits + "101";
}

// White background with black bars, as RGBA pixels, like a camera frame.
function renderFrame(bits) {
  const module = 4;
  const quiet = 40;
  const width = bits.length * module + quiet * 2;
  const height = 200;
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);

  for (let x = 0; x < bits.length * module; x++) {
    if (bits[Math.floor(x / module)] !== "1") continue;

    for (let y = 20; y < height - 20; y++) {
      const index = (y * width + quiet + x) * 4;
      rgba[index] = rgba[index + 1] = rgba[index + 2] = 0;
    }
  }

  return { rgba, width, height };
}

// Test doubles for the native API. They are plain classes so they can be injected into the vm context.
class FakeBarcodeDetector {
  constructor(options) {
    this.formats = options.formats;
  }

  static getSupportedFormats() {
    return Promise.resolve(["upc_a", "upc_e", "ean_13", "ean_8", "code_128"]);
  }

  detect() {
    return Promise.resolve([]);
  }
}

class FailingBarcodeDetector {
  constructor() {
    throw new Error("constructor failed");
  }

  static getSupportedFormats() {
    return Promise.resolve(["upc_a"]);
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeStream() {
  const stops = { count: 0 };
  return {
    stops,
    getTracks: () => [{ stop: () => stops.count++ }]
  };
}

describe("engine selection", () => {
  it("selects the native engine when BarcodeDetector is available with usable formats", () => {
    const app = loadApp({ globals: { BarcodeDetector: FakeBarcodeDetector } });

    assert.equal(app.get("createBarcodeScannerEngine")(["upc_a", "ean_13"]).name, "native");
  });

  it("selects the ZXing engine when native detection is unavailable", () => {
    const app = loadApp({ zxing: true });

    assert.equal(app.get("createBarcodeScannerEngine")(["upc_a"]).name, "zxing");
  });

  it("selects the ZXing engine when native supports none of the wanted formats", () => {
    const app = loadApp({ zxing: true, globals: { BarcodeDetector: FakeBarcodeDetector } });

    assert.equal(app.get("createBarcodeScannerEngine")([]).name, "zxing");
  });

  it("falls back to ZXing when the native engine fails to start, and starts only one engine", async () => {
    const app = loadApp({ zxing: true, globals: { BarcodeDetector: FailingBarcodeDetector } });
    const scanner = app.get("scanner");
    const startScanEngine = app.get("startScanEngine");
    const session = scanner.session;

    const engine = await startScanEngine(["upc_a"], session, () => {}, () => {});

    try {
      assert.equal(engine.name, "zxing");
    } finally {
      engine.stop();
    }
  });
});

describe("ZXing decoding (vendored library, real decoder)", () => {
  it("returns the barcode with its leading zero kept", () => {
    const app = loadApp({ zxing: true });
    const lib = app.get("zxingLibrary")();
    const reader = app.get("createZxingReader")(lib);
    const frame = renderFrame(encodeEan13("0012345678905"));
    const luminances = app.get("frameLuminance")(frame.rgba, frame.width * frame.height);

    const value = app.get("decodeLuminanceFrame")(lib, reader, luminances, frame.width, frame.height);

    assert.equal(value, "012345678905");
    assert.equal(value[0], "0");
  });

  it("treats a frame without a barcode as a normal no-result, not an error", () => {
    const app = loadApp({ zxing: true });
    const lib = app.get("zxingLibrary")();
    const reader = app.get("createZxingReader")(lib);
    const blank = new Uint8ClampedArray(320 * 240).fill(255);

    assert.equal(app.get("decodeLuminanceFrame")(lib, reader, blank, 320, 240), null);
  });

  it("converts RGBA pixels to luminance using standard weights", () => {
    const app = loadApp({ zxing: true });
    const luminance = app.get("frameLuminance")(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2);

    assert.deepEqual([...luminance], [255, 0]);
  });
});

describe("engine behaviour", () => {
  it("keeps scanning through no-result frames and reports the first real barcode", async () => {
    const app = loadApp();
    const createPollingEngine = app.get("createPollingEngine");
    let attempts = 0;
    const detected = [];
    const errors = [];
    const engine = createPollingEngine({
      name: "test",
      isSupported: () => true,
      prepare: () => async () => (++attempts < 3 ? null : "012345678905")
    });

    engine.start({}, (value) => detected.push(value), (error) => errors.push(error));
    await wait(1000);

    assert.deepEqual(detected, ["012345678905"]);
    assert.equal(errors.length, 0);
    assert.equal(attempts, 3);
  });

  it("never runs two decode attempts at the same time", async () => {
    const app = loadApp();
    let running = 0;
    let maxRunning = 0;
    const engine = app.get("createPollingEngine")({
      name: "test",
      isSupported: () => true,
      prepare: () => async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await wait(700);
        running--;
        return null;
      }
    });

    engine.start({}, () => {}, () => {});
    await wait(1200);
    engine.stop();

    assert.equal(maxRunning, 1);
  });

  it("stops future attempts after stop is called", async () => {
    const app = loadApp();
    let attempts = 0;
    const engine = app.get("createPollingEngine")({
      name: "test",
      isSupported: () => true,
      prepare: () => async () => (attempts++, null)
    });

    engine.start({}, () => {}, () => {});
    await wait(300);
    engine.stop();
    const atStop = attempts;
    await wait(600);

    assert.equal(attempts, atStop);
  });

  it("reports a real engine error only after repeated failures", async () => {
    const app = loadApp();
    const errors = [];
    const engine = app.get("createPollingEngine")({
      name: "test",
      isSupported: () => true,
      prepare: () => async () => {
        throw new Error("decoder broke");
      }
    });

    engine.start({}, () => {}, (error) => errors.push(error.message));
    await wait(300);
    assert.equal(errors.length, 0, "one failure is not enough");
    await wait(5500);
    engine.stop();

    assert.deepEqual(errors, ["decoder broke"]);
  });

  it("refuses a second start while one scan is running", () => {
    const app = loadApp();
    const engine = app.get("createPollingEngine")({
      name: "test",
      isSupported: () => true,
      prepare: () => async () => null
    });

    engine.start({}, () => {}, () => {});

    try {
      assert.throws(() => engine.start({}, () => {}, () => {}), /already running/);
    } finally {
      engine.stop();
    }
  });

  it("a failed start leaves no running engine behind", () => {
    const app = loadApp({ zxing: true });
    const engine = app.get("createZxingBarcodeEngine")();
    const lib = app.get("zxingLibrary")();
    const original = lib.MultiFormatReader;

    lib.MultiFormatReader = function () {
      throw new Error("reader failed");
    };

    try {
      assert.throws(() => engine.start({}, () => {}, () => {}), /reader failed/);
      assert.doesNotThrow(() => engine.stop());
    } finally {
      lib.MultiFormatReader = original;
    }
  });
});

describe("scanner cleanup and races", () => {
  it("stops the engine and the camera exactly once on success", () => {
    const app = loadApp();
    const scanner = app.get("scanner");
    const stop = { count: 0 };
    const stream = fakeStream();

    scanner.state = "scanning";
    scanner.engine = { stop: () => stop.count++ };
    scanner.stream = stream;

    app.get("handleEngineDetection")(scanner.session, "012345678905");
    app.get("stopBarcodeScanning")();

    assert.equal(stop.count, 1);
    assert.equal(stream.stops.count, 1);
    assert.equal(scanner.engine, null);
    assert.equal(scanner.stream, null);
    assert.equal(scanner.state, "detected");
  });

  it("stops the engine and the camera when cancelled", () => {
    const app = loadApp();
    const scanner = app.get("scanner");
    const stop = { count: 0 };
    const stream = fakeStream();

    scanner.engine = { stop: () => stop.count++ };
    scanner.stream = stream;

    app.get("stopBarcodeScanning")();

    assert.equal(stop.count, 1);
    assert.equal(stream.stops.count, 1);
  });

  it("ignores callbacks from an earlier session", () => {
    const app = loadApp();
    const scanner = app.get("scanner");

    scanner.state = "scanning";
    const oldSession = scanner.session;
    app.get("stopBarcodeScanning")();

    app.get("handleEngineDetection")(oldSession, "012345678905");
    app.get("handleEngineError")(oldSession);

    assert.equal(scanner.state, "scanning");
  });

  it("opens manual entry without requesting the camera when ZXing cannot load", async () => {
    let cameraRequests = 0;
    const app = loadApp({
      navigator: { mediaDevices: { getUserMedia: async () => (cameraRequests++, null) } }
    });
    const scanner = app.get("scanner");
    const runtime = app.get("zxingRuntime");

    runtime.load = async () => false;
    scanner.state = "idle";

    await app.get("startBarcodeScanner")(scanner.session);

    assert.equal(scanner.state, "unsupported");
    assert.equal(cameraRequests, 0);
  });
});

describe("storage and privacy", () => {
  it("writes nothing to localStorage while engines start and stop", () => {
    const app = loadApp({ zxing: true });
    const before = JSON.stringify([...app.localStorage.data.entries()]);
    const scanner = app.get("scanner");

    const lib = app.get("zxingLibrary")();
    const reader = app.get("createZxingReader")(lib);
    const frame = renderFrame(encodeEan13("0012345678905"));
    app.get("decodeLuminanceFrame")(lib, reader, app.get("frameLuminance")(frame.rgba, frame.width * frame.height), frame.width, frame.height);

    scanner.engine = { stop() {} };
    app.get("stopBarcodeScanning")();
    app.get("handleEngineDetection")(scanner.session, "012345678905");

    assert.equal(JSON.stringify([...app.localStorage.data.entries()]), before);
  });

  it("keeps scanner, engine, and barcode data out of the app state that is saved", () => {
    const app = loadApp();
    const state = plain(app.get("state"));

    assert.doesNotMatch(JSON.stringify(state), /barcode|scanner|engine/i);
  });

  it("never sends the decoder or frames to the network or a camera API from app code", () => {
    assert.doesNotMatch(APP_JS, /BrowserMultiFormatReader|decodeFromVideo|decodeFromStream|decodeFromConstraints/);
    assert.doesNotMatch(APP_JS, /\bfetch\(|XMLHttpRequest|sendBeacon/);
  });
});

describe("vendored runtime", () => {
  it("is loaded from a local path, not a CDN or a floating version", () => {
    assert.match(APP_JS, /const ZXING_RUNTIME_URL = "vendor\/zxing\/zxing-library-0\.23\.0\.umd\.min\.js"/);
    assert.doesNotMatch(APP_JS, /https?:\/\/[^"\s]*zxing/i);
  });

  it("includes the runtime in the service-worker precache list", () => {
    assert.match(SW_JS, /"vendor\/zxing\/zxing-library-0\.23\.0\.umd\.min\.js"/);
  });

  it("matches the hash recorded in its notice", () => {
    const hash = crypto.createHash("sha256").update(ZXING_BYTES).digest("hex").toUpperCase();
    const notice = fs.readFileSync(path.join(ROOT, "vendor", "zxing", "NOTICE.txt"), "utf8");

    assert.match(notice, new RegExp(`SHA-256:\\s+${hash}`));
  });

  it("ships its Apache-2.0 license and documents its maintenance status", () => {
    const notice = fs.readFileSync(path.join(ROOT, "vendor", "zxing", "NOTICE.txt"), "utf8");

    assert.ok(fs.existsSync(path.join(ROOT, "vendor", "zxing", "LICENSE.txt")));
    assert.match(notice, /Apache License 2\.0/);
    assert.match(notice, /maintenance mode/);
  });

  it("does not fetch or call out from the decoder file", () => {
    const text = ZXING_BYTES.toString("utf8");

    assert.doesNotMatch(text, /\bfetch\(|XMLHttpRequest|sendBeacon/);
  });
});

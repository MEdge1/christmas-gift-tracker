const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadApp, plain } = require("./support/app-harness");

const APP_JS = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

const app = loadApp();
const normalizeBarcode = app.get("normalizeBarcode");
const hasBarcodeDetector = app.get("hasBarcodeDetector");
const pickBarcodeFormats = app.get("pickBarcodeFormats");
const cameraErrorKind = app.get("cameraErrorKind");
const stopStream = app.get("stopStream");
const nextScannerState = app.get("nextScannerState");

describe("normalizeBarcode", () => {
  it("keeps leading zeroes exactly as scanned", () => {
    assert.equal(normalizeBarcode("012345678905").value, "012345678905");
  });

  it("trims surrounding whitespace", () => {
    assert.equal(normalizeBarcode("  012345678905 \n").value, "012345678905");
  });

  it("rejects an empty or whitespace-only value", () => {
    assert.ok(normalizeBarcode("").error);
    assert.ok(normalizeBarcode("   ").error);
  });

  it("rejects non-text input", () => {
    assert.ok(normalizeBarcode(null).error);
    assert.ok(normalizeBarcode(12345).error);
  });

  it("accepts a value of exactly the maximum length and rejects one more character", () => {
    const max = "1".repeat(32);

    assert.equal(normalizeBarcode(max).value, max);
    assert.ok(normalizeBarcode(max + "1").error);
  });

  it("rejects spaces inside the value", () => {
    assert.ok(normalizeBarcode("0123 45678905").error);
  });
});

describe("browser feature detection", () => {
  it("reports no barcode support when the API is absent", () => {
    assert.equal(hasBarcodeDetector({}), false);
  });

  it("reports support only when BarcodeDetector is present", () => {
    assert.equal(hasBarcodeDetector({ BarcodeDetector: function () {} }), true);
  });

  it("keeps only the preferred formats the browser supports", () => {
    assert.deepEqual(plain(pickBarcodeFormats(["ean_13", "qr_code", "upc_a"])), ["upc_a", "ean_13"]);
  });

  it("returns nothing when no preferred format is supported", () => {
    assert.deepEqual(plain(pickBarcodeFormats(["qr_code", "aztec"])), []);
  });
});

describe("camera error handling", () => {
  it("treats a denied permission as permission-denied", () => {
    assert.equal(cameraErrorKind({ name: "NotAllowedError" }), "permissionDenied");
    assert.equal(cameraErrorKind({ name: "SecurityError" }), "permissionDenied");
  });

  it("treats a missing camera as noCamera", () => {
    assert.equal(cameraErrorKind({ name: "NotFoundError" }), "noCamera");
  });

  it("treats any other failure as a generic camera error", () => {
    assert.equal(cameraErrorKind({ name: "NotReadableError" }), "cameraError");
    assert.equal(cameraErrorKind(undefined), "cameraError");
  });
});

describe("camera cleanup", () => {
  it("stops every track on the stream", () => {
    const stopped = [];
    const stream = {
      getTracks: () => [
        { stop: () => stopped.push("video") },
        { stop: () => stopped.push("audio") }
      ]
    };

    stopStream(stream);

    assert.deepEqual(stopped, ["video", "audio"]);
  });

  it("does nothing for a missing stream and is safe to call twice", () => {
    assert.doesNotThrow(() => stopStream(null));

    let stops = 0;
    const stream = { getTracks: () => [{ stop: () => stops++ }] };

    stopStream(stream);
    stopStream(stream);

    assert.equal(stops, 2, "each call reaches the tracks; the browser ignores repeat stops");
  });
});

describe("scanner state transitions", () => {
  it("moves from idle to requesting the camera, then to scanning", () => {
    let state = nextScannerState("idle", "open");
    assert.equal(state, "requesting-camera");

    state = nextScannerState(state, "ready");
    assert.equal(state, "scanning");
  });

  it("moves from scanning to detected on a barcode", () => {
    assert.equal(nextScannerState("scanning", "detected"), "detected");
  });

  it("goes to permission-denied, camera-error, or unsupported as appropriate", () => {
    assert.equal(nextScannerState("requesting-camera", "denied"), "permission-denied");
    assert.equal(nextScannerState("requesting-camera", "error"), "camera-error");
    assert.equal(nextScannerState("idle", "open-unsupported"), "unsupported");
  });

  it("returns to idle from any state when the scanner closes", () => {
    for (const state of ["requesting-camera", "scanning", "detected", "unsupported", "camera-error"]) {
      assert.equal(nextScannerState(state, "close"), "idle");
    }
  });

  it("ignores events that do not apply to the current state", () => {
    assert.equal(nextScannerState("idle", "detected"), "idle");
    assert.equal(nextScannerState("detected", "ready"), "detected");
  });
});

describe("camera is requested only when the user asks", () => {
  it("does not touch the camera on ordinary app startup", () => {
    let requests = 0;

    loadApp({
      navigator: {
        mediaDevices: { getUserMedia: () => (requests++, Promise.reject(new Error("unused"))) }
      }
    });

    assert.equal(requests, 0);
  });
});

describe("barcode is kept out of saved purchases", () => {
  it("does not include the barcode in the purchase object written on save", () => {
    const start = APP_JS.indexOf("const purchase = {");
    const end = APP_JS.indexOf("};", start);

    assert.ok(start > 0 && end > start, "purchase object literal found");
    assert.doesNotMatch(APP_JS.slice(start, end), /barcode/i);
  });
});

describe("scanner markup", () => {
  const dialogTag = /<dialog id="scannerDialog"[^>]*>/.exec(INDEX_HTML)[0];

  it("has the Scan barcode button in the Add purchase form", () => {
    assert.match(INDEX_HTML, /<button\s+id="scanBarcodeBtn"\s+type="button"/);
  });

  it("names the scanner dialog with its visible heading", () => {
    assert.match(dialogTag, /aria-labelledby="scannerTitle"/);
    assert.match(INDEX_HTML, /<h2 id="scannerTitle"/);
  });

  it("describes the scanner dialog with its instructions", () => {
    assert.match(dialogTag, /aria-describedby="scannerHelp"/);
    assert.match(INDEX_HTML, /id="scannerHelp"/);
  });

  it("gives the close button an accessible name", () => {
    assert.match(INDEX_HTML, /id="closeScannerBtn"[^>]*aria-label="Close barcode scanner"/);
  });

  it("labels the manual barcode input", () => {
    assert.match(INDEX_HTML, /<label for="manualBarcode">/);
    assert.match(INDEX_HTML, /id="manualBarcode"/);
  });

  it("announces scanner status in a polite status region", () => {
    assert.match(INDEX_HTML, /id="scannerStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  });

  it("keeps the camera preview out of the accessibility tree", () => {
    assert.match(INDEX_HTML, /<video id="scannerVideo"[^>]*aria-hidden="true"/);
  });

  it("has no duplicate element IDs in the markup", () => {
    const ids = [...INDEX_HTML.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);

    assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), []);
  });
});

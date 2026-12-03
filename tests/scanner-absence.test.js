// Guards that the barcode scanner stays removed from the shipped app.
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadApp } = require("./support/app-harness");

const ROOT = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const APP_JS = read("app.js");
const INDEX_HTML = read("index.html");
const SW_JS = read("sw.js");

describe("barcode scanner is absent from the app", () => {
  it("has no scan button, barcode field, or scanner dialog in the markup", () => {
    assert.doesNotMatch(INDEX_HTML, /scanBarcodeBtn|clearBarcodeBtn|id="barcode"|scannerDialog|manualBarcode/);
  });

  it("has no camera, barcode-detection, or decoder code in app.js", () => {
    assert.doesNotMatch(APP_JS, /getUserMedia|mediaDevices|BarcodeDetector|ZXing|zxing/);
  });

  it("does not list a decoder runtime in the service-worker asset list", () => {
    assert.doesNotMatch(SW_JS, /vendor\/|zxing/i);
  });

  it("does not request camera access during startup", () => {
    let requests = 0;
    const cameraStub = { getUserMedia: () => (requests++, Promise.reject(new Error("unused"))) };

    loadApp({ navigator: { mediaDevices: cameraStub } });

    assert.equal(requests, 0);
  });
});

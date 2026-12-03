// Static checks on the markup and templates. They need no browser or dependency.

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const html = read("index.html");
const js = read("app.js");
const css = read("styles.css");

// Removes tags, aria-hidden decoration, and whitespace, leaving the visible text.
const visibleText = (fragment) =>
  fragment
    .replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();

const idsIn = (source) => [...source.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);

describe("markup structure", () => {
  it("has no duplicate element IDs", () => {
    const ids = idsIn(html);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    assert.deepEqual(duplicates, []);
  });

  it("names every dialog with aria-labelledby pointing at an existing heading", () => {
    const ids = new Set(idsIn(html));
    const dialogs = [...html.matchAll(/<dialog\s+id="([^"]+)"([^>]*)>/g)];
    assert.ok(dialogs.length >= 4, "expected the purchase, import, people, and settings dialogs");

    for (const [, dialogId, attributes] of dialogs) {
      const labelled = attributes.match(/aria-labelledby="([^"]+)"/);
      assert.ok(labelled, `${dialogId} has no aria-labelledby`);
      assert.ok(ids.has(labelled[1]), `${dialogId} points at missing id ${labelled[1]}`);
    }
  });

  it("gives the search field a visible, associated label", () => {
    assert.match(html, /<label for="search"[^>]*>\s*Search\s*<\/label>/);
    assert.match(html, /<input[^>]*id="search"[^>]*type="search"/);
  });

  it("gives every icon-only or empty button an accessible name", () => {
    const buttons = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)];
    assert.ok(buttons.length > 10);

    for (const [, attributes, content] of buttons) {
      const hasText = /[\p{L}\p{N}]/u.test(visibleText(content));
      const hasName = /aria-label="[^"]+"/.test(attributes);
      assert.ok(hasText || hasName, `button without a name: ${attributes.trim()}`);
    }
  });

  it("labels every visible input and select", () => {
    const controls = [...html.matchAll(/<(input|select)\b([^>]*)>/g)].filter(
      ([, , attributes]) =>
        !/type="hidden"/.test(attributes) && !/\shidden(\s|$)/.test(attributes)
    );

    for (const [, tag, attributes] of controls) {
      const id = attributes.match(/\sid="([^"]+)"/);
      const named = /aria-label="[^"]+"/.test(attributes);
      const forLabel = id && new RegExp(`<label[^>]*for="${id[1]}"`).test(html);

      if (named || forLabel) {
        continue;
      }

      // Otherwise the control must sit inside a label that is still open.
      const position = html.indexOf(`<${tag}${attributes}>`);
      const openLabel = html.lastIndexOf("<label", position);
      const closedLabel = html.lastIndexOf("</label>", position);
      assert.ok(openLabel > closedLabel, `unlabelled <${tag}${attributes.trim() ? " " + attributes.trim() : ""}>`);
    }
  });

  it("marks filter chips with their pressed state", () => {
    const chips = [...html.matchAll(/<button[^>]*class="chip(?: active)?"[^>]*>/g)];
    assert.equal(chips.length, 6, "three Status and three Category chips");
    for (const [chip] of chips) {
      assert.match(chip, /aria-pressed="(true|false)"/);
    }
  });

  it("gives each dashboard filter group its own handler, so detail chips are not hijacked", () => {
    // Detail-view chips also use the .chip class. A broad selector would hijack them.
    assert.doesNotMatch(js, /querySelectorAll\("\.chip"\)/);
    assert.match(js, /\$\("#statusFilters"\)\.addEventListener/);
    assert.match(js, /\$\("#categoryFilters"\)\.addEventListener/);
  });

  it("announces status and import feedback in live regions", () => {
    assert.match(html, /id="announcer"[^>]*role="status"[^>]*aria-live="polite"/);
    assert.match(html, /id="importStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  });

  it("makes the import preview a labelled, keyboard-focusable scroll region", () => {
    assert.match(html, /id="importPreview"[^>]*role="region"[^>]*aria-label="Import preview"[^>]*tabindex="0"/);
  });
});

describe("script behavior that the markup depends on", () => {
  it("shows every dialog only through openDialog, so focus is always managed", () => {
    const direct = js.match(/\.showModal\(\)/g) || [];
    assert.equal(direct.length, 1, "showModal() should appear only inside openDialog");
  });

  it("returns focus for every dialog that exists in the markup", () => {
    const dialogIds = [...html.matchAll(/<dialog\s+id="([^"]+)"/g)].map((m) => m[1]);
    for (const dialogId of dialogIds) {
      assert.match(js, new RegExp(`${dialogId}:\\s*"#`), `no fallback focus for ${dialogId}`);
    }
  });

  it("gives each purchase's Edit and Delete buttons the purchase name", () => {
    assert.match(js, /aria-label="Edit \$\{esc\(purchase\.item\)\}"/);
    assert.match(js, /aria-label="Delete \$\{esc\(purchase\.item\)\}"/);
  });

  it("exposes budget progress as a progress bar with text for overspending", () => {
    assert.match(js, /role="progressbar"/);
    assert.match(js, /aria-valuenow="\$\{Math\.round\(percent\)\}"/);
    assert.match(js, /Over budget by/);
  });

  it("keeps a visible focus ring", () => {
    assert.match(css, /:focus-visible\{outline:3px solid/);
  });
});

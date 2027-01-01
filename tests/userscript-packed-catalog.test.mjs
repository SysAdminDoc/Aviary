import test from "node:test";
import assert from "node:assert/strict";

import { importSourceModule } from "./helpers/source-import.mjs";
import { packCatalog } from "../tools/packed-catalog.mjs";

async function realCatalog() {
  const { PANEL_STRINGS, panelCatalog } = await importSourceModule("src/platform/i18n-catalog.ts");
  return { strings: [...PANEL_STRINGS], catalog: panelCatalog() };
}

test("the packed userscript catalog unpacks only the language asked for, and every one for the export", async () => {
  const module = await realCatalog();
  const packed = packCatalog(module);
  const { browserInflate, createPackedCatalog, ALL_PACKED_LOCALES } = await importSourceModule(
    "src/userscript/packed-catalog.ts"
  );
  const inflate = browserInflate();
  assert.ok(inflate, "Node has DecompressionStream, like every browser Aviary supports");

  const packedCatalog = createPackedCatalog(module.strings, packed, inflate);
  assert.equal(packedCatalog.ready("en"), true);
  assert.equal(packedCatalog.ready("de"), false);
  await packedCatalog.load("de");
  assert.equal(packedCatalog.ready("de"), true);
  assert.equal(packedCatalog.ready("fr"), false, "a language nobody asked for stays packed");
  assert.deepEqual(Object.keys(packedCatalog.catalog), ["de"]);

  // Every German translation comes back exactly, in the right slot.
  const unpacked = packedCatalog.catalog.de;
  assert.equal(Object.keys(unpacked).length, Object.keys(module.catalog.de).length);
  assert.equal(unpacked["Aviary settings"], module.catalog.de["Aviary settings"]);
  assert.notEqual(unpacked["Aviary settings"], "Aviary settings");
  const last = module.strings.at(-1);
  assert.equal(unpacked[last], module.catalog.de[last]);

  await packedCatalog.load(ALL_PACKED_LOCALES);
  assert.equal(packedCatalog.ready(ALL_PACKED_LOCALES), true);
  assert.deepEqual(Object.keys(packedCatalog.catalog).sort(), Object.keys(module.catalog).sort());
  assert.equal(packedCatalog.catalog.he["Aviary settings"], module.catalog.he["Aviary settings"]);

  const packedBytes = Object.values(packed).reduce((sum, value) => sum + value.length, 0);
  const plainBytes = Object.values(module.catalog).reduce(
    (sum, bundle) => sum + Buffer.byteLength(JSON.stringify(Object.values(bundle))),
    0
  );
  assert.ok(packedBytes < plainBytes / 2, `packed ${packedBytes} bytes against ${plainBytes} plain`);
});

test("without DecompressionStream the packed catalog refuses to load and lookups stay English", async () => {
  const module = await realCatalog();
  const { createPackedCatalog } = await importSourceModule("src/userscript/packed-catalog.ts");
  const packedCatalog = createPackedCatalog(module.strings, packCatalog(module), undefined);

  await packedCatalog.load("en");
  await assert.rejects(packedCatalog.load("de"), /can't unpack Aviary's translations/);
  assert.equal(packedCatalog.ready("de"), false);
  assert.equal(packedCatalog.catalog.de, undefined, "no German, so translateText falls back to English");
});

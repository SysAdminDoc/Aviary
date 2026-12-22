import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const compilerBin = {
  tsc: path.join(root, "node_modules", "tsgo", "bin", "tsc"),
  tsc6: path.join(root, "node_modules", "typescript", "bin", "tsc6")
};
const compilerArgs = [
  "--noEmit",
  "--target", "ES2022",
  "--module", "ESNext",
  "--moduleResolution", "Bundler",
  "--lib", "DOM,ES2022",
  "--strict",
  "--exactOptionalPropertyTypes",
  "--noUncheckedIndexedAccess",
  "--noImplicitOverride",
  "--useDefineForClassFields",
  "--skipLibCheck",
  "--isolatedModules"
];

test("typecheck uses stable TypeScript 7 while lint keeps the TypeScript 6 parser", async () => {
  const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  assert.match(packageJson.scripts.typecheck, /\btsc\b/);
  assert.equal(packageJson.devDependencies.tsgo, "npm:typescript@7.1.2");
  assert.equal(packageJson.devDependencies.typescript, "npm:@typescript/typescript6@6.0.2");
  assert.equal(packageJson.devDependencies["@typescript/native-preview"], undefined);
});

test("TypeScript 7 and TypeScript 6 compilers report the same deliberate diagnostic", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-native-typecheck-"));
  const source = path.join(temp, "broken.ts");
  try {
    await writeFile(source, "const count: number = \"not a number\";\n", "utf8");
    const run = (compiler) => spawnSync(process.execPath, [compilerBin[compiler], ...compilerArgs, source], {
      cwd: temp,
      encoding: "utf8",
      windowsHide: true
    });
    const stable = run("tsc");
    const compatibility = run("tsc6");
    assert.equal(stable.error, undefined, `TypeScript 7 failed to spawn: ${stable.error?.message}`);
    assert.equal(compatibility.error, undefined, `TypeScript 6 failed to spawn: ${compatibility.error?.message}`);
    assert.equal(typeof stable.status, "number", "TypeScript 7 must return a numeric exit status");
    assert.equal(typeof compatibility.status, "number", "TypeScript 6 must return a numeric exit status");
    assert.notEqual(stable.status, 0, "TypeScript 7 must reject the broken fixture");
    assert.notEqual(compatibility.status, 0, "TypeScript 6 must reject the broken fixture");
    assert.match(stable.stdout, /TS2322/, "TypeScript 7 must emit TS2322 for the type mismatch");
    assert.match(compatibility.stdout, /TS2322/, "TypeScript 6 must emit TS2322 for the type mismatch");
    const normalize = (result) => `${result.stdout}\n${result.stderr}`
      .replaceAll("\r", "")
      .replaceAll(source, "<broken.ts>")
      .trim();
    assert.equal(normalize(stable), normalize(compatibility));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

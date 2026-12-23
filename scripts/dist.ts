import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { $ } from "bun";

const sourceModuleFilePattern = /\.[cm]?[jt]sx?$/;

function rewriteRootImports(source: string, packageName: string): string {
  return source
    .replaceAll(
      /(\bfrom\s*|\bimport\s*\()\s*(["'])\.\.\/?\2/g,
      `$1$2${packageName}$2`,
    )
    .replaceAll(/(\bimport\s*)(["'])\.\.\/?\2/g, `$1$2${packageName}$2`);
}

async function copyExampleFiles(
  sourceDir: string,
  targetDir: string,
  packageName: string,
): Promise<void> {
  await mkdir(targetDir, { recursive: true });

  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    if (entry.name === "build") {
      continue;
    }

    const sourcePath = join(sourceDir, entry.name);
    const targetPath = join(targetDir, entry.name);

    if (entry.isDirectory()) {
      await copyExampleFiles(sourcePath, targetPath, packageName);
      continue;
    }

    if (sourceModuleFilePattern.test(entry.name)) {
      const source = await readFile(sourcePath, "utf-8");
      await writeFile(targetPath, rewriteRootImports(source, packageName));
      continue;
    }

    await cp(sourcePath, targetPath);
  }
}

await rm("dist", { recursive: true, force: true });

await $`bun build src/index.ts --library --sourcemap --outdir dist`;

const packageJsonPath = "dist/package.json";
const packageJson = JSON.parse(
  await readFile(packageJsonPath, "utf-8"),
) as Record<string, unknown>;
const packageName = String(packageJson.name ?? basename(process.cwd()));

const version = (
  await $`git describe --tags --always`.text().catch(() => "0.0.0")
)
  .trim()
  .replace(/-[0-9]+-g/, "+")
  .replace(/^v/, "");

packageJson.version = version;
const files = Array.isArray(packageJson.files)
  ? packageJson.files.filter(
      (entry): entry is string => typeof entry === "string",
    )
  : [];
if (!files.includes("example")) {
  files.push("example");
}
packageJson.files = files;

await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
await copyExampleFiles("example", "dist/example", packageName);

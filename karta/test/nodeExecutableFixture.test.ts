import { afterEach, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { nodeExecutableFixture } from "./nodeExecutableFixture.js";

const exec = promisify(execFile);
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const source = [
  'let input = "";',
  'process.stdin.setEncoding("utf8");',
  'process.stdin.on("data", chunk => input += chunk);',
  'process.stdin.on("end", () => process.stdout.write(JSON.stringify({',
  '  executable: process.execPath, argv: process.argv.slice(1), input,',
  '  dirname: __dirname, pid: process.pid,',
  '})));',
].join("\n");

it.each([
  { label: "the current interpreter", alias: false },
  { label: "an interpreter path with spaces and an apostrophe", alias: true },
])("launches $label without PATH lookup and preserves the process contract", async ({ alias }) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "chef node's fixture-")));
  directories.push(directory);
  const command = join(directory, "fake codex's entry.cjs");
  const emptyPath = join(directory, "empty-path");
  await mkdir(emptyPath);
  let interpreter: string | undefined;
  if (alias) {
    interpreter = join(directory, "node's executable");
    await symlink(process.execPath, interpreter);
  }
  await writeFile(command, nodeExecutableFixture(source, interpreter), { mode: 0o700 });
  const args = ["with spaces", "one's argument", "--literal=$HOME"];
  const input = "Bonjour été\nentrée 'exacte'\n";
  const operation = exec(command, args, { cwd: directory, env: { PATH: emptyPath }, encoding: "utf8" });
  operation.child.stdin!.end(input);
  const { stdout, stderr } = await operation;
  expect(stderr).toBe("");
  expect(operation.child.pid).toBeTypeOf("number");
  expect(JSON.parse(stdout)).toEqual({
    executable: await realpath(process.execPath),
    argv: [command, ...args],
    input,
    dirname: directory,
    pid: operation.child.pid,
  });
});

import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { link, mkdir, open, readFile, realpath, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";

export function defaultDescriptorPath(): string {
  return process.env.FMG_MCP_DESCRIPTOR ?? join(homedir(), ".fmg-mcp", "connection.json");
}

async function protectWindowsFile(filePath: string): Promise<void> {
  const system32 = join(process.env.SystemRoot ?? "C:/Windows", "System32");
  const run = promisify(execFile);
  const { stdout } = await run(join(system32, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
  const sid = stdout.match(/,"(S-\d+(?:-\d+)+)"\s*$/i)?.[1];
  if (!sid) throw new Error("Cannot determine the current Windows user SID");
  await run(join(system32, "icacls.exe"), [filePath, "/inheritance:r", "/grant:r", `*${sid}:(F)`], {
    windowsHide: true
  });
}

function isPortListening(port: number): Promise<boolean> {
  return new Promise(done => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const settle = (alive: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      done(alive);
    };
    socket.setTimeout(400);
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}

export async function clearStaleDescriptor(descriptor: string): Promise<void> {
  if (!existsSync(descriptor)) return;
  try {
    const parsed = JSON.parse(await readFile(descriptor, "utf8")) as { origin?: unknown };
    const match = typeof parsed?.origin === "string" ? /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(parsed.origin) : null;
    const port = match ? Number(match[1]) : 0;
    if (port > 0 && port <= 65535 && (await isPortListening(port))) {
      throw new Error(`Connection file is already in use by a running host (${parsed.origin}): ${descriptor}.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Connection file is already in use")) throw error;
  }
  rmSync(descriptor, { force: true });
}

export async function preparePrivateDescriptor(
  descriptor: string,
  forbiddenRoots: readonly string[] = []
): Promise<void> {
  if (!isAbsolute(descriptor)) throw new Error("FMG_MCP_DESCRIPTOR must be an absolute path in a private directory");
  await mkdir(dirname(descriptor), { recursive: true, mode: 0o700 });
  const privateDir = await realpath(dirname(descriptor));
  for (const publicRoot of forbiddenRoots) {
    const rel = relative(publicRoot, privateDir);
    if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
      throw new Error("The connection descriptor cannot be in the published map directory");
    }
  }
  const parent = await stat(privateDir);
  if (process.platform !== "win32" && ((parent.mode & 0o077) !== 0 || parent.uid !== process.getuid?.())) {
    throw new Error("The connection descriptor needs a directory private to this user (0700)");
  }
  await clearStaleDescriptor(descriptor);
}

export async function writePrivateDescriptor(descriptor: string, contents: string): Promise<() => void> {
  const tempPath = `${descriptor}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const file = await open(tempPath, "wx", 0o600);
  try {
    if (process.platform === "win32") await protectWindowsFile(tempPath);
    await file.writeFile(contents);
    await file.close();
    await link(tempPath, descriptor);
  } catch (error) {
    await file.close().catch(() => undefined);
    throw error;
  } finally {
    rmSync(tempPath, { force: true });
  }
  return () => {
    try {
      if (readFileSync(descriptor, "utf8") === contents) rmSync(descriptor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("Cannot remove connection file");
    }
  };
}

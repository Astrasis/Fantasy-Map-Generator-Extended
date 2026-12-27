// Bundles the main process, preload script, and standalone MCP stdio bridge into CommonJS,
// inlining npm dependencies so the packaged app carries no node_modules. Types are checked separately by `tsc -p electron`
import { copyFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { fileURLToPath, URL } from "node:url";

const resolve = (relativePath: string) => fileURLToPath(new URL(relativePath, import.meta.url));
const PROTOCOL_REQUIRE =
  /createRequire\s*\(\s*import\.meta\.url\s*\)\s*\(\s*"\.\.\/src\/utils\/map-mcp-protocol\.ts"\s*\)/g;

/** The app icon lives next to the compiled main process: the dev dock icon and the About panel read it */
const copyAppIcon = {
  name: "copy-app-icon",
  closeBundle: () => copyFileSync(resolve("../build/icon.png"), resolve("../dist-electron/icon.png"))
};

/** Inline the shared Map MCP protocol module when bundling mcp/*.mts for Electron (no runtime .ts files in asar) */
const inlineMapMcpProtocol = {
  name: "inline-map-mcp-protocol",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!id.endsWith(".mts") || !PROTOCOL_REQUIRE.test(code)) return null;
    PROTOCOL_REQUIRE.lastIndex = 0;
    return {
      code: `import * as __fmgMapMcpProtocol from "../src/utils/map-mcp-protocol.ts";\n${code.replace(PROTOCOL_REQUIRE, "__fmgMapMcpProtocol")}`,
      map: null
    };
  }
};

export default ({ mode }: { mode?: string } = {}) => {
  const isStdioOnly = mode === "mcp-stdio";
  return {
    plugins: isStdioOnly ? [inlineMapMcpProtocol] : [inlineMapMcpProtocol, copyAppIcon],
    publicDir: false, // public/ belongs to the renderer build, not to the main process
    build: {
      outDir: resolve("../dist-electron"),
      emptyOutDir: !isStdioOnly, // main+preload cleans first; mcp-stdio adds its single self-contained file
      target: "node22",
      minify: false,
      lib: {
        entry: isStdioOnly
          ? { "mcp-stdio": resolve("../mcp/stdio.mts") }
          : { main: resolve("main.ts"), preload: resolve("preload.ts") },
        formats: ["cjs"],
        fileName: (_format: string, name: string) => `${name}.js`
      },
      rollupOptions: {
        external: ["electron", ...builtinModules, ...builtinModules.map(name => `node:${name}`)]
      }
    },
    resolve: { conditions: ["node"] }
  };
};

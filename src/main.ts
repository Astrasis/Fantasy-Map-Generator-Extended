// Azgaar and contributors, 2017-2026. MIT License
// https://github.com/Azgaar/Fantasy-Map-Generator

import { readStoredOptions } from "@/model/options/options-storage";
import { resolveLanguage } from "@/services/language";
import { Catalog, t } from "@/utils/i18n";
import { log } from "@/utils/logger";

async function start(): Promise<void> {
  const { app } = readStoredOptions() as { app?: { language?: unknown } };
  const language = resolveLanguage(app?.language);
  document.documentElement.lang = language;
  await Catalog.load(language).catch(error => log.error("Interface strings failed to load", error));
  document.title = `${t("Fantasy Map Generator")} Extended`;
  const { boot } = await import("./app");
  const { protocol, hostname, search } = window.location;
  const mcpFlags = new URLSearchParams(search).getAll("mcp");
  const desktopMcp =
    protocol === "app:" && hostname === "fmg" && window.electron?.onMcpStateChange ? window.electron : undefined;
  const webMcpEnabled =
    protocol === "http:" &&
    (hostname === "127.0.0.1" || hostname === "localhost") &&
    mcpFlags.length === 1 &&
    mcpFlags[0] === "1";
  const desktopMcpAtBoot = desktopMcp ? await desktopMcp.getMcpEnabled?.().catch(() => false) : false;

  let mcpHandle: { open: () => void; setEnabled: (enabled: boolean) => void } | undefined;
  const loadMapMcp = (initOptions?: { adoptCurrentMap?: boolean; open?: boolean }) =>
    import("./controllers/map-mcp/panel")
      .then(module => {
        mcpHandle = module.initMapMcp(initOptions);
      })
      .catch(error => log.error("Map MCP controls failed to load", error));

  const initMapMcp =
    webMcpEnabled || desktopMcpAtBoot
      ? await import("./controllers/map-mcp/panel")
          .then(module => module.initMapMcp)
          .catch(error => log.error("Map MCP controls failed to load", error))
      : undefined;

  function startApp(): void {
    try {
      if (initMapMcp) mcpHandle = initMapMcp();
    } catch (error) {
      log.error("Map MCP controls failed to start", error);
    }
    desktopMcp?.onMcpStateChange?.(enabled => {
      if (enabled) void loadMapMcp({ adoptCurrentMap: true, open: true });
      else mcpHandle?.setEnabled(false);
    });
    void boot();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startApp, { once: true });
  else startApp();
}

void start();

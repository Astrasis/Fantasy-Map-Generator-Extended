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
  document.title = t("Azgaar's Fantasy Map Generator");
  const { boot } = await import("./app");
  const { protocol, hostname, search } = window.location;
  const mcpFlags = new URLSearchParams(search).getAll("mcp");
  const initMapMcp =
    protocol === "http:" &&
    (hostname === "127.0.0.1" || hostname === "localhost") &&
    mcpFlags.length === 1 &&
    mcpFlags[0] === "1"
      ? await import("./controllers/map-mcp/panel")
          .then(module => module.initMapMcp)
          .catch(error => log.error("Map MCP controls failed to load", error))
      : undefined;

  function startApp(): void {
    try {
      initMapMcp?.();
    } catch (error) {
      log.error("Map MCP controls failed to start", error);
    }
    void boot();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startApp, { once: true });
  else startApp();
}

void start();

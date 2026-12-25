import { useEffect, useState } from "react";
import { EyeIcon } from "@phosphor-icons/react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AssistantsPanel } from "@/components/mcp/AssistantsPanel";
import { PortabilityPanel } from "@/components/mcp/PortabilityPanel";
import { TrustPanel } from "@/components/mcp/TrustPanel";
import { getMcpCapabilities } from "@/lib/api.js";
import { resolveMcpTab } from "@/lib/routes.js";

const MCP_TAB_ITEMS = [
  { id: "assistants", label: "Assistants" },
  { id: "portability", label: "Skills & Cards" },
  { id: "trust", label: "Trust & Privacy" },
];

/**
 * MCP Control Room (#/mcp/assistants | portability | trust) — MYGIST-27 Wave 2.
 *
 * Hosts the 3 decomposed governance panels (AssistantsPanel, PortabilityPanel,
 * TrustPanel) powered by GET /api/mcp/capabilities with graceful degradation.
 */
export function McpWorkspaceView({
  tab,
  onTabChange,
  exportFilename = "",
  onExportFilenameSaved,
  routingEnabled = false,
  healthDigestEmail = false,
  egress = null,
  onImported,
  onOpenReview,
  onConnect,
  onPreviewAssistant,
  onAssistantsCountChange,
}) {
  const active = resolveMcpTab(tab);
  const [capabilities, setCapabilities] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getMcpCapabilities()
      .then((res) => {
        if (!cancelled && res && typeof res === "object") setCapabilities(res);
      })
      .catch(() => {
        // Graceful degradation when capabilities endpoint is unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div data-slot="mcp-control-room" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold leading-[1.25] tracking-[-0.025em] text-foreground">
              MCP Control Room
            </h1>
            <Badge variant="cobalt">MCP</Badge>
          </div>
          <p className="max-w-prose text-[13.5px] text-muted-foreground">
            Govern connected assistants, portable cards, published skills, and local data boundaries.
          </p>
        </div>
        {onPreviewAssistant && (
          <Button
            variant="secondary"
            onClick={onPreviewAssistant}
            className="w-full shrink-0 sm:w-auto"
          >
            <EyeIcon size={15} weight="regular" aria-hidden="true" />
            Preview as Assistant
          </Button>
        )}
      </div>

      <Tabs value={active} onValueChange={onTabChange}>
        <TabsList className="max-w-full flex-nowrap">
          {MCP_TAB_ITEMS.map((item) => (
            <TabsTrigger
              key={item.id}
              value={item.id}
              className="px-1.5 text-[12.5px] max-md:min-h-[44px] min-[360px]:px-2.5 sm:px-4 sm:text-sm"
            >
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {active === "assistants" && (
        <AssistantsPanel
          capabilities={capabilities}
          onConnect={onConnect}
          onAssistantsCountChange={onAssistantsCountChange}
        />
      )}

      {active === "portability" && (
        <div className="max-w-3xl">
          <PortabilityPanel
            capabilities={capabilities}
            exportFilename={exportFilename}
            onExportFilenameSaved={onExportFilenameSaved}
            routingEnabled={routingEnabled}
            onImported={onImported}
            onOpenReview={onOpenReview}
          />
        </div>
      )}

      {active === "trust" && (
        <div className="max-w-3xl">
          <TrustPanel
            healthDigestEmail={healthDigestEmail}
            egress={egress}
          />
        </div>
      )}
    </div>
  );
}

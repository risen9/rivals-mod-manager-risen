import { Download as DownloadIcon, Trash2 } from "lucide-react";
import { Badge, Button, Empty, PageHeader } from "../components/ui";
import type { DownloadEvent } from "../lib/api";
import { formatBytes } from "../lib/api";
import { useUi } from "../lib/store";

const label: Record<DownloadEvent["status"], string> = {
  queued: "Starting",
  downloading: "Downloading",
  extracting: "Extracting",
  choose: "Needs your choice",
  installed: "Installed",
  error: "Failed",
};

export function DownloadsPage({ onChoose }: { onChoose: (d: DownloadEvent) => void }) {
  const { downloads, clearFinished, removeDownload } = useUi();
  const list = Object.values(downloads).reverse();
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Downloads"
        subtitle="Downloads from the Mods Store and from “Mod Manager Download” links on Nexus."
        actions={
          <Button onClick={clearFinished} disabled={!list.some((d) => ["installed", "error"].includes(d.status))}>
            Clear finished
          </Button>
        }
      />
      <div className="flex-1 space-y-2 overflow-auto p-6">
        {!list.length && (
          <Empty icon={<DownloadIcon size={40} />} title="Nothing downloading">
            Install something from the Mods Store and it shows up here.
          </Empty>
        )}
        {list.map((d) => {
          const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
          return (
            <div key={d.id} className="flex items-center gap-4 rounded-lg border border-line bg-panel p-3">
              <div className="h-12 w-20 shrink-0 overflow-hidden rounded bg-panel-2">{d.thumbnailUrl && <img src={d.thumbnailUrl} className="h-full w-full object-cover" />}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{d.name}</span>
                  <Badge tone={d.status === "installed" ? "ok" : d.status === "error" ? "danger" : d.status === "choose" ? "warn" : "muted"}>{label[d.status]}</Badge>
                  <Badge>{d.provider === "nexus" ? "Nexus" : "GameBanana"}</Badge>
                </div>
                {d.status === "downloading" && (
                  <>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel-2">
                      <div className="h-full bg-accent transition-all" style={{ width: `${d.total ? pct : 30}%` }} />
                    </div>
                    <div className="mt-1 text-xs text-muted">
                      {formatBytes(d.received)}
                      {d.total ? ` of ${formatBytes(d.total)} · ${pct}%` : ""}
                    </div>
                  </>
                )}
                {d.error && <div className="selectable mt-1 text-xs text-danger">{d.error}</div>}
              </div>
              {d.status === "choose" && (
                <Button variant="primary" onClick={() => onChoose(d)}>
                  Choose options
                </Button>
              )}
              {["installed", "error"].includes(d.status) && (
                <Button variant="ghost" onClick={() => removeDownload(d.id)} aria-label="Remove">
                  <Trash2 size={15} />
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

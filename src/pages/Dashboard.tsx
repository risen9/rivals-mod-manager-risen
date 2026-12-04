import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, CircleDashed, Download, FolderOpen, Library, Store, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { ModDetails } from "../components/ModDetails";
import { ModRow } from "../components/ModRow";
import { QuickInstall } from "../components/QuickInstall";
import { Button, PageHeader } from "../components/ui";
import type { GameStatus, LibraryView, Settings } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import type { ModSummary } from "../lib/sources";
import { DEFAULT_FILTERS, providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";
import { useInstalled } from "../lib/useInstalled";

function Row({ ok, warn, title, children, action }: { ok: boolean; warn?: boolean; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-0">
      <div className={clsx("mt-0.5", ok ? "text-ok" : warn ? "text-accent" : "text-danger")}>
        {ok ? <CheckCircle2 size={18} /> : warn ? <CircleDashed size={18} /> : <XCircle size={18} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{title}</div>
        <div className="mt-0.5 text-xs text-muted">{children}</div>
      </div>
      {action}
    </div>
  );
}

function Stat({ icon, label, value, onClick }: { icon: ReactNode; label: string; value: ReactNode; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-3 rounded-lg border border-line bg-panel p-4 text-left hover:border-muted">
      <div className="rounded-md bg-panel-2 p-2 text-accent">{icon}</div>
      <div>
        <div className="text-xl font-semibold">{value}</div>
        <div className="text-xs text-muted">{label}</div>
      </div>
    </button>
  );
}

export function DashboardPage({ status, library, settings }: { status?: GameStatus; library?: LibraryView; settings?: Settings }) {
  const { setPage, toast, downloads, source } = useUi();
  const installed = useInstalled(library);
  const [detail, setDetail] = useState<ModSummary | null>(null);
  const [quick, setQuick] = useState<ModSummary | null>(null);
  const blurAdult = settings?.blurAdult !== false;
  const rowProps = {
    source,
    showAdult: !!settings?.showAdult,
    blurAdult,
    installed: installed.mods,
    onOpen: setDetail,
    onDownload: setQuick,
    onMore: () => setPage("store"),
  };
  const sorts = providers[source].sorts;
  const mods = library?.library.mods ?? [];
  const enabled = mods.filter((m) => m.enabled);
  const active = Object.values(downloads).filter((d) => ["queued", "downloading", "extracting"].includes(d.status)).length;
  const open = (w: "mods" | "paks" | "win64" | "game") => api.openPath(w).catch((e) => toast(errText(e), "error"));

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Dashboard" subtitle={status?.gamePath ?? "Marvel Rivals not found yet"} />
      <div className="flex-1 space-y-6 overflow-auto p-6">
        <div className="grid grid-cols-4 gap-4">
          <Stat icon={<Library size={18} />} label="Installed mods" value={mods.length} onClick={() => setPage("library")} />
          <Stat icon={<CheckCircle2 size={18} />} label="Enabled" value={enabled.length} onClick={() => setPage("library")} />
          <Stat icon={<Download size={18} />} label="Downloading" value={active} onClick={() => setPage("downloads")} />
          <Stat icon={<FolderOpen size={18} />} label="Enabled size" value={formatBytes(enabled.reduce((a, m) => a + m.size, 0))} />
        </div>

        <ModRow title="Trending this week" params={{ sort: sorts[0].id, filters: { ...DEFAULT_FILTERS, dateField: "updated", withinDays: 7 } }} {...rowProps} />
        <ModRow title="New" params={{ sort: sorts.find((x) => x.id === "createdAt" || x.id === "newest")!.id }} {...rowProps} />

        <section>
          <h2 className="mb-2 text-sm font-semibold text-muted">Game setup</h2>
          <div className="overflow-hidden rounded-lg border border-line bg-panel">
            <Row
              ok={!!status?.valid}
              title="Marvel Rivals folder"
              action={
                status?.valid ? (
                  <Button variant="ghost" onClick={() => open("game")}>
                    <FolderOpen size={14} />
                  </Button>
                ) : (
                  <Button onClick={() => setPage("settings")}>Set folder</Button>
                )
              }
            >
              {status?.valid ? status.gamePath : "Not set or not a Marvel Rivals install. Pick it in Settings."}
            </Row>
            <Row
              ok={!!status?.sigBypass.installed && !!status?.asiLoader.installed}
              title="Signature bypass (needed for any pak mod)"
              action={
                <Button variant="ghost" onClick={() => open("win64")}>
                  <FolderOpen size={14} />
                </Button>
              }
            >
              {status?.sigBypass.installed && status.asiLoader.installed ? (
                <>ASI loader ({status.asiLoader.files.join(", ")}) and {status.sigBypass.files.join(", ")} found in Binaries\Win64.</>
              ) : (
                <>
                  {!status?.asiLoader.installed && "No ASI loader (dsound.dll) in Binaries\\Win64. "}
                  {!status?.sigBypass.installed && "No UTOC signature bypass .asi in Win64\\plugins. "}
                  Get the{" "}
                  <a className="cursor-pointer text-accent underline" onClick={() => openUrl("https://www.nexusmods.com/marvelrivals/mods/2940")}>
                    Rivals SIG Bypasser
                  </a>{" "}
                  and extract it into Binaries\Win64.
                </>
              )}
            </Row>
            <Row
              ok={!!status?.galacta.installed}
              warn={!status?.galacta.installed}
              title="Project Galacta loader (optional)"
              action={
                <Button variant="ghost" onClick={() => openUrl("https://www.nexusmods.com/marvelrivals/mods/12806")}>
                  <Store size={14} />
                </Button>
              }
            >
              {status?.galacta.installed ? `Found in Paks: ${status.galacta.files.join(", ")}` : "Not installed. Only needed for mods that say they require it."}
            </Row>
            {!!status?.otherAsi.length && (
              <Row ok={false} warn title="Other ASI plugins">
                {status.otherAsi.join(", ")}. Some unblockers (e.g. “Unmount Blocker”) have been linked to bans. Remove anything you don't recognise.
              </Row>
            )}
            {status?.vortexDetected && (
              <Row ok={false} warn title="Vortex has deployed files here">
                That's fine, but avoid managing the same mods in both apps. Files Vortex put in ~mods show up under My Mods as “not managed” and can be imported.
              </Row>
            )}
          </div>
        </section>

        <section className="flex items-start gap-3 rounded-lg border border-line bg-panel p-4 text-sm text-muted">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-accent" />
          <div>
            Mods are client-side only, and Marvel Rivals doesn't officially support them. Cosmetic mods are widely used, but anything that changes gameplay can get you banned.
            Use <span className="text-fg">Launch Vanilla</span> to park all mods before a session you want clean.
          </div>
        </section>

        {!settings?.nexusApiKey && (
          <section className="rounded-lg border border-line bg-panel p-4 text-sm">
            <div className="font-medium">Using Nexus Mods?</div>
            <div className="mt-1 text-muted">Add your personal API key in Settings to install from Nexus. GameBanana works without one.</div>
            <Button className="mt-3" onClick={() => setPage("settings")}>
              Open Settings
            </Button>
          </section>
        )}
      </div>
      <QuickInstall mod={quick} installed={installed.files} onClose={() => setQuick(null)} />
      <ModDetails mod={detail} onClose={() => setDetail(null)} installedFileIds={installed.files} blurAdult={blurAdult} />
    </div>
  );
}

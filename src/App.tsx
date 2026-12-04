import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { ChoiceModal } from "./components/ChoiceModal";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import type { DownloadEvent } from "./lib/api";
import { api } from "./lib/api";
import { errText, useUi } from "./lib/store";
import { DashboardPage } from "./pages/Dashboard";
import { DownloadsPage } from "./pages/Downloads";
import { LibraryPage } from "./pages/Library";
import { SettingsPage } from "./pages/Settings";
import { StorePage } from "./pages/Store";

export default function App() {
  const qc = useQueryClient();
  const { page, setPage, upsertDownload, toast } = useUi();
  const [choice, setChoice] = useState<DownloadEvent | null>(null);

  const settings = useQuery({ queryKey: ["settings"], queryFn: api.getSettings });
  const status = useQuery({ queryKey: ["status"], queryFn: api.gameStatus });
  const library = useQuery({ queryKey: ["library"], queryFn: api.getLibrary });

  // First run: find the game automatically.
  useEffect(() => {
    if (settings.data && !settings.data.gamePath) {
      api.detectGame().then((p) => {
        if (p) {
          qc.invalidateQueries();
          toast(`Found Marvel Rivals at ${p}`, "ok");
        }
      });
    }
  }, [settings.data?.gamePath]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const drainLinks = async () => {
      const links = await api.takePendingLinks();
      for (const link of links) {
        setPage("downloads");
        api.installFromNexus(link).catch((e) => toast(errText(e), "error"));
      }
    };
    const unsubs = [
      listen<DownloadEvent>("download", (e) => {
        upsertDownload(e.payload);
        if (e.payload.status === "installed") toast(`Installed ${e.payload.name}`, "ok");
        if (e.payload.status === "choose") setChoice(e.payload);
        if (e.payload.status === "error") toast(`${e.payload.name}: ${e.payload.error}`, "error");
      }),
      listen("library-changed", () => qc.invalidateQueries({ queryKey: ["library"] })),
      listen("nxm-pending", drainLinks),
    ];
    drainLinks();
    return () => unsubs.forEach((u) => u.then((f) => f()));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const launch = async (vanilla: boolean) => {
    try {
      await api.launchGame(vanilla);
      qc.invalidateQueries({ queryKey: ["library"] });
      toast(vanilla ? "All mods parked. Launching Marvel Rivals…" : "Profile applied. Launching Marvel Rivals…", "ok");
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  return (
    <div className="flex h-full">
      <Sidebar onLaunch={launch} vanillaMode={!!library.data?.library.vanillaMode} />
      <main className="min-w-0 flex-1">
        {page === "dashboard" && <DashboardPage status={status.data} library={library.data} settings={settings.data} />}
        {page === "store" && <StorePage settings={settings.data} library={library.data} />}
        {page === "library" && <LibraryPage view={library.data} onChoose={setChoice} />}
        {page === "downloads" && <DownloadsPage onChoose={setChoice} />}
        {page === "settings" && <SettingsPage settings={settings.data} />}
      </main>
      <ChoiceModal download={choice} onDone={() => setChoice(null)} />
      <Toasts />
    </div>
  );
}

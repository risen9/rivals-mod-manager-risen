import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getVersion } from "@tauri-apps/api/app";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { Archive, ArchiveRestore, Check, CheckCircle2, Link2, Search, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Badge, Button, PageHeader, Toggle } from "../components/ui";
import type { Settings } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import { ACCENTS, usePrefs } from "../lib/prefs";
import { errText, useUi } from "../lib/store";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-panel">
      <div className="border-b border-line px-4 py-3 text-sm font-semibold">{title}</div>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

export function SettingsPage({ settings }: { settings?: Settings }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);
  useEffect(() => setKey(settings?.nexusApiKey ?? ""), [settings?.nexusApiKey]);
  const { accent, setAccent, sidebarCollapsed, setSidebarCollapsed } = usePrefs();
  const waiting = useUi((s) => Object.values(s.downloads).some((d) => ["queued", "downloading", "extracting", "choose"].includes(d.status)));
  const [storageBusy, setStorageBusy] = useState(false);
  const storage = async (fn: () => Promise<void>) => {
    setStorageBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setStorageBusy(false);
    }
  };
  const backup = () =>
    storage(async () => {
      const stamp = new Date().toISOString().slice(0, 10);
      const dest = await saveDialog({ title: "Save a backup of ~mods", defaultPath: `rivals-mods-backup-${stamp}.zip`, filters: [{ name: "Zip", extensions: ["zip"] }] });
      if (!dest) return;
      const n = await api.backupMods(dest);
      toast(`Backed up ${n} files from ~mods`, "ok");
    });
  const restore = () =>
    storage(async () => {
      const src = await openDialog({ title: "Pick a ~mods backup", filters: [{ name: "Zip", extensions: ["zip"] }] });
      if (!src) return;
      const r = await api.restoreMods(src as string);
      toast(
        `Restored ${r.restored} files${r.skipped ? `, skipped ${r.skipped} already in ~mods` : ""}. Import them from My Mods to manage them.`,
        "ok",
      );
      refresh();
    });
  const nxm = useQuery({ queryKey: ["nxm"], queryFn: api.isNxmHandler });
  const version = useQuery({ queryKey: ["version"], queryFn: getVersion });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["settings"] });
    qc.invalidateQueries({ queryKey: ["status"] });
    qc.invalidateQueries({ queryKey: ["library"] });
  };

  const save = async (patch: Partial<Settings>) => {
    if (!settings) return;
    try {
      await api.updateSettings({ ...settings, ...patch });
      refresh();
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  const pickFolder = async () => {
    const dir = await openDialog({ directory: true, title: "Select your MarvelRivals folder" });
    if (dir) save({ gamePath: dir as string });
  };

  const detect = async () => {
    const found = await api.detectGame();
    if (found) {
      await save({ gamePath: found });
      toast(`Found Marvel Rivals at ${found}`, "ok");
    } else toast("Couldn't find Marvel Rivals automatically. Pick the folder by hand.", "error");
  };

  const validate = async () => {
    setChecking(true);
    try {
      const u = await api.validateApiKey(key);
      toast(`Connected as ${u.name}${u.isPremium ? " (Premium)" : ""}`, "ok");
      refresh();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Settings" />
      <div className="max-w-3xl flex-1 space-y-5 overflow-auto p-6">
        <Section title="Game">
          <div>
            <div className="mb-1 text-sm">Marvel Rivals folder</div>
            <div className="flex gap-2">
              <input readOnly value={settings?.gamePath ?? ""} placeholder="Not set" className="flex-1 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm" />
              <Button onClick={detect}>
                <Search size={14} /> Detect
              </Button>
              <Button onClick={pickFolder}>Browse…</Button>
            </div>
            <div className="mt-1 text-xs text-muted">The folder that contains MarvelGame, e.g. F:\SteamLibrary\steamapps\common\MarvelRivals</div>
          </div>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Enable mods right after installing</div>
              <div className="text-xs text-muted">Turn off to review mods in My Mods before they go live.</div>
            </div>
            <Toggle checked={!!settings?.autoEnable} onChange={(v) => save({ autoEnable: v })} />
          </label>
        </Section>

        <Section title="Nexus Mods">
          <div>
            <div className="mb-1 flex items-center gap-2 text-sm">
              Personal API key
              {settings?.nexusUser && (
                <Badge tone="ok">
                  <CheckCircle2 size={11} /> {settings.nexusUser.name}
                  {settings.nexusUser.isPremium ? " · Premium" : " · Free"}
                </Badge>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="Paste your key"
                className="flex-1 rounded-md border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
              />
              <Button variant="primary" onClick={validate} disabled={!key.trim() || checking}>
                {checking ? "Checking…" : "Save & verify"}
              </Button>
            </div>
            <div className="mt-1 text-xs text-muted">
              Get it at the bottom of{" "}
              <a className="cursor-pointer text-accent underline" onClick={() => openUrl("https://www.nexusmods.com/settings/api-keys")}>
                nexusmods.com/settings/api-keys
              </a>
              . It's stored only on this PC.
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Handle “Mod Manager Download” links</div>
              <div className="text-xs text-muted">
                Makes nxm:// links open in this app. Free Nexus accounts need this to install. This takes the links over from Vortex if it has them.
              </div>
            </div>
            {nxm.data ? (
              <Badge tone="ok">
                <CheckCircle2 size={11} /> Active
              </Badge>
            ) : (
              <Button
                onClick={() =>
                  api
                    .registerNxmHandler()
                    .then(() => {
                      toast("nxm:// links now open in Rivals Mod Manager", "ok");
                      nxm.refetch();
                    })
                    .catch((e) => toast(errText(e), "error"))
                }
              >
                <Link2 size={14} /> Use this app
              </Button>
            )}
          </div>
        </Section>

        <Section title="Store">
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Show adult content</div>
              <div className="text-xs text-muted">Off by default.</div>
            </div>
            <Toggle checked={!!settings?.showAdult} onChange={(v) => save({ showAdult: v })} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className={settings?.showAdult ? "text-sm" : "text-sm text-muted"}>Blur adult thumbnails</div>
              <div className="text-xs text-muted">Turn off to show adult mod images unblurred. Only applies when adult content is shown.</div>
            </div>
            <Toggle checked={settings?.blurAdult !== false} disabled={!settings?.showAdult} onChange={(v) => save({ blurAdult: v })} />
          </label>
        </Section>

        <Section title="Appearance">
          <div>
            <div className="mb-2 text-sm">Accent color</div>
            <div className="flex flex-wrap gap-2">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  title={a.name}
                  onClick={() => setAccent(a.id)}
                  className={clsx("flex h-8 w-8 items-center justify-center rounded-full border-2", accent === a.id ? "border-fg" : "border-transparent")}
                  style={{ background: a.color, color: a.fg }}
                >
                  {accent === a.id && <Check size={15} />}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Compact sidebar</div>
              <div className="text-xs text-muted">Show icons only, for more room in the store.</div>
            </div>
            <Toggle checked={sidebarCollapsed} onChange={setSidebarCollapsed} />
          </label>
        </Section>

        <Section title="Storage">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Back up ~mods</div>
              <div className="text-xs text-muted">
                Saves every file in ~mods to a zip. Restoring adds the files back without overwriting anything; they show up in My Mods to import.
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button onClick={backup} disabled={storageBusy}>
                <Archive size={14} /> Back up
              </Button>
              <Button onClick={restore} disabled={storageBusy}>
                <ArchiveRestore size={14} /> Restore
              </Button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Clear download cache</div>
              <div className="text-xs text-muted">Deletes leftover downloads and unpacked archives. Installed mods aren't touched.</div>
            </div>
            <Button
              disabled={storageBusy || waiting}
              title={waiting ? "Wait for downloads to finish first" : undefined}
              onClick={() =>
                storage(async () => {
                  const freed = await api.clearDownloadCache();
                  toast(freed ? `Freed ${formatBytes(freed)}` : "The cache was already empty", "ok");
                })
              }
            >
              <Trash2 size={14} /> Clear cache
            </Button>
          </div>
        </Section>

        <Section title="About">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm">Rivals Mod Manager {version.data && `v${version.data}`}</div>
              <div className="text-xs text-muted">The app checks for updates when it starts and shows a button in the sidebar when one is ready.</div>
            </div>
            <Button onClick={() => window.dispatchEvent(new Event("check-for-updates"))}>Check for updates</Button>
          </div>
        </Section>

        <div className="text-xs text-muted">Rivals Mod Manager is a fan-made tool, not affiliated with NetEase, Marvel, Nexus Mods or GameBanana.</div>
      </div>
    </div>
  );
}

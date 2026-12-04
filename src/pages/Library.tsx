import { useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AlertTriangle, ArrowUpCircle, ExternalLink, FileUp, FolderOpen, Library as LibraryIcon, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, Empty, Modal, PageHeader, Toggle } from "../components/ui";
import type { DownloadEvent, InstalledMod, LibraryView } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import { providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";

interface Update {
  fileName: string;
  version: string;
}

export function LibraryPage({ view, onChoose }: { view?: LibraryView; onChoose: (d: DownloadEvent) => void }) {
  const qc = useQueryClient();
  const { toast, setPage } = useUi();
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, Update>>({});
  const [checking, setChecking] = useState(false);
  const [profileDialog, setProfileDialog] = useState<null | { mode: "new" | "rename"; name: string; copy: boolean }>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["library"] });

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const lib = view?.library;
  const mods = useMemo(
    () => (lib?.mods ?? []).filter((m) => m.name.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name)),
    [lib, filter],
  );
  const enabledCount = lib?.mods.filter((m) => m.enabled).length ?? 0;

  const installFromFile = async () => {
    const path = await openDialog({ multiple: false, filters: [{ name: "Mod archives or paks", extensions: ["zip", "7z", "rar", "pak"] }] });
    if (!path) return;
    try {
      const staged = await api.stageLocal(path as string);
      const name = (path as string).split(/[\\/]/).pop()!.replace(/\.(zip|7z|rar|pak)$/i, "");
      const meta = { name, author: "", version: "", summary: "Installed from a file", category: "" };
      if (staged.scan.options.length === 1) {
        await api.finalizeInstall(staged.stagingId, [0], meta);
        toast(`Installed ${name}`, "ok");
        refresh();
      } else {
        onChoose({ id: staged.stagingId, provider: "nexus", modId: 0, fileId: 0, name, status: "choose", received: 0, total: 0, staged, meta });
      }
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  const checkUpdates = async () => {
    setChecking(true);
    const found: Record<string, Update> = {};
    for (const m of lib?.mods ?? []) {
      if (!m.source) continue;
      try {
        const d = await providers[m.source.provider].details(m.source.modId);
        const current = d.files.find((f) => f.id === m.source!.fileId);
        // Newest non-archived file with the same name, or the main file if names changed.
        const candidates = d.files.filter((f) => !f.archived && f.id !== m.source!.fileId);
        const newer =
          candidates.find((f) => f.name === current?.name && f.uploadedAt > (current?.uploadedAt ?? 0)) ??
          (current?.archived ? candidates.find((f) => f.primary) : undefined);
        if (newer) found[m.id] = { fileName: newer.name, version: newer.version };
      } catch {
        /* skip mods whose page is gone */
      }
    }
    setUpdates(found);
    setChecking(false);
    const n = Object.keys(found).length;
    toast(n ? `${n} update${n > 1 ? "s" : ""} available` : "Everything is up to date", n ? "info" : "ok");
  };

  const openSource = (m: InstalledMod) => {
    if (!m.source) return;
    openUrl(m.source.provider === "nexus" ? `https://www.nexusmods.com/marvelrivals/mods/${m.source.modId}?tab=files` : `https://gamebanana.com/mods/${m.source.modId}`);
  };

  const saveProfile = async () => {
    if (!profileDialog || !lib) return;
    const name = profileDialog.name.trim();
    if (!name) return;
    await run("profile", async () => {
      if (profileDialog.mode === "new") {
        const p = await api.createProfile(name, profileDialog.copy);
        await api.applyProfile(p.id);
      } else {
        await api.renameProfile(lib.activeProfile, name);
      }
    });
    setProfileDialog(null);
  };

  const activeProfile = lib?.profiles.find((p) => p.id === lib.activeProfile);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="My Mods"
        subtitle={lib ? `${lib.mods.length} installed · ${enabledCount} enabled` : undefined}
        actions={
          <>
            <Button onClick={checkUpdates} disabled={checking || !lib?.mods.some((m) => m.source)}>
              <RefreshCw size={14} className={checking ? "animate-spin" : ""} /> Check for updates
            </Button>
            <Button onClick={() => api.openPath("mods").catch((e) => toast(errText(e), "error"))}>
              <FolderOpen size={14} /> ~mods folder
            </Button>
            <Button variant="primary" onClick={installFromFile}>
              <FileUp size={14} /> Install from file
            </Button>
          </>
        }
      />

      {lib && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-3">
          <span className="text-sm text-muted">Profile</span>
          <select
            value={lib.activeProfile}
            onChange={(e) => run("profile", () => api.applyProfile(e.target.value))}
            disabled={busy === "profile"}
            className="rounded-md border border-line bg-panel px-3 py-1.5 text-sm outline-none"
          >
            {lib.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.enabled.length})
              </option>
            ))}
          </select>
          <Button variant="ghost" onClick={() => setProfileDialog({ mode: "new", name: "", copy: true })}>
            <Plus size={14} /> New
          </Button>
          <Button variant="ghost" onClick={() => setProfileDialog({ mode: "rename", name: activeProfile?.name ?? "", copy: false })}>
            <Pencil size={14} /> Rename
          </Button>
          {lib.profiles.length > 1 && (
            <Button
              variant="ghost"
              onClick={() => {
                const other = lib.profiles.find((p) => p.id !== lib.activeProfile)!;
                if (confirm(`Delete profile “${activeProfile?.name}”? Mods stay installed.`))
                  run("profile", async () => {
                    const doomed = lib.activeProfile;
                    await api.applyProfile(other.id);
                    await api.deleteProfile(doomed);
                  });
              }}
            >
              <Trash2 size={14} /> Delete
            </Button>
          )}
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter installed mods…"
            className="ml-auto w-64 rounded-md border border-line bg-panel px-3 py-1.5 text-sm outline-none focus:border-accent"
          />
        </div>
      )}

      <div className="flex-1 space-y-4 overflow-auto p-6">
        {view && view.unmanaged.length > 0 && (
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle size={15} className="text-accent" /> Files in ~mods this app doesn't manage yet
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {[...new Set(view.unmanaged.map((f) => f.replace(/\.[^.]+$/, "")))].map((stem) => (
                <Button key={stem} className="!py-1 text-xs" onClick={() => run(`import-${stem}`, () => api.importUnmanaged(stem))}>
                  Import {stem}
                </Button>
              ))}
            </div>
          </div>
        )}
        {view && view.conflicts.length > 0 && (
          <div className="rounded-lg border border-danger/40 bg-danger/5 p-3 text-sm">
            <div className="flex items-center gap-2 font-medium text-danger">
              <AlertTriangle size={15} /> Mods that ship the same file can't be enabled together
            </div>
            <ul className="mt-1 text-xs text-muted">
              {view.conflicts.map((c) => (
                <li key={c.file}>
                  {c.file}: {c.mods.join(", ")}
                </li>
              ))}
            </ul>
          </div>
        )}

        {lib && lib.mods.length === 0 && (
          <Empty icon={<LibraryIcon size={40} />} title="No mods yet">
            Browse the <button className="text-accent underline" onClick={() => setPage("store")}>Mods Store</button> or install a downloaded archive with “Install from file”.
          </Empty>
        )}

        <div className="overflow-hidden rounded-lg border border-line">
          {mods.map((m) => (
            <div key={m.id} className="flex items-center gap-4 border-b border-line bg-panel px-4 py-3 last:border-0">
              <Toggle checked={m.enabled} disabled={busy === m.id} onChange={(v) => run(m.id, () => api.setModEnabled(m.id, v))} label={`Enable ${m.name}`} />
              <div className="h-11 w-18 shrink-0 overflow-hidden rounded bg-panel-2">{m.thumbnailUrl && <img src={m.thumbnailUrl} className="h-full w-full object-cover" />}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">{m.name}</span>
                  {m.source && <Badge>{m.source.provider === "nexus" ? "Nexus" : "GameBanana"}</Badge>}
                  {updates[m.id] && (
                    <Badge tone="warn">
                      <ArrowUpCircle size={11} /> Update{updates[m.id].version ? ` v${updates[m.id].version}` : ""}
                    </Badge>
                  )}
                </div>
                <div className="truncate text-xs text-muted">
                  {[m.author && `by ${m.author}`, m.version && `v${m.version}`, formatBytes(m.size), `${m.files.length} files`].filter(Boolean).join(" · ")}
                </div>
              </div>
              {m.source && (
                <Button variant="ghost" onClick={() => openSource(m)} title="Open mod page">
                  <ExternalLink size={15} />
                </Button>
              )}
              <Button
                variant="ghost"
                title="Uninstall"
                disabled={busy === m.id}
                onClick={() => confirm(`Uninstall ${m.name}? Its files are deleted.`) && run(m.id, () => api.uninstallMod(m.id))}
              >
                <Trash2 size={15} />
              </Button>
            </div>
          ))}
        </div>
      </div>

      <Modal open={!!profileDialog} onClose={() => setProfileDialog(null)}>
        {profileDialog && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">{profileDialog.mode === "new" ? "New profile" : "Rename profile"}</h2>
            <input
              autoFocus
              value={profileDialog.name}
              onChange={(e) => setProfileDialog({ ...profileDialog, name: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && saveProfile()}
              placeholder="e.g. Ranked-safe, Funny skins"
              className="w-full rounded-md border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-accent"
            />
            {profileDialog.mode === "new" && (
              <label className="flex items-center gap-2 text-sm text-muted">
                <input type="checkbox" checked={profileDialog.copy} onChange={(e) => setProfileDialog({ ...profileDialog, copy: e.target.checked })} />
                Start with the mods that are enabled now
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setProfileDialog(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={saveProfile} disabled={!profileDialog.name.trim()}>
                Save
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

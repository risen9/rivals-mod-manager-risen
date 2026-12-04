import { useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AlertTriangle, ArrowUpCircle, ChevronRight, Copy, Download, ExternalLink, FileUp, FolderOpen, Library as LibraryIcon, Link2, MoreVertical, Pencil, Plus, PowerOff, RefreshCw, Share2, Trash2 } from "lucide-react";
import clsx from "clsx";
import type React from "react";
import { useMemo, useState } from "react";
import { Badge, Button, Empty, Modal, PageHeader, Toggle } from "../components/ui";
import type { DownloadEvent, InstalledMod, LibraryView } from "../lib/api";
import { api, formatBytes } from "../lib/api";
import { heroesOf } from "../lib/heroes";
import { encodeProfile, importProfile, installFiles, installLocalFile, modPageUrl } from "../lib/install";
import type { ModDetail, ModFile } from "../lib/sources";
import { providers } from "../lib/sources";
import { errText, useUi } from "../lib/store";

interface Update {
  detail: ModDetail;
  file: ModFile;
}

type View = "all" | "enabled" | "disabled";

const sameMod = (a: InstalledMod, b: InstalledMod) =>
  !!a.source?.modId && a.source.provider === b.source?.provider && a.source.modId === b.source.modId;

/** Name of one component: the file's name on the mod page. */
const componentLabel = (m: InstalledMod) => m.source?.fileName || m.name;

export function LibraryPage({ view, onChoose }: { view?: LibraryView; onChoose: (d: DownloadEvent) => void }) {
  const qc = useQueryClient();
  const { toast, setPage } = useUi();
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, Update>>({});
  const [checking, setChecking] = useState(false);
  const [tab, setTab] = useState<View>("all");
  const [menu, setMenu] = useState<string | null>(null);
  const [heroClash, setHeroClash] = useState<null | { mod: InstalledMod; others: InstalledMod[]; heroes: string[] }>(null);
  const [share, setShare] = useState<null | { code: string; skipped: number }>(null);
  const [importing, setImporting] = useState<null | { code: string; busy: boolean }>(null);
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
    () =>
      (lib?.mods ?? [])
        .filter((m) => (tab === "all" ? true : tab === "enabled" ? m.enabled : !m.enabled))
        .filter((m) => m.name.toLowerCase().includes(filter.toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [lib, filter, tab],
  );
  const enabledCount = lib?.mods.filter((m) => m.enabled).length ?? 0;

  const installFromFile = async () => {
    const paths = await openDialog({ multiple: true, filters: [{ name: "Mod archives or paks", extensions: ["zip", "7z", "rar", "pak"] }] });
    for (const p of paths ?? []) await installLocalFile(p, onChoose);
    refresh();
  };

  // Enabling a second mod for the same hero usually means one skin hides the other.
  const toggle = (m: InstalledMod, on: boolean) => {
    if (on) {
      const heroes = heroesOf(m.name, m.category);
      if (heroes.length) {
        const others = (lib?.mods ?? []).filter((o) => o.enabled && o.id !== m.id && !sameMod(o, m) && heroesOf(o.name, o.category).some((h) => heroes.includes(h)));
        if (others.length) {
          setHeroClash({ mod: m, others, heroes: heroes.filter((h) => others.some((o) => heroesOf(o.name, o.category).includes(h))) });
          return;
        }
      }
    }
    run(m.id, () => api.setModEnabled(m.id, on));
  };

  const disableAll = () =>
    run("all", async () => {
      for (const m of lib?.mods.filter((x) => x.enabled) ?? []) await api.setModEnabled(m.id, false);
    });

  const update = async (m: InstalledMod) => {
    const u = updates[m.id];
    if (!u) return;
    const r = await installFiles(u.detail, [u.file], { replaces: m.id });
    if (r.queued || r.browser)
      setUpdates((all) => {
        const next = { ...all };
        delete next[m.id];
        return next;
      });
  };

  const exportProfile = () => {
    if (!lib || !activeProfile) return;
    const mods = lib.mods.filter((m) => activeProfile.enabled.includes(m.id));
    setShare(encodeProfile(activeProfile.name, mods));
  };

  const doImport = async () => {
    if (!importing || !lib) return;
    setImporting({ ...importing, busy: true });
    try {
      const r = await importProfile(importing.code, lib.mods);
      const parts = [`Created profile “${r.name}”`, r.enabled && `${r.enabled} enabled`, r.downloading && `${r.downloading} downloading`].filter(Boolean);
      toast(parts.join(" · "), "ok");
      if (r.problems.length) toast(`Some mods couldn't be added: ${r.problems.join("; ")}`, "error");
      setImporting(null);
      if (r.downloading) setPage("downloads");
    } catch (e) {
      toast(errText(e), "error");
      setImporting({ ...importing, busy: false });
    } finally {
      refresh();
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
        if (newer) found[m.id] = { detail: d, file: newer };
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
    openUrl(modPageUrl(m.source.provider, m.source.modId));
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

  // Components of one mod (several files from the same mod page) sit under one parent row.
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; mods: InstalledMod[] }>();
    for (const m of mods) {
      const key = m.source?.modId ? `${m.source.provider}:${m.source.modId}` : m.id;
      const g = map.get(key);
      if (g) g.mods.push(m);
      else map.set(key, { key, mods: [m] });
    }
    for (const g of map.values()) g.mods.sort((a, b) => componentLabel(a).localeCompare(componentLabel(b)));
    return [...map.values()];
  }, [mods]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpanded = (k: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const setGroup = (key: string, members: InstalledMod[], on: boolean) =>
    run(key, async () => {
      for (const m of members) if (m.enabled !== on) await api.setModEnabled(m.id, on);
    });

  const row = (m: InstalledMod, child: boolean) => (
            <div key={m.id} className={clsx("flex items-center gap-4 border-b border-line px-4 py-3 last:border-0", child ? "bg-panel-2/40 py-2 pl-14" : "bg-panel")}>
              <Toggle checked={m.enabled} disabled={busy === m.id || busy === "all"} onChange={(v) => toggle(m, v)} label={`Enable ${m.name}`} />
              {!child && <div className="h-11 w-18 shrink-0 overflow-hidden rounded bg-panel-2">{m.thumbnailUrl && <img src={m.thumbnailUrl} className="h-full w-full object-cover" />}</div>}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={clsx("truncate text-sm", !child && "font-medium")}>{child ? componentLabel(m) : m.name}</span>
                  {!child && m.source && <Badge>{m.source.provider === "nexus" ? "Nexus" : "GameBanana"}</Badge>}

                </div>
                <div className="truncate text-xs text-muted">
                  {[!child && m.author && `by ${m.author}`, m.version && `v${m.version}`, formatBytes(m.size), `${m.files.length} file${m.files.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
                </div>
              </div>
              {updates[m.id] && (
                <Button variant="primary" className="!py-1 text-xs" onClick={() => update(m)} title={updates[m.id].file.name}>
                  <ArrowUpCircle size={13} /> Update{updates[m.id].file.version ? ` to v${updates[m.id].file.version}` : ""}
                </Button>
              )}
              <div className="relative">
                <Button variant="ghost" onClick={() => setMenu(menu === m.id ? null : m.id)} aria-label="More">
                  <MoreVertical size={15} />
                </Button>
                {menu === m.id && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} />
                    <div className="absolute top-full right-0 z-20 mt-1 w-52 overflow-hidden rounded-md border border-line bg-panel-2 py-1 text-sm shadow-xl" onClick={() => setMenu(null)}>
                      <MenuItem icon={<FolderOpen size={14} />} onClick={() => api.openModFolder(m.id).catch((e) => toast(errText(e), "error"))}>
                        Open files folder
                      </MenuItem>
                      {m.source && (
                        <>
                          <MenuItem icon={<ExternalLink size={14} />} onClick={() => openSource(m)}>
                            Open mod page
                          </MenuItem>
                          <MenuItem
                            icon={<Link2 size={14} />}
                            onClick={() =>
                              navigator.clipboard
                                .writeText(modPageUrl(m.source!.provider, m.source!.modId))
                                .then(() => toast("Link copied", "ok"), () => toast("Couldn't copy the link", "error"))
                            }
                          >
                            Copy link
                          </MenuItem>
                        </>
                      )}
                      <MenuItem
                        danger
                        icon={<Trash2 size={14} />}
                        onClick={() => confirm(`Uninstall ${m.name}? Its files are deleted.`) && run(m.id, () => api.uninstallMod(m.id))}
                      >
                        Uninstall
                      </MenuItem>
                    </div>
                  </>
                )}
              </div>
            </div>
  );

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
          <div className="mx-1 h-5 w-px bg-line" />
          <Button variant="ghost" onClick={exportProfile} title="Get a code friends can import">
            <Share2 size={14} /> Share
          </Button>
          <Button variant="ghost" onClick={() => setImporting({ code: "", busy: false })} title="Create a profile from a share code">
            <Download size={14} /> Import
          </Button>
        </div>
      )}
      {lib && lib.mods.length > 0 && (
        <div className="flex items-center gap-2 px-6 pt-4">
          <div className="flex rounded-lg border border-line bg-panel p-0.5">
            {(["all", "enabled", "disabled"] as View[]).map((v) => {
              const n = v === "all" ? lib.mods.length : lib.mods.filter((m) => (v === "enabled" ? m.enabled : !m.enabled)).length;
              return (
                <button
                  key={v}
                  onClick={() => setTab(v)}
                  className={clsx("rounded-md px-3 py-1 text-sm capitalize", tab === v ? "bg-panel-2 font-medium text-fg" : "text-muted hover:text-fg")}
                >
                  {v} <span className="text-xs text-muted">{n}</span>
                </button>
              );
            })}
          </div>
          <Button variant="ghost" disabled={!enabledCount || busy === "all"} onClick={() => confirm("Disable every mod in this profile?") && disableAll()}>
            <PowerOff size={14} /> Disable all
          </Button>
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
              <AlertTriangle size={15} className="text-accent" /> Files in ~mods this app doesn't manage yet. Import them to toggle them here, or delete them.
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {[...new Set(view.unmanaged.map((f) => f.replace(/\.[^.]+$/, "")))].map((stem) => (
                <div key={stem} className="flex items-center overflow-hidden rounded-md border border-line bg-panel-2 text-xs">
                  <span className="px-2.5 py-1">{stem}</span>
                  <button className="border-l border-line px-2 py-1 text-accent hover:bg-line" onClick={() => run(`import-${stem}`, () => api.importUnmanaged(stem))}>
                    Import
                  </button>
                  <button
                    title="Delete these files"
                    className="border-l border-line px-2 py-1 text-muted hover:bg-danger/10 hover:text-danger"
                    onClick={() =>
                      confirm(`Delete ${stem} from ~mods? Its files are deleted from disk and can't be recovered.`) &&
                      run(`del-${stem}`, () => api.deleteUnmanaged(stem))
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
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
          {groups.map((g) => {
            if (g.mods.length === 1) return row(g.mods[0], false);
            const on = g.mods.filter((m) => m.enabled).length;
            const first = g.mods[0];
            const open = expanded.has(g.key) || !!filter.trim();
            return (
              <div key={g.key} className="border-b border-line last:border-0">
                <div className="flex items-center gap-4 bg-panel px-4 py-3">
                  <Toggle
                    checked={on > 0}
                    disabled={busy === g.key || busy === "all"}
                    onChange={(v) => setGroup(g.key, g.mods, v)}
                    label={`Enable all of ${first.name}`}
                  />
                  <div className="h-11 w-18 shrink-0 overflow-hidden rounded bg-panel-2">{first.thumbnailUrl && <img src={first.thumbnailUrl} className="h-full w-full object-cover" />}</div>
                  <button className="min-w-0 flex-1 text-left" onClick={() => toggleExpanded(g.key)}>
                    <div className="flex items-center gap-2">
                      <ChevronRight size={14} className={clsx("shrink-0 text-muted transition", open && "rotate-90")} />
                      <span className="truncate text-sm font-medium">{first.name}</span>
                      {first.source && <Badge>{first.source.provider === "nexus" ? "Nexus" : "GameBanana"}</Badge>}
                      {g.mods.some((m) => updates[m.id]) && <Badge tone="warn">Update</Badge>}
                    </div>
                    <div className="truncate pl-5 text-xs text-muted">
                      {[first.author && `by ${first.author}`, `${g.mods.length} components, ${on} on`, formatBytes(g.mods.reduce((a, m) => a + m.size, 0))].filter(Boolean).join(" · ")}
                    </div>
                  </button>
                  {first.source && (
                    <Button variant="ghost" onClick={() => openSource(first)} title="Open mod page">
                      <ExternalLink size={15} />
                    </Button>
                  )}
                </div>
                {open && <div className="border-t border-line">{g.mods.map((m) => row(m, true))}</div>}
              </div>
            );
          })}
        </div>
      </div>

      <Modal open={!!heroClash} onClose={() => setHeroClash(null)}>
        {heroClash && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">Another {heroClash.heroes.join(" / ")} mod is on</h2>
            <p className="text-sm text-muted">
              <span className="text-fg">{heroClash.mod.name}</span> and{" "}
              <span className="text-fg">{heroClash.others.map((o) => o.name).join(", ")}</span> look like they change the same hero. Usually only one of them shows in game.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setHeroClash(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  const { mod } = heroClash;
                  setHeroClash(null);
                  run(mod.id, () => api.setModEnabled(mod.id, true));
                }}
              >
                Keep both
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const { mod, others } = heroClash;
                  setHeroClash(null);
                  run(mod.id, async () => {
                    for (const o of others) await api.setModEnabled(o.id, false);
                    await api.setModEnabled(mod.id, true);
                  });
                }}
              >
                Swap
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!share} onClose={() => setShare(null)}>
        {share && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">Share “{activeProfile?.name}”</h2>
            <p className="text-sm text-muted">Send this code to a friend. In My Mods they press Import, paste it, and get the same mods.</p>
            <textarea readOnly value={share.code} onFocus={(e) => e.target.select()} className="h-28 w-full resize-none rounded-md border border-line bg-panel-2 p-2 font-mono text-xs break-all outline-none" />
            {share.skipped > 0 && (
              <p className="text-xs text-muted">
                {share.skipped} mod{share.skipped > 1 ? "s were" : " was"} installed from a file or imported from ~mods, so {share.skipped > 1 ? "they aren't" : "it isn't"} in the code.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setShare(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={() => navigator.clipboard.writeText(share.code).then(() => toast("Profile code copied", "ok"), () => toast("Couldn't copy. Select the text and copy it.", "error"))}
              >
                <Copy size={14} /> Copy code
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!importing} onClose={() => !importing?.busy && setImporting(null)}>
        {importing && (
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">Import a profile</h2>
            <p className="text-sm text-muted">Paste a profile code. The app creates a new profile, turns on the mods you already have, and downloads the rest.</p>
            <textarea
              autoFocus
              value={importing.code}
              onChange={(e) => setImporting({ ...importing, code: e.target.value })}
              placeholder="rmm1:…"
              className="h-28 w-full resize-none rounded-md border border-line bg-panel-2 p-2 font-mono text-xs break-all outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={importing.busy} onClick={() => setImporting(null)}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!importing.code.trim() || importing.busy} onClick={doImport}>
                {importing.busy ? "Importing…" : "Import"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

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

function MenuItem({ icon, children, onClick, danger }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={clsx("flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-line", danger ? "text-danger" : "text-fg")}>
      {icon}
      {children}
    </button>
  );
}

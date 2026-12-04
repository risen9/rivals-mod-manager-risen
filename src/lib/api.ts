// Typed wrappers around the Rust commands in src-tauri/src/lib.rs.
import { invoke } from "@tauri-apps/api/core";

export interface NexusUser {
  name: string;
  isPremium: boolean;
  profileUrl?: string;
}

export interface Settings {
  gamePath?: string | null;
  nexusApiKey: string;
  nexusUser?: NexusUser | null;
  showAdult: boolean;
  blurAdult: boolean;
  autoEnable: boolean;
}

export interface LoaderStatus {
  installed: boolean;
  files: string[];
}

export interface GameStatus {
  gamePath?: string | null;
  valid: boolean;
  modsDirExists: boolean;
  galacta: LoaderStatus;
  asiLoader: LoaderStatus;
  sigBypass: LoaderStatus;
  otherAsi: string[];
  vortexDetected: boolean;
}

export type ProviderId = "nexus" | "gamebanana";

export interface ModSource {
  provider: ProviderId;
  modId: number;
  fileId: number;
  fileName: string;
  fileVersion: string;
}

export interface InstalledMod {
  id: string;
  name: string;
  author: string;
  version: string;
  summary: string;
  thumbnailUrl?: string | null;
  category: string;
  source?: ModSource | null;
  files: string[];
  enabled: boolean;
  size: number;
  installedAt: string;
}

export interface Profile {
  id: string;
  name: string;
  enabled: string[];
}

export interface Library {
  mods: InstalledMod[];
  profiles: Profile[];
  activeProfile: string;
  vanillaMode: boolean;
}

export interface LibraryView {
  library: Library;
  unmanaged: string[];
  conflicts: { file: string; mods: string[] }[];
}

export interface PakOption {
  label: string;
  files: string[];
  size: number;
}

export interface Staged {
  stagingId: string;
  scan: { options: PakOption[]; ignored: string[] };
}

export interface InstallMeta {
  name: string;
  author: string;
  version: string;
  summary: string;
  thumbnailUrl?: string | null;
  category: string;
  source?: ModSource | null;
}

export interface NxmLink {
  game: string;
  modId: number;
  fileId: number;
  key?: string | null;
  expires?: number | null;
}

export interface DownloadEvent {
  id: string;
  provider: ProviderId;
  modId: number;
  fileId: number;
  name: string;
  /** The file (component or variant) being downloaded; empty for local installs. */
  fileName?: string;
  thumbnailUrl?: string | null;
  /** "browser" is client-only: a free Nexus download waiting for the user's click on the site. */
  status: "browser" | "queued" | "downloading" | "extracting" | "choose" | "installed" | "error";
  received: number;
  total: number;
  error?: string | null;
  staged?: Staged | null;
  meta?: InstallMeta | null;
}

export const api = {
  getSettings: () => invoke<Settings>("get_settings"),
  updateSettings: (settings: Settings) => invoke<Settings>("update_settings", { settings }),
  detectGame: () => invoke<string | null>("detect_game"),
  gameStatus: () => invoke<GameStatus>("game_status"),
  openPath: (which: "mods" | "paks" | "win64" | "game") => invoke<void>("open_path", { which }),
  launchGame: (vanilla: boolean) => invoke<void>("launch_game", { vanilla }),

  getLibrary: () => invoke<LibraryView>("get_library"),
  setModEnabled: (id: string, enabled: boolean) => invoke<void>("set_mod_enabled", { id, enabled }),
  uninstallMod: (id: string) => invoke<void>("uninstall_mod", { id }),
  importUnmanaged: (stem: string) => invoke<InstalledMod>("import_unmanaged", { stem }),
  deleteUnmanaged: (stem: string) => invoke<number>("delete_unmanaged", { stem }),
  openModFolder: (id: string) => invoke<void>("open_mod_folder", { id }),
  backupMods: (dest: string) => invoke<number>("backup_mods", { dest }),
  restoreMods: (src: string) => invoke<{ restored: number; skipped: number }>("restore_mods", { src }),
  clearDownloadCache: () => invoke<number>("clear_download_cache"),
  applyProfile: (id: string) => invoke<void>("apply_profile", { id }),
  createProfile: (name: string, copyCurrent: boolean) => invoke<Profile>("create_profile", { name, copyCurrent }),
  renameProfile: (id: string, name: string) => invoke<void>("rename_profile", { id, name }),
  deleteProfile: (id: string) => invoke<void>("delete_profile", { id }),

  stageLocal: (path: string) => invoke<Staged>("stage_local", { path }),
  finalizeInstall: (stagingId: string, choices: number[], meta: InstallMeta) =>
    invoke<InstalledMod>("finalize_install", { stagingId, choices, meta }),
  cancelInstall: (stagingId: string) => invoke<void>("cancel_install", { stagingId }),
  installFromNexus: (link: NxmLink) => invoke<void>("install_from_nexus", { link }),
  installFromGamebanana: (modId: number, fileId: number, meta: InstallMeta) =>
    invoke<void>("install_from_gamebanana", { modId, fileId, meta }),

  nexusGraphql: <T = unknown>(query: string, variables: Record<string, unknown>) =>
    invoke<T>("nexus_graphql", { query, variables }),
  gamebananaGet: <T = unknown>(path: string, query: Record<string, string | number | boolean>) =>
    invoke<T>("gamebanana_get", { path, query: Object.entries(query).map(([k, v]) => [k, String(v)]) }),
  validateApiKey: (key: string) => invoke<NexusUser>("validate_api_key", { key }),
  takePendingLinks: () => invoke<NxmLink[]>("take_pending_links"),
  registerNxmHandler: () => invoke<void>("register_nxm_handler"),
  isNxmHandler: () => invoke<boolean>("is_nxm_handler"),
};

export function formatBytes(n: number): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
  if (s < 86400 * 365) return `${Math.round(s / (86400 * 30))}mo ago`;
  return `${Math.round(s / (86400 * 365))}y ago`;
}

import clsx from "clsx";
import { Download, Gamepad2, LayoutDashboard, Library, Play, Settings, ShieldOff, Store } from "lucide-react";
import type { ReactNode } from "react";
import type { Page } from "../lib/store";
import { useUi } from "../lib/store";
import { UpdateBanner } from "./UpdateBanner";

function Item({ page, icon, label, badge }: { page: Page; icon: ReactNode; label: string; badge?: number }) {
  const { page: current, setPage } = useUi();
  return (
    <button
      onClick={() => setPage(page)}
      className={clsx(
        "flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm transition",
        current === page ? "bg-panel-2 text-fg" : "text-muted hover:bg-panel-2/60 hover:text-fg",
      )}
    >
      <span className={clsx(current === page && "text-accent")}>{icon}</span>
      <span className="flex-1 text-left">{label}</span>
      {!!badge && <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-accent-fg">{badge}</span>}
    </button>
  );
}

export function Sidebar({ onLaunch, vanillaMode }: { onLaunch: (vanilla: boolean) => void; vanillaMode: boolean }) {
  const downloads = useUi((s) => s.downloads);
  const active = Object.values(downloads).filter((d) => ["queued", "downloading", "extracting", "choose"].includes(d.status)).length;
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent text-accent-fg">
          <Gamepad2 size={18} />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold">Rivals Mod</div>
          <div className="text-xs text-muted">Manager</div>
        </div>
      </div>
      <nav className="flex flex-1 flex-col gap-4 px-2">
        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">General</div>
          <Item page="dashboard" icon={<LayoutDashboard size={17} />} label="Dashboard" />
          <Item page="downloads" icon={<Download size={17} />} label="Downloads" badge={active} />
        </div>
        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">Mods</div>
          <Item page="library" icon={<Library size={17} />} label="My Mods" />
          <Item page="store" icon={<Store size={17} />} label="Mods Store" />
        </div>
        <div className="mt-auto space-y-0.5 pb-2">
          <Item page="settings" icon={<Settings size={17} />} label="Settings" />
        </div>
      </nav>
      <UpdateBanner />
      <div className="space-y-2 border-t border-line p-3">
        <button
          onClick={() => onLaunch(false)}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-3 py-2.5 text-sm font-semibold text-accent-fg hover:brightness-110"
        >
          <Play size={16} fill="currentColor" /> Launch Modded
        </button>
        <button
          onClick={() => onLaunch(true)}
          className="flex w-full items-center justify-center gap-2 rounded-md border border-line px-3 py-2 text-sm text-muted hover:bg-panel-2 hover:text-fg"
        >
          <ShieldOff size={15} /> Launch Vanilla
        </button>
        {vanillaMode && <div className="text-center text-[11px] text-muted">Mods are parked (vanilla mode)</div>}
      </div>
    </aside>
  );
}

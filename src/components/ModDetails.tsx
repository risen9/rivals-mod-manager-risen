import { useQuery } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, ExternalLink, Heart, Archive } from "lucide-react";
import type { MouseEvent } from "react";
import { useState } from "react";
import { formatBytes, formatCount, timeAgo } from "../lib/api";
import { providers } from "../lib/sources";
import type { ModFile, ModSummary } from "../lib/sources";
import { errText, useUi } from "../lib/store";
import { Badge, Button, Modal, Spinner } from "./ui";

export function ModDetails({
  mod,
  onClose,
  installedFileIds,
  blurAdult,
}: {
  mod: ModSummary | null;
  onClose: () => void;
  installedFileIds: Set<string>;
  blurAdult: boolean;
}) {
  const provider = mod ? providers[mod.source] : null;
  const q = useQuery({
    queryKey: ["details", mod?.source, mod?.id],
    queryFn: () => provider!.details(mod!.id),
    enabled: !!mod,
  });
  const [showOld, setShowOld] = useState(false);
  const [imgIdx, setImgIdx] = useState(0);
  const { toast, setPage } = useUi();
  if (!mod || !provider) return null;
  const d = q.data;

  const install = async (f: ModFile) => {
    try {
      const r = await provider.install(d!, f);
      if (r === "browser") {
        toast("Nexus opened in your browser. Click “Slow download” there and the app will install it automatically.", "info");
      } else {
        toast(`Downloading ${f.name}…`, "info");
        setPage("downloads");
        onClose();
      }
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  // Links in descriptions open in the real browser, never inside the app.
  const onDescClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (a) {
      e.preventDefault();
      const href = a.getAttribute("href");
      if (href && /^https?:/.test(href)) openUrl(href);
    }
  };

  const files = d?.files.filter((f) => showOld || !f.archived) ?? [];
  const images = d?.images.length ? d.images : mod.thumbnail ? [mod.thumbnail] : [];

  return (
    <Modal open onClose={onClose} wide>
      <div className="flex max-h-[85vh] flex-col">
        <div className="relative h-56 shrink-0 bg-panel-2">
          {images[imgIdx] && <img src={images[imgIdx]} className={`h-full w-full object-cover ${mod.adult && blurAdult ? "blur-xl" : ""}`} />}
          <div className="absolute inset-0 bg-gradient-to-t from-panel via-panel/40 to-transparent" />
          <div className="absolute right-5 bottom-3 left-5">
            <div className="flex items-center gap-2">
              <Badge>{provider.name}</Badge>
              {mod.category && <Badge>{mod.category}</Badge>}
              {mod.adult && <Badge tone="danger">18+</Badge>}
            </div>
            <h2 className="mt-1 text-2xl font-semibold">{mod.name}</h2>
            <div className="text-sm text-muted">
              by {mod.author} · updated {timeAgo(mod.updatedAt)} · <Heart size={12} className="inline" /> {formatCount(mod.likes)}
              {mod.downloads != null && <> · <Download size={12} className="inline" /> {formatCount(mod.downloads)}</>}
            </div>
          </div>
          {images.length > 1 && (
            <div className="absolute top-3 left-3 flex gap-1">
              {images.slice(0, 12).map((_, i) => (
                <button key={i} onClick={() => setImgIdx(i)} className={`h-1.5 w-5 rounded-full ${i === imgIdx ? "bg-accent" : "bg-white/40"}`} />
              ))}
            </div>
          )}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[1fr_340px] gap-0">
          <div className="selectable mod-description overflow-auto p-5 text-sm" onClick={onDescClick}>
            {q.isLoading && <Spinner />}
            {q.error && <div className="text-danger">{errText(q.error)}</div>}
            {d && <div dangerouslySetInnerHTML={{ __html: d.descriptionHtml || "<p>No description.</p>" }} />}
          </div>
          <div className="flex min-h-0 flex-col border-l border-line">
            <div className="flex items-center justify-between px-4 pt-4 pb-2">
              <div className="text-sm font-semibold">Files</div>
              <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => openUrl(mod.url)}>
                <ExternalLink size={13} /> Open page
              </Button>
            </div>
            <div className="flex-1 space-y-2 overflow-auto px-4 pb-4">
              {files.map((f) => {
                const installed = installedFileIds.has(`${mod.source}:${mod.id}:${f.id}`);
                return (
                  <div key={f.id} className="rounded-md border border-line bg-panel-2 p-3">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm leading-snug font-medium break-words">{f.name}</div>
                        <div className="mt-0.5 text-xs text-muted">
                          {f.version && <>v{f.version} · </>}
                          {formatBytes(f.size)} · {timeAgo(f.uploadedAt)}
                        </div>
                      </div>
                      {f.primary && !f.archived && <Badge tone="warn">Main</Badge>}
                      {f.archived && (
                        <Badge>
                          <Archive size={10} /> Old
                        </Badge>
                      )}
                    </div>
                    {f.description && <div className="mt-1.5 line-clamp-3 text-xs text-muted">{f.description.replace(/<[^>]+>/g, " ")}</div>}
                    <Button variant={installed ? "secondary" : "primary"} className="mt-2 w-full" onClick={() => install(f)}>
                      <Download size={14} /> {installed ? "Reinstall" : "Install"}
                    </Button>
                  </div>
                );
              })}
              {d && d.files.some((f) => f.archived) && (
                <button className="w-full text-center text-xs text-muted hover:text-fg" onClick={() => setShowOld(!showOld)}>
                  {showOld ? "Hide old versions" : `Show ${d.files.filter((f) => f.archived).length} old versions`}
                </button>
              )}
              {d && !d.files.length && <div className="text-sm text-muted">No downloadable files.</div>}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

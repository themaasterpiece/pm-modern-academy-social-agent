import { useState } from "react";
import { useApi } from "../lib/hooks";
import { qs } from "../lib/api";
import { ORIGIN_LABEL } from "../lib/labels";
import { Modal, Loading, Empty } from "./ui";

export function MediaPicker({ open, onClose, onPick, kind = "image" }: { open: boolean; onClose: () => void; onPick: (m: any) => void; kind?: string }) {
  const [origin, setOrigin] = useState("");
  const q = useApi<any>(open ? `/api/media${qs({ kind, origin, take: 60 })}` : null);
  return (
    <Modal open={open} onClose={onClose} title="Choose from the media library" wide>
      <select className="input mb-3 max-w-xs" value={origin} onChange={(e) => setOrigin(e.target.value)}>
        <option value="">All sources</option>{Object.entries(ORIGIN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {!q.data ? <Loading /> : !q.data.items.length ? <Empty>No media yet.</Empty> : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {q.data.items.map((m: any) => (
            <button key={m.id} disabled={!m.approvedForUse} onClick={() => { onPick(m); onClose(); }} className="group relative overflow-hidden rounded-lg border border-slate-200 disabled:cursor-not-allowed disabled:opacity-40" title={m.approvedForUse ? m.title : "Needs documented consent before use"}>
              {m.kind === "video" ? <video src={m.url} className="aspect-square w-full object-cover" muted /> : <img src={m.url} alt={m.title ?? ""} className="aspect-square w-full object-cover" />}
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[10px] text-white">{ORIGIN_LABEL[m.origin]}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

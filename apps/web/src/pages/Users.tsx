import { useState } from "react";
import { Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAction, useApi } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { fmtIst } from "../lib/format";
import { PageHeader, Card, Loading, Badge, Modal, Field, Toggle } from "../components/ui";

const ROLES: Record<string, string> = { OWNER: "Full control, including other owners", ADMIN: "Everything except managing owners", EDITOR: "Create and edit content, upload media, stop publishing. Cannot approve or change settings.", VIEWER: "Read-only", UPLOADER: "Staff photo uploader: can only use the phone upload page (/upload). Uploads wait for review." };

export function Users() {
  const { can, me } = useAuth();
  const q = useApi<any[]>(can("users:manage") ? "/api/users" : null);
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ email: "", name: "", role: "EDITOR", password: "" });
  const [pw, setPw] = useState({ current: "", next: "" });
  const { busy, run } = useAction();
  return (
    <div className="space-y-5">
      <PageHeader title="User Management" subtitle="Who can use the dashboard and what they can do." actions={can("users:manage") && <button className="btn-primary" onClick={() => setAdd(true)}><Plus className="size-4" /> Add user</button>} />
      {can("users:manage") && <Card pad={false}>{!q.data ? <Loading /> : (
        <table className="table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last sign-in (IST)</th><th>Active</th></tr></thead>
          <tbody>{q.data.map((u) => (
            <tr key={u.id}><td className="font-medium">{u.name}</td><td>{u.email}</td>
              <td><select className="input w-32 py-1" value={u.role} disabled={u.id === me?.user.id} onChange={(e) => run(async () => { await api.patch(`/api/users/${u.id}`, { role: e.target.value }); q.reload(); }, "Role updated")}>{Object.keys(ROLES).map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}</select></td>
              <td>{fmtIst(u.lastLoginAt)}</td>
              <td><Toggle checked={u.active} disabled={u.id === me?.user.id} onChange={(v) => run(async () => { await api.patch(`/api/users/${u.id}`, { active: v }); q.reload(); }, v ? "User activated" : "User deactivated and signed out")} /></td></tr>
          ))}</tbody></table>
      )}</Card>}
      <Card title="Roles"><ul className="space-y-1 text-sm">{Object.entries(ROLES).map(([r, d]) => <li key={r}><Badge className="mr-2 bg-slate-100">{r.toLowerCase()}</Badge>{d}</li>)}</ul></Card>
      <Card title="Change my password">
        <div className="grid max-w-xl gap-3 sm:grid-cols-2">
          <Field label="Current password"><input type="password" autoComplete="current-password" className="input" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password" hint="At least 12 characters"><input type="password" autoComplete="new-password" className="input" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
        </div>
        <button className="btn-primary mt-3" disabled={busy || !pw.current || !pw.next} onClick={() => run(async () => { await api.post("/api/auth/password", { currentPassword: pw.current, newPassword: pw.next }); setPw({ current: "", next: "" }); }, "Password changed")}>Change password</button>
      </Card>
      <Modal open={add} onClose={() => setAdd(false)} title="Add user"
        footer={<><button className="btn-secondary" onClick={() => setAdd(false)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={() => run(async () => { await api.post("/api/users", f); setAdd(false); setF({ email: "", name: "", role: "EDITOR", password: "" }); q.reload(); }, "User added")}>Add</button></>}>
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Email"><input type="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Role"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.keys(ROLES).map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}</select></Field>
          <Field label="Temporary password" hint="Share it privately; they should change it after signing in."><input type="password" autoComplete="new-password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

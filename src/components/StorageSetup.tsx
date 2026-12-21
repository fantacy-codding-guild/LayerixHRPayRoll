"use client";
import { FormEvent, ReactNode, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/client";
import { Badge, Btn, Card, Check, Input, Msg, PageHeader } from "@/components/ui";
import { useApi, useSubmit, type Any } from "@/components/hooks";

type P = "layerix" | "m365" | "webdav" | "s3";

const OPTIONS: { id: P; title: string; blurb: string; tag?: string }[] = [
  { id: "layerix", title: "Layerix storage", blurb: "No setup. We keep the files for you. Charged by storage used.", tag: "Easiest" },
  { id: "m365", title: "Microsoft 365 (SharePoint)", blurb: "Files stay in a SharePoint site in your own Microsoft 365.", tag: "Your cloud" },
  { id: "webdav", title: "NAS: Synology, QNAP, Nextcloud", blurb: "Files stay on your own NAS, reached over HTTPS.", tag: "Your hardware" },
  { id: "s3", title: "S3-compatible bucket", blurb: "AWS S3, Cloudflare R2, Wasabi, MinIO or Synology C2, in your account.", tag: "Your cloud" },
];

const size = (b = 0) => (b > 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : b > 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-800">{children}</code>;
const Note = ({ tone = "slate", children }: { tone?: "slate" | "amber"; children: ReactNode }) => (
  <div className={`mt-4 rounded-lg border p-3 text-xs leading-relaxed ${tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-50 text-slate-600"}`}>{children}</div>
);
const TICK = "layerix-storage-tick";
const subscribe = (f: () => void) => { window.addEventListener(TICK, f); window.addEventListener("storage", f); return () => { window.removeEventListener(TICK, f); window.removeEventListener("storage", f); }; };

/** Guide steps you can tick off as you go (remembered in this browser only). */
function Steps({ items, id = "guide" }: { items: ReactNode[]; id?: string }) {
  const key = `layerix-storage-${id}`;
  const raw = useSyncExternalStore(subscribe, () => { try { return localStorage.getItem(key) ?? "[]"; } catch { return "[]"; } }, () => "[]");
  let done: number[] = [];
  try { done = JSON.parse(raw); } catch {}
  const toggle = (i: number) => {
    const n = done.includes(i) ? done.filter((x) => x !== i) : [...done, i];
    try { localStorage.setItem(key, JSON.stringify(n)); } catch {}
    window.dispatchEvent(new Event(TICK));
  };
  return (
    <>
      <p className="mb-3 text-xs text-slate-500">{done.length} of {items.length} steps ticked. Tick each one as you finish it.</p>
      <ol className="space-y-3">
        {items.map((x, i) => (
          <li key={i} className={`flex gap-3 rounded-lg p-2 text-sm leading-relaxed transition ${done.includes(i) ? "bg-accent-50/60 text-slate-500" : "text-slate-700"}`}>
            <button type="button" onClick={() => toggle(i)} aria-label={`Step ${i + 1} done`}
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition ${done.includes(i) ? "bg-accent-600 text-white" : "bg-brand-50 text-brand-700 hover:bg-brand-100"}`}>
              {done.includes(i) ? "✓" : i + 1}
            </button>
            <div>{x}</div>
          </li>
        ))}
      </ol>
    </>
  );
}

/** Where you are in the setup: choose, prepare, connect, test, in use. */
function Progress({ at }: { at: number }) {
  const steps = ["Choose where", "Prepare it (guide)", "Enter the details", "Test the connection", "In use"];
  return (
    <ol className="mb-6 grid grid-cols-5 gap-2">
      {steps.map((l, i) => (
        <li key={l} className="text-center">
          <div className={`h-1.5 rounded-full transition-all duration-500 ${i <= at ? "bg-brand-600" : "bg-slate-200"}`} />
          <p className={`mt-1.5 text-[11px] font-medium ${i === at ? "text-brand-800" : i < at ? "text-slate-500" : "text-slate-400"}`}>{i + 1}. {l}</p>
        </li>
      ))}
    </ol>
  );
}

/** What the folders look like in SharePoint / the NAS / the bucket. */
function Layout({ p, root }: { p: P; root: string }) {
  if (p === "layerix") return null;
  return (
    <Card className="mt-6" title="What you will see in your storage" subtitle="Layerix files everything into one folder per company, so HR can also browse it directly.">
      <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 font-mono text-[12px] leading-relaxed text-slate-100">{`${root}/
└── <company id>/
    ├── employees/
    │   ├── E001/
    │   │   ├── pan/          PAN card
    │   │   ├── aadhaar/      masked Aadhaar
    │   │   ├── education/    certificates
    │   │   └── offer/        offer letter …
    │   └── E002/ …
    └── 2026/12/              expense receipts, by month`}</pre>
      <p className="mt-3 text-xs text-slate-500">Files get random names (no personal data in file names). Open them through Layerix to keep the access log complete; don&apos;t rename or move them in {p === "m365" ? "SharePoint" : p === "webdav" ? "the NAS" : "the bucket"}, or Layerix can no longer find them.</p>
    </Card>
  );
}

function Guide({ p }: { p: P }) {
  if (p === "layerix") return (
    <>
      <p className="text-sm text-slate-700">Nothing to set up. Receipts and documents are kept by Layerix, encrypted in transit, and only people allowed to see a file can open it.</p>
      <Note>Billing: Layerix storage is charged by the amount stored each month. The usage on this page is what billing will count. Prefer to keep documents yourself? Choose one of the other options at any time.</Note>
    </>
  );
  if (p === "m365") return (
    <>
      <Steps id="m365" items={[
        <>In SharePoint, create a site for HR records, for example <b>HR Records</b>. Keep its members to HR only. Copy its address, like <Code>https://yourcompany.sharepoint.com/sites/HRRecords</Code>.</>,
        <>Open the <b>Microsoft Entra admin centre</b> (entra.microsoft.com), then <b>Applications, App registrations, New registration</b>. Name: <b>Layerix Payroll storage</b>. Account type: <i>this organisational directory only</i>. From its Overview page, copy the <b>Application (client) ID</b> and the <b>Directory (tenant) ID</b>.</>,
        <><b>Certificates &amp; secrets, New client secret</b>, 24 months. Copy the <b>Value</b> (not the Secret ID): it is shown only once. Note the expiry date and paste a new secret here before then.</>,
        <><b>API permissions, Add a permission, Microsoft Graph, Application permissions</b>: tick <Code>Sites.Selected</Code>, add it, then press <b>Grant admin consent</b>. This permission opens no site on its own.</>,
        <>Allow the app into <b>this one site only</b> (a SharePoint administrator does this once), with PnP PowerShell: <Code>Grant-PnPAzureADAppSitePermission -AppId &lt;client ID&gt; -DisplayName &quot;Layerix Payroll storage&quot; -Site &lt;site address&gt; -Permissions Write</Code>. In newer PnP versions the command is <Code>Grant-PnPEntraIDAppSitePermission</Code>.</>,
        <>Fill in the form and press <b>Test connection</b>. Layerix writes, reads and deletes a small test file in the folder you name.</>,
      ]} />
      <Note tone="amber"><b>Why not OneDrive?</b> A OneDrive belongs to one person and is deleted some time after they leave. A SharePoint site belongs to the company, so records survive staff changes. OneDrive addresses are refused on purpose.</Note>
      <Note><b>Keep records for 8 years:</b> if your Microsoft 365 plan includes retention policies (Microsoft Purview), apply one to this site. Layerix itself never deletes a submitted receipt.</Note>
    </>
  );
  if (p === "webdav") return (
    <>
      <p className="mb-3 text-sm font-medium text-slate-800">Synology (DSM 7)</p>
      <Steps id="webdav" items={[
        <><b>Package Centre</b>: install <b>WebDAV Server</b>. Open it, tick <b>Enable HTTPS</b> (port 5006) and leave HTTP off.</>,
        <><b>Control Panel, Shared Folder, Create</b>: <Code>LayerixHR</Code>.</>,
        <><b>Control Panel, User, Create</b>: <Code>layerix-app</Code> with a long random password. Give it Read/Write on <Code>LayerixHR</Code> only (No access everywhere else), and under Applications allow only WebDAV.</>,
        <>Give the NAS a public HTTPS name: <b>Control Panel, External Access, DDNS</b> (for example <Code>yourcompany.synology.me</Code>), then <b>Security, Certificate, Add, Let&apos;s Encrypt</b> for that name.</>,
        <>On your router, forward TCP port <b>5006</b> to the NAS. In <b>Control Panel, Security, Firewall</b>, allow port 5006 only from the Layerix server&apos;s IP address (ask us for it).</>,
        <>Address: <Code>https://yourcompany.synology.me:5006/LayerixHR</Code>, user <Code>layerix-app</Code> and its password. Press <b>Test connection</b>.</>,
      ]} />
      <p className="mb-2 mt-5 text-sm font-medium text-slate-800">QNAP or Nextcloud</p>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
        <li>QNAP: <b>Control Panel, Network &amp; File Services, Win/Mac/NFS/WebDAV</b>, enable WebDAV (HTTPS). Address: <Code>https://&lt;your name&gt;:8081/&lt;share&gt;</Code>.</li>
        <li>Nextcloud: <Code>https://cloud.yourcompany.com/remote.php/dav/files/&lt;user&gt;/LayerixHR</Code>, with an <b>app password</b> (Settings, Security).</li>
      </ul>
      <Note tone="amber"><b>NAS only on the office network?</b> Layerix&apos;s cloud server can&apos;t reach it: QuickConnect and LAN addresses don&apos;t work here. Do steps 4 and 5, or run Layerix inside your office (self-hosted). <b>Back the NAS up</b> (Hyper Backup or Snapshot Replication): if the NAS fails without a backup, the bills are gone.</Note>
    </>
  );
  return (
    <>
      <Steps id="s3" items={[
        <>Create a <b>private</b> bucket (block all public access), for example <Code>layerix-hr-files</Code>.</>,
        <>Create an access key that can reach only this bucket, with just <Code>PutObject</Code>, <Code>GetObject</Code> and <Code>DeleteObject</Code> on <Code>bucket/*</Code>.</>,
        <>Endpoint and region:
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            <li>AWS: <Code>https://s3.ap-south-1.amazonaws.com</Code>, region <Code>ap-south-1</Code> (Mumbai)</li>
            <li>Cloudflare R2: <Code>https://&lt;account id&gt;.r2.cloudflarestorage.com</Code>, region <Code>auto</Code>, token with Object Read &amp; Write on this bucket only</li>
            <li>Wasabi, MinIO, Synology C2 Object: the S3 endpoint from their console</li>
          </ul>
        </>,
        <>Turn on <b>versioning</b> or <b>object lock</b> if offered, so files can&apos;t be lost by mistake. Then press <b>Test connection</b>.</>,
      ]} />
    </>
  );
}

const EMPTY = { tenant: "", clientId: "", siteUrl: "", folder: "Layerix", url: "", user: "", endpoint: "", region: "auto", bucket: "", accessKey: "", pathStyle: true };

export default function StorageSetup() {
  const { data: d, err: loadErr, reload } = useApi<Any>("/api/file-storage");
  const [pick, setPick] = useState<P | null>(null);
  const [f, setF] = useState<Any>(null);
  const [secret, setSecret] = useState("");
  const [msg, setMsg] = useState({ err: "", ok: "" });
  const [tested, setTested] = useState("");
  const { run, busy } = useSubmit();

  if (!d) return <><PageHeader title="Document storage" /><Msg err={loadErr} /></>;
  const p: P = pick ?? d.provider;
  const form = f ?? { ...EMPTY, ...Object.fromEntries(Object.entries(d.settings ?? {}).filter(([, v]) => v !== undefined && v !== null)) };
  const set = (k: string, v: unknown) => { setF({ ...form, [k]: v }); setTested(""); };
  const keepSecret = d.hasSecret && p === d.provider;
  const settings = () => p === "m365" ? { tenant: form.tenant, clientId: form.clientId, siteUrl: form.siteUrl, folder: form.folder } : p === "webdav" ? { url: form.url, user: form.user } : p === "s3" ? { endpoint: form.endpoint, region: form.region, bucket: form.bucket, accessKey: form.accessKey, pathStyle: !!form.pathStyle } : {};
  const payload = () => ({ provider: p, settings: settings(), ...(secret ? { secret } : {}) });

  const test = (e?: FormEvent) => { e?.preventDefault(); return run(async () => {
    setMsg({ err: "", ok: "" });
    try { const j = await api<Any>("/api/file-storage/test", "POST", payload()); setTested(p); setMsg({ err: "", ok: `Connection works${j.site ? ` (site "${j.site}")` : ""}: a test file was written, read back and deleted in ${j.ms} ms.` }); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  }); };
  const save = () => run(async () => {
    setMsg({ err: "", ok: "" });
    try {
      const j = await api<Any>("/api/file-storage", "PUT", payload()); setSecret(""); setPick(null); setF(null); setTested("");
      setMsg({ err: "", ok: j.pending ? "Sent to HR for approval. Nothing changes until an HR admin approves it." : `New documents now go to ${OPTIONS.find((o) => o.id === p)!.title}. Files saved earlier stay where they are and still open.` }); reload();
    } catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });
  const decide = (approve: boolean) => run(async () => {
    setMsg({ err: "", ok: "" });
    try { await api("/api/file-storage/pending", "POST", { approve, id: d?.pending?.id }); setMsg({ err: "", ok: approve ? "Approved: new documents now go there." : "Proposal rejected. Storage is unchanged." }); reload(); }
    catch (x) { setMsg({ err: (x as Error).message, ok: "" }); }
  });

  const current = OPTIONS.find((o) => o.id === d.provider)!;
  const filled = p === "m365" ? form.tenant && form.clientId && form.siteUrl && (secret || keepSecret) : p === "webdav" ? form.url && form.user && (secret || keepSecret) : p === "s3" ? form.endpoint && form.bucket && form.accessKey && (secret || keepSecret) : true;
  const stage = p === d.provider && !pick ? 4 : tested === p ? 3 : filled ? 2 : pick ? 1 : 0;
  const root = p === "m365" ? `${form.siteUrl ? form.siteUrl.replace(/^https:\/\//, "") : "SharePoint site"} › Documents › ${form.folder || "Layerix"}` : p === "webdav" ? form.url || "https://your-nas:5006/LayerixHR" : `${form.bucket || "your-bucket"}`;
  const layerixUse = d.usage?.layerix;
  return (
    <>
      <PageHeader title="Document storage" subtitle="Choose where receipts and employee documents are kept. They can stay in your own Microsoft 365, NAS or cloud bucket." />
      <Msg err={msg.err} ok={msg.ok} />
      {d.pending && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-gold-300 bg-gold-50 px-4 py-3 text-sm text-slate-800 animate-fade">
          <span className="flex-1"><b>Waiting for HR approval:</b> {d.pending.where}, proposed by {d.pending.bn} on {new Date(d.pending.at).toLocaleDateString("en-IN")}. Documents keep going to the current storage until it is approved.</span>
          {d.canApprove && <><Btn disabled={busy} onClick={() => decide(true)}>Approve</Btn><Btn variant="sec" disabled={busy} onClick={() => decide(false)}>Reject</Btn></>}
        </div>
      )}
      <Progress at={stage} />

      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">In use now</p>
            <p className="mt-1 text-base font-semibold text-slate-900">{current.title} {d.provider !== "layerix" && <Badge tone="green">Connected</Badge>}</p>
            {d.since && <p className="text-xs text-slate-500">Set by {d.by} on {new Date(d.since).toLocaleDateString("en-IN")}{d.settings?.siteName ? `, site "${d.settings.siteName}"` : ""}</p>}
          </div>
          <div className="ml-auto flex flex-wrap gap-6 text-sm">
            {Object.entries(d.usage ?? {}).map(([k, v]: [string, Any]) => (
              <div key={k}><p className="text-xs text-slate-500">{OPTIONS.find((o) => o.id === k)?.title ?? k}</p><p className="font-semibold text-slate-900">{size(v.bytes)} <span className="font-normal text-slate-500">in {v.files} files</span></p></div>
            ))}
            {!Object.keys(d.usage ?? {}).length && <p className="text-slate-500">No files stored yet.</p>}
          </div>
        </div>
        {layerixUse && d.provider === "layerix" && <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-500">Layerix storage is billed on the amount stored ({size(layerixUse.bytes)} now).</p>}
      </Card>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {OPTIONS.map((o) => (
          <button key={o.id} type="button" onClick={() => { setPick(o.id); setMsg({ err: "", ok: "" }); setTested(""); setSecret(""); }}
            className={`rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-brand-400 ${p === o.id ? "border-brand-600 ring-2 ring-brand-600/20" : "border-slate-200"}`}>
            <div className="mb-1 flex items-center justify-between gap-2"><span className="font-semibold text-slate-900">{o.title}</span>{o.tag && <Badge tone={o.id === "layerix" ? "sapphire" : "gold"}>{o.tag}</Badge>}</div>
            <p className="text-xs leading-relaxed text-slate-500">{o.blurb}</p>
            {d.provider === o.id && <p className="mt-2 text-xs font-medium text-accent-700">In use</p>}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3" title="How to set it up"><Guide p={p} /></Card>
        <Card className="lg:col-span-2" title={p === "layerix" ? "Use Layerix storage" : "Connection details"}>
          <form onSubmit={test} className="space-y-4">
            {p === "m365" && <>
              <Input label="Directory (tenant) ID" required value={form.tenant} onChange={(e) => set("tenant", e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
              <Input label="Application (client) ID" required value={form.clientId} onChange={(e) => set("clientId", e.target.value)} />
              <Input label="Client secret value" type="password" autoComplete="off" required={!keepSecret} value={secret} onChange={(e) => { setSecret(e.target.value); setTested(""); }} placeholder={keepSecret ? "Saved. Leave blank to keep it." : ""} />
              <Input label="SharePoint site address" required value={form.siteUrl} onChange={(e) => set("siteUrl", e.target.value)} placeholder="https://yourcompany.sharepoint.com/sites/HRRecords" />
              <Input label="Folder in the site's Documents library" value={form.folder} onChange={(e) => set("folder", e.target.value)} />
            </>}
            {p === "webdav" && <>
              <Input label="Folder address (HTTPS)" required value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://yourcompany.synology.me:5006/LayerixHR" hint={d.allowPrivate ? "Self-hosted: office network addresses are allowed." : undefined} />
              <Input label="User name" required autoComplete="off" value={form.user} onChange={(e) => set("user", e.target.value)} placeholder="layerix-app" />
              <Input label="Password" type="password" autoComplete="new-password" required={!keepSecret} value={secret} onChange={(e) => { setSecret(e.target.value); setTested(""); }} placeholder={keepSecret ? "Saved. Leave blank to keep it." : ""} />
            </>}
            {p === "s3" && <>
              <Input label="Endpoint" required value={form.endpoint} onChange={(e) => set("endpoint", e.target.value)} placeholder="https://s3.ap-south-1.amazonaws.com" />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Region" value={form.region} onChange={(e) => set("region", e.target.value)} />
                <Input label="Bucket" required value={form.bucket} onChange={(e) => set("bucket", e.target.value)} />
              </div>
              <Input label="Access key ID" required autoComplete="off" value={form.accessKey} onChange={(e) => set("accessKey", e.target.value)} />
              <Input label="Secret access key" type="password" autoComplete="new-password" required={!keepSecret} value={secret} onChange={(e) => { setSecret(e.target.value); setTested(""); }} placeholder={keepSecret ? "Saved. Leave blank to keep it." : ""} />
              <Check label="Path-style addresses (needed for MinIO, R2 and most NAS)" checked={!!form.pathStyle} onChange={(e) => set("pathStyle", e.target.checked)} />
            </>}
            {p === "layerix" && <p className="text-sm text-slate-600">{d.provider === "layerix" ? "You are using Layerix storage." : "New documents will be stored by Layerix. Files already in your own storage stay there."}</p>}

            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              {p !== "layerix" && <Btn variant="sec" disabled={busy}>{busy ? "Testing..." : "Test connection"}</Btn>}
              <Btn type="button" disabled={busy || (p !== "layerix" && tested !== p) || (p === "layerix" && d.provider === "layerix")} onClick={save}>{d.canDecide ? "Use this storage" : "Send to HR for approval"}</Btn>
            </div>
            {p !== "layerix" && tested !== p && <p className="text-xs text-slate-500">Test the connection first. Saving needs a sign-in with two-step login, and is recorded in the audit log.</p>}
            {!d.canDecide && <p className="text-xs text-slate-500">Document storage holds confidential files you can&apos;t open, so an HR admin approves the change before any document goes there.</p>}
            <p className="text-xs text-slate-500">Passwords and secrets are encrypted and never shown again. Files already saved stay where they are and still open after a change.</p>
          </form>
        </Card>
      </div>
      <Layout p={p} root={root} />
    </>
  );
}

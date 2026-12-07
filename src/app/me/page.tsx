"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/client";
import { Card, Msg } from "../../components/ui";
import { fmtDate, money, monthName } from "../../lib/fmt";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export default function Me() {
  const [d, setD] = useState<Any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/api/me")
      .then(setD)
      .catch((e) => setErr(e.message));
  }, []);
  if (!d) return <Msg err={err} />;
  const { user: u, company, slips } = d;
  const last = slips[0];

  const kv = (k: string, v?: string | number) => (
    <div>
      <div className="text-xs text-gray-500">{k}</div>
      <div className="text-sm font-medium">{v || "—"}</div>
    </div>
  );
  const stat = (k: string, v: number, hint?: string) => (
    <div className="rounded-lg bg-indigo-50 p-3">
      <div className="text-xs text-gray-600">{k}</div>
      <div className="text-lg font-bold">Rs {money(v)}</div>
      {hint && <div className="text-xs text-gray-500">{hint}</div>}
    </div>
  );

  return (
    <>
      <Msg err={err} />
      {last && (
        <Card title={`Latest: ${monthName(last.m)}`}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stat("Gross", last.gross)}
            {stat(
              "PF (your share)",
              last.pfE,
              `Employer PF: ${money(last.pfR)}`,
            )}
            {last.esiE > 0 && stat("ESIC", last.esiE)}
            {stat("Take-home", last.net)}
            {stat("CTC", last.ctc)}
          </div>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <p>
              💰 Salary{" "}
              {last.paid ? (
                <b>credited on {fmtDate(last.payDate)}</b>
              ) : (
                <>
                  expected on <b>{fmtDate(last.payDate)}</b>
                </>
              )}
            </p>
            <p>
              🏦 PF{" "}
              {last.pfDone ? (
                <b>deposited on {fmtDate(last.pfDate)}</b>
              ) : (
                <>
                  due on <b>{fmtDate(last.pfDate)}</b>
                </>
              )}
            </p>
          </div>
        </Card>
      )}

      <Card title="Payslips">
        <table className="w-full text-left text-sm">
          <thead className="border-b text-gray-500">
            <tr>
              <th className="p-2">Month</th>
              <th className="text-right">Gross</th>
              <th className="text-right">PF</th>
              <th className="text-right">Take-home</th>
              <th className="pl-4">Salary</th>
              <th>PF</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {slips.map((s: Any) => (
              <tr key={s._id} className="border-b last:border-0">
                <td className="p-2">{monthName(s.m)}</td>
                <td className="text-right">{money(s.gross)}</td>
                <td className="text-right">{money(s.pfE)}</td>
                <td className="text-right font-semibold">{money(s.net)}</td>
                <td className="pl-4 text-xs">
                  {s.paid ? "Credited " : "Expected "}
                  {fmtDate(s.payDate)}
                </td>
                <td className="text-xs">
                  {s.pfDone ? "Deposited " : "Due "}
                  {fmtDate(s.pfDate)}
                </td>
                <td className="text-right">
                  <a
                    className="text-indigo-600"
                    href={`/api/slips/${s._id}/pdf`}
                  >
                    Download PDF
                  </a>
                </td>
              </tr>
            ))}
            {!slips.length && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-gray-500">
                  No payslips published yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Card title="My details">
        <div className="flex gap-4">
          {u.photo && (
            /* eslint-disable-next-line @next/next/no-img-element */ <img
              src={u.photo}
              alt=""
              className="h-16 w-16 rounded-full object-cover"
            />
          )}
          <div className="grid flex-1 gap-3 sm:grid-cols-3">
            {kv("Company", company?.name)}
            {kv("Employee ID", u.eid)}
            {kv("Designation", u.desig)}
            {kv("Department", u.dept)}
            {kv("Date of joining", u.doj ? fmtDate(u.doj) : "")}
            {kv("Email", u.email)}
            {kv("PAN", u.pan)}
            {kv("Aadhaar", u.aadhaar4 ? "XXXX XXXX " + u.aadhaar4 : "")}
            {kv("UAN", u.uan)}
            {kv("PF number", u.pfNo)}
            {kv("ESIC number", u.esicNo)}
            {kv("Bank", u.bank)}
            {kv("Account no.", u.acc)}
            {kv("IFSC", u.ifsc)}
          </div>
        </div>
      </Card>

      <Card title="Monthly salary structure">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {kv("Basic", money(u.basic))}
          {kv("HRA", money(u.hra))}
          {kv("Travel allowance", money(u.ta))}
          {kv("Special allowance", money(u.sp))}
          {kv(
            "Gross",
            money((u.basic || 0) + (u.hra || 0) + (u.ta || 0) + (u.sp || 0)),
          )}
        </div>
      </Card>
    </>
  );
}

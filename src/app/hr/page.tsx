"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "../../lib/client";
import { Card, Msg } from "../../components/ui";
import { money } from "../../lib/fmt";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Emp = any;

export default function Employees() {
  const [list, setList] = useState<Emp[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<Emp[]>("/api/employees")
      .then(setList)
      .catch((e) => setErr(e.message));
  }, []);

  const badge = (e: Emp) =>
    e.exited
      ? ["Exited", "bg-gray-200 text-gray-600"]
      : e.active
        ? ["Active", "bg-green-100 text-green-700"]
        : ["Invited", "bg-amber-100 text-amber-700"];

  return (
    <Card
      title={`Employees (${list.length})`}
      right={
        <div className="flex gap-2">
          <Link
            href="/hr/employees/import"
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700"
          >
            Import CSV
          </Link>
          <Link
            href="/hr/employees/new"
            className="rounded-md bg-indigo-600 px-3 py-2 text-sm text-white"
          >
            + Add employee
          </Link>
        </div>
      }
    >
      <Msg err={err} />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b text-gray-500">
            <tr>
              <th className="p-2">ID</th>
              <th>Name</th>
              <th>Email</th>
              <th>Designation</th>
              <th className="text-right">Monthly gross</th>
              <th className="pl-4">Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((e) => {
              const [t, c] = badge(e);
              return (
                <tr key={e._id} className="border-b last:border-0">
                  <td className="p-2">{e.eid}</td>
                  <td>{e.name}</td>
                  <td>{e.email}</td>
                  <td>{e.desig}</td>
                  <td className="text-right">
                    {money(
                      (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0),
                    )}
                  </td>
                  <td className="pl-4">
                    <span className={`rounded px-2 py-0.5 text-xs ${c}`}>
                      {t}
                    </span>
                  </td>
                  <td className="text-right">
                    <Link
                      href={`/hr/employees/${e._id}`}
                      className="text-indigo-600"
                    >
                      Edit
                    </Link>
                  </td>
                </tr>
              );
            })}
            {!list.length && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-gray-500">
                  No employees yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

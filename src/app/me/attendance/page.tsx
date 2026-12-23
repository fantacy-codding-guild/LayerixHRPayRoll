"use client";
import { useState } from "react";
import AttendanceView from "@/components/AttendanceView";
import { GeoCheckin } from "@/components/GeoCheckin";
import { PageHeader } from "@/components/ui";

export default function Page() {
  const [k, setK] = useState(0); // reload the month after a GPS check-in
  return (
    <>
      <PageHeader title="Attendance" subtitle="Check in each day. Forgot? Mark the last days yourself, or ask your manager to mark older ones." />
      <GeoCheckin onDone={() => setK((x) => x + 1)} />
      <AttendanceView key={k} mode="self" />
    </>
  );
}

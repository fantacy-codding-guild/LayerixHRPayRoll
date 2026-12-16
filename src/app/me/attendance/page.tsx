"use client";
import AttendanceView from "@/components/AttendanceView";
import { PageHeader } from "@/components/ui";

export default function Page() {
  return (<><PageHeader title="Attendance" subtitle="Check in each day, or fill the day if you forgot. Your manager can fill days you left empty." /><AttendanceView mode="self" /></>);
}

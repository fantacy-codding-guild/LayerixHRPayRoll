export const money = (n?: number) =>
  (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtDate = (s?: string) =>
  s
    ? new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", {
        day: "2-digit", month: "short", year: "numeric", timeZone: "UTC",
      })
    : "—";

export const monthName = (m: string) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-IN", {
    month: "long", year: "numeric", timeZone: "UTC",
  });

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

export const inr = (n?: number) => "₹" + Math.round(n || 0).toLocaleString("en-IN");

// 1,25,000 -> ₹1.25 L ; 2,40,00,000 -> ₹2.40 Cr
export const short = (n = 0) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : inr(n);

export const shortMonth = (m: string) =>
  new Date(m + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });

export const initials = (n = "") =>
  n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

// Indian financial year (April-March) that month m belongs to
export const fyStart = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${mo >= 4 ? y : y - 1}-04`;
};
export const fyLabel = (m: string) => {
  const y = Number(fyStart(m).slice(0, 4));
  return `FY ${y}-${String(y + 1).slice(2)}`;
};

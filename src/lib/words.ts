const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const two = (n: number) => (n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : ""));

// Indian numbering: 621913 -> "Rupees Six Lakh Twenty One Thousand Nine Hundred and Thirteen Only"
export function rupeesInWords(amount: number) {
  let n = Math.round(amount);
  if (n <= 0) return "Rupees Zero Only";
  const p: string[] = [];
  const cr = Math.floor(n / 1e7); n %= 1e7;
  const lk = Math.floor(n / 1e5); n %= 1e5;
  const th = Math.floor(n / 1e3); n %= 1e3;
  if (cr) p.push((cr < 100 ? two(cr) : String(cr)) + " Crore");
  if (lk) p.push(two(lk) + " Lakh");
  if (th) p.push(two(th) + " Thousand");
  const h = Math.floor(n / 100), r = n % 100;
  if (h) p.push(ones[h] + " Hundred");
  if (r) p.push((p.length ? "and " : "") + two(r));
  return "Rupees " + p.join(" ") + " Only";
}

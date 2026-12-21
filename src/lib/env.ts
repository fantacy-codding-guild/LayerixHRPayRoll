// Secrets the app can't run safely without. Checked once at server start (src/instrumentation.ts):
// a missing DATA_KEY would otherwise store PAN and bank numbers unreadably, and a missing JWT_SECRET would sign sessions with an empty key.

export type EnvProblem = string;

/** Pure check: returns the problems, never the values. */
export function envProblems(env: Record<string, string | undefined>): EnvProblem[] {
  const out: EnvProblem[] = [];
  for (const k of ["MONGODB_URI", "JWT_SECRET", "OTP_SECRET", "DATA_KEY"]) if (!env[k]?.trim()) out.push(`${k} is missing`);
  if (env.DATA_KEY?.trim() && !/^[0-9a-fA-F]{64}$/.test(env.DATA_KEY.trim())) out.push("DATA_KEY must be exactly 64 hex characters (32 bytes)");
  if (env.JWT_SECRET?.trim() && env.JWT_SECRET.trim().length < 32) out.push("JWT_SECRET must be at least 32 characters");
  if (env.OTP_SECRET?.trim() && env.OTP_SECRET.trim().length < 16) out.push("OTP_SECRET must be at least 16 characters");
  return out;
}

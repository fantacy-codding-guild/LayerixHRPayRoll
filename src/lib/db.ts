import mongoose from "mongoose";

const g = globalThis as unknown as { _mongo?: Promise<typeof mongoose> };

export function db() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI missing");
  if (!g._mongo) {
    g._mongo = mongoose
      .connect(process.env.MONGODB_URI, { maxPoolSize: 5 })
      .catch((e) => {
        g._mongo = undefined; // don't cache failures
        throw e;
      });
  }
  return g._mongo;
}

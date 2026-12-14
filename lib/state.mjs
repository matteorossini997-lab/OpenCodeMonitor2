function errorText(error) {
  if (error == null) return null;
  return String(error?.message || error);
}

export class SourceRegistry {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.sources = new Map();
  }

  define(name, {
    ttlMs = 60_000,
    required = false,
    description = null,
  } = {}) {
    if (!name) throw new Error("source name is required");
    const existing = this.sources.get(name) || {};
    this.sources.set(name, {
      name,
      ttlMs,
      required,
      description,
      lastAttemptAt: existing.lastAttemptAt || 0,
      lastSuccessAt: existing.lastSuccessAt || 0,
      lastFailureAt: existing.lastFailureAt || 0,
      lastError: existing.lastError || null,
      metadata: existing.metadata || null,
      consecutiveFailures: existing.consecutiveFailures || 0,
    });
    return this;
  }

  #entry(name) {
    if (!this.sources.has(name)) this.define(name);
    return this.sources.get(name);
  }

  attempting(name) {
    const source = this.#entry(name);
    source.lastAttemptAt = this.now();
  }

  success(name, metadata = null) {
    const source = this.#entry(name);
    const now = this.now();
    source.lastAttemptAt = now;
    source.lastSuccessAt = now;
    source.lastError = null;
    source.consecutiveFailures = 0;
    if (metadata !== undefined) source.metadata = metadata;
    return this.get(name);
  }

  failure(name, error, { metadata } = {}) {
    const source = this.#entry(name);
    const now = this.now();
    source.lastAttemptAt = now;
    source.lastFailureAt = now;
    source.lastError = errorText(error);
    source.consecutiveFailures += 1;
    if (metadata !== undefined) source.metadata = metadata;
    return this.get(name);
  }

  metadata(name, metadata) {
    const source = this.#entry(name);
    source.metadata = metadata;
    return this.get(name);
  }

  get(name) {
    const source = this.#entry(name);
    const now = this.now();
    const ageMs = source.lastSuccessAt ? Math.max(0, now - source.lastSuccessAt) : null;
    const stale =
      source.lastSuccessAt > 0 &&
      Number.isFinite(source.ttlMs) &&
      source.ttlMs >= 0 &&
      ageMs > source.ttlMs;

    let status = "never";
    if (source.lastSuccessAt > 0) {
      status = stale ? "stale" : source.lastError ? "degraded" : "ok";
    }
    if (source.lastError && source.lastSuccessAt === 0) status = "error";

    return {
      name: source.name,
      status,
      required: source.required,
      description: source.description,
      ttlMs: source.ttlMs,
      stale,
      ageMs,
      lastAttemptAt: source.lastAttemptAt || null,
      lastSuccessAt: source.lastSuccessAt || null,
      lastFailureAt: source.lastFailureAt || null,
      lastError: source.lastError,
      consecutiveFailures: source.consecutiveFailures,
      metadata: source.metadata,
    };
  }

  snapshot() {
    const result = {};
    for (const name of this.sources.keys()) result[name] = this.get(name);
    return result;
  }

  summary() {
    const values = [...this.sources.keys()].map((name) => this.get(name));
    const required = values.filter((source) => source.required);
    const degraded = required.some(
      (source) =>
        source.status === "error" ||
        source.status === "degraded" ||
        source.status === "never" ||
        source.stale,
    );

    return {
      degraded,
      total: values.length,
      ok: values.filter((source) => source.status === "ok").length,
      stale: values.filter((source) => source.status === "stale").length,
      degradedCount: values.filter((source) => source.status === "degraded").length,
      error: values.filter((source) => source.status === "error").length,
      never: values.filter((source) => source.status === "never").length,
    };
  }
}

import { unwrapData } from "./opencode.mjs";

export function extractProviders(raw) {
  const payload = unwrapData(raw);

  if (Array.isArray(payload)) return payload.filter(Boolean);
  if (Array.isArray(payload?.providers)) return payload.providers.filter(Boolean);
  if (Array.isArray(payload?.all)) return payload.all.filter(Boolean);

  if (payload && typeof payload === "object") {
    return Object.values(payload).filter(
      (value) =>
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        (value.id || value.providerID || value.providerId),
    );
  }

  return [];
}

export function buildContextLimitIndex(raw) {
  const providers = extractProviders(raw);
  const limits = new Map();

  let models = 0;
  let contextLimits = 0;

  for (const provider of providers) {
    const providerID =
      provider?.id ||
      provider?.providerID ||
      provider?.providerId ||
      null;

    if (!providerID) continue;

    const modelContainer =
      provider.models && typeof provider.models === "object"
        ? provider.models
        : {};

    const entries = Array.isArray(modelContainer)
      ? modelContainer.map((model) => [
          model?.id || model?.modelID || model?.modelId || null,
          model,
        ])
      : Object.entries(modelContainer);

    for (const [modelKey, model] of entries) {
      if (!model || typeof model !== "object") continue;
      models += 1;

      const modelID =
        model.id ||
        model.modelID ||
        model.modelId ||
        modelKey ||
        null;

      const limit = Number(
        model?.limit?.context ??
        model?.limits?.context ??
        model?.contextWindow,
      );

      if (modelID && Number.isFinite(limit) && limit > 0) {
        limits.set(`${providerID}\0${modelID}`, limit);
        contextLimits += 1;
      }
    }
  }

  return {
    limits,
    stats: {
      providers: providers.length,
      models,
      contextLimits,
    },
  };
}

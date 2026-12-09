export function options(env: Record<string, string | undefined> = process.env) {
  const configuredUrl = env.PHOTON_MODELS_URL?.trim() || undefined
  if (configuredUrl) {
    const parsed = URL.parse(configuredUrl)
    if (
      !parsed ||
      (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error("PHOTON_MODELS_URL must be an HTTP(S) base URL without credentials, a query, or a fragment")
    }
  }

  return {
    url: configuredUrl?.replace(/\/+$/, ""),
    file: env.PHOTON_MODELS_PATH,
    // The default hosted catalogue stays off; fetching requires an explicit custom URL.
    fetch: configuredUrl !== undefined && enabled(env.PHOTON_MODELS_FETCH) && !truthy(env.PHOTON_DISABLE_MODELS_FETCH),
  }
}

function enabled(value?: string) {
  return value === undefined ? true : value === "1" || value.toLowerCase() === "true"
}

function truthy(value?: string) {
  return value === "1" || value?.toLowerCase() === "true"
}

export * as ModelCatalog from "./model-catalog"

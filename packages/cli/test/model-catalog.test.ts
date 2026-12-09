import { expect, test } from "bun:test"
import { ModelCatalog } from "../src/services/model-catalog"

test("hosted catalogue fetching is disabled unless an explicit Photon source is configured", () => {
  expect(ModelCatalog.options({})).toEqual({ url: undefined, file: undefined, fetch: false })
  expect(ModelCatalog.options({ PHOTON_MODELS_PATH: "./models.json" })).toEqual({
    url: undefined,
    file: "./models.json",
    fetch: false,
  })
})

test("a validated explicit Photon catalogue source can be fetched or disabled", () => {
  expect(ModelCatalog.options({ PHOTON_MODELS_URL: "https://models.example/catalog/" })).toEqual({
    url: "https://models.example/catalog",
    file: undefined,
    fetch: true,
  })
  expect(
    ModelCatalog.options({ PHOTON_MODELS_URL: "https://models.example", PHOTON_DISABLE_MODELS_FETCH: "true" }).fetch,
  ).toBe(false)
  expect(
    ModelCatalog.options({ PHOTON_MODELS_URL: "https://models.example", PHOTON_MODELS_FETCH: "false" }).fetch,
  ).toBe(false)
})

test.each([
  "file:///etc/passwd",
  "https://user:password@models.example",
  "https://models.example?token=secret",
  "https://models.example#fragment",
])("rejects unsafe custom catalogue URL %s", (url) => {
  expect(() => ModelCatalog.options({ PHOTON_MODELS_URL: url })).toThrow("PHOTON_MODELS_URL")
})

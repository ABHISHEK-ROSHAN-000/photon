import { describe, expect, test } from "bun:test"
import { redactString, registerSecret } from "../src/redact.js"

describe("redactString", () => {
  test("replaces registered secrets wherever they appear", () => {
    registerSecret("super-secret-token-value")
    expect(redactString("leaked super-secret-token-value in output")).toBe("leaked [REDACTED] in output")
    expect(redactString("super-secret-token-value/super-secret-token-value")).toBe("[REDACTED]/[REDACTED]")
  })

  test("leaves ordinary text and short values alone", () => {
    registerSecret("tiny")
    expect(redactString("a tiny ordinary word")).toBe("a tiny ordinary word")
    expect(redactString("nothing to hide")).toBe("nothing to hide")
  })
})

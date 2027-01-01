import { describe, expect, test } from "bun:test";

import { runtimeProblem } from "../src/runtime.ts";

describe("runtime check", () => {
  test("accepts the runtimes that have an FFI backend", () => {
    expect(runtimeProblem({ bun: "1.3.14" })).toBeNull();
    expect(runtimeProblem({ bun: "1.5.0" })).toBeNull();
    expect(runtimeProblem({ node: "26.4.0" })).toBeNull();
    expect(runtimeProblem({ node: "27.0.0" })).toBeNull();
    // Under Bun, process.versions also carries node: the Bun version decides.
    expect(runtimeProblem({ bun: "1.5.0", node: "22.20.0" })).toBeNull();
  });

  test("says what to do on an older Node", () => {
    const problem = runtimeProblem({ node: "22.20.0" });
    expect(problem).toContain("Node.js 26.4.0");
    expect(problem).toContain("22.20.0");
    expect(problem).toContain("bunx qiming");
    expect(problem).toContain("npm install -g qiming");
  });

  test("says what to do on an older Bun", () => {
    const problem = runtimeProblem({ bun: "1.2.0" });
    expect(problem).toContain("Bun 1.3.14");
    expect(problem).toContain("1.2.0");
  });

  test("treats an unparsable version as unsupported", () => {
    expect(runtimeProblem({ node: "unknown" })).toContain("Node.js 26.4.0");
    expect(runtimeProblem({ node: "26" })).toContain("Node.js 26.4.0");
  });
});

import { describe, expect, test } from "bun:test";

import { forcedThemeMode, theme } from "../src/theme.ts";

describe("theme", () => {
  test("dark and light are the Mocha and Latte backgrounds", () => {
    expect(theme("dark").palette.background).toBe("#1e1e2e");
    expect(theme("light").palette.background).toBe("#eff1f5");
  });

  test("QIMING_THEME pins a mode and anything else follows the terminal", () => {
    expect(forcedThemeMode({ QIMING_THEME: "light" })).toBe("light");
    expect(forcedThemeMode({ QIMING_THEME: "DARK" })).toBe("dark");
    expect(forcedThemeMode({ QIMING_THEME: "auto" })).toBeNull();
    expect(forcedThemeMode({})).toBeNull();
  });

  test("syntax scopes take their colors from the theme tokens", () => {
    const light = theme("light");
    expect(light.syntaxScopes.keyword).toEqual({ fg: light.syntax.keyword });
    expect(light.syntaxScopes.function).toEqual({ fg: light.syntax.function });
    expect(light.syntaxScopes.comment).toEqual({ fg: light.palette.dim, italic: true });
    expect(theme("dark").syntaxScopes.keyword).toEqual({ fg: theme("dark").syntax.keyword });
  });
});

import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { extractCodeBlocks, highlight, inline, markdown, resolveImageSrc } from "../webview/markdown.js";

describe("markdown tables", () => {
  test("renders a pipe table with header, alignment and body", () => {
    const html = markdown(
      [
        "| 项目 | 数值 | 说明 |",
        "| :--- | ---: | :---: |",
        "| 苹果 | 12 | **红色**水果 |",
        "| 合计 | 35 | — |",
      ].join("\n"),
    );
    expect(html).toContain('<div class="table-wrap">');
    expect(html).toContain("<th>项目</th>");
    expect(html).toContain('<th style="text-align:right">数值</th>');
    expect(html).toContain('<th style="text-align:center">说明</th>');
    expect(html).toContain('<td style="text-align:right">12</td>');
    expect(html).toContain('<td style="text-align:center"><strong>红色</strong>水果</td>');
    expect(html).toContain('<td style="text-align:center">—</td>');
    expect(html).not.toContain("| :--- |");
  });

  test("keeps escaped pipes and inline code inside cells", () => {
    const html = markdown("| a | b |\n|---|---|\n| `x \\| y` | p \\| q |");
    expect(html).toContain("<td><code>x | y</code></td>");
    expect(html).toContain("<td>p | q</td>");
  });

  test("pads rows that have fewer cells than the header", () => {
    const html = markdown("| a | b |\n|---|---|\n| 1 |");
    expect(html).toContain("<td>1</td><td></td>");
  });

  test("a partially streamed table still renders its header", () => {
    expect(markdown("| a | b |\n|---|---|")).toContain("<th>a</th>");
  });

  test("a dash line without matching columns is not a table", () => {
    expect(markdown("a | b\n---")).not.toContain("<table>");
  });

  test("text right after a table becomes a paragraph", () => {
    const html = markdown("| a |\n|---|\n| 1 |\n\n合计如下");
    expect(html).toContain("</table></div>");
    expect(html).toContain("<p>合计如下</p>");
  });
});

describe("markdown code blocks", () => {
  test("labels the language, highlights tokens and escapes markup", () => {
    const html = markdown('```ts\nconst html = "<b>"; // note\n```');
    expect(html).toContain('<span class="code-lang">ts</span>');
    expect(html).toContain('class="language-ts"');
    expect(html).toContain('<span class="tok-keyword">const</span>');
    expect(html).toContain('<span class="tok-string">&quot;&lt;b&gt;&quot;</span>');
    expect(html).toContain('<span class="tok-comment">// note</span>');
    expect(html).toContain('<button class="code-copy" type="button" title="Copy code">');
    expect(html).toMatch(/<button class="code-copy"[^>]*><svg class="icon"/);
    expect(html).toContain("<span>Copy</span>");
  });

  test("an unclosed fence (still streaming) renders as code", () => {
    const html = markdown("```python\ndef f():\n    return 1");
    expect(html).toContain('<span class="code-lang">python</span>');
    expect(html).toContain('<span class="tok-keyword">def</span>');
  });

  test("unknown languages stay plain but escaped", () => {
    const html = markdown("```weird\n<a> & <b>\n```");
    expect(html).toContain('<span class="code-lang">weird</span>');
    expect(html).toContain("&lt;a&gt; &amp; &lt;b&gt;");
    expect(html).not.toContain("tok-");
  });

  test("highlights html and css", () => {
    expect(highlight('<a href="x">hi</a>', "html")).toContain('<span class="tok-attr"> href</span>');
    expect(highlight("a { color: #fff; }", "css")).toContain('<span class="tok-extra">#fff</span>');
  });
});

describe("markdown images", () => {
  test("local paths go through the workspace file route", () => {
    expect(resolveImageSrc("shots/out.png")).toBe("/api/file?path=shots%2Fout.png");
    expect(resolveImageSrc("shots\\out 1.png")).toBe("/api/file?path=shots%2Fout%201.png");
    expect(resolveImageSrc("file:///C:/tmp/out.png")).toBe("/api/file?path=C%3A%2Ftmp%2Fout.png");
    expect(resolveImageSrc("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(resolveImageSrc("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    expect(resolveImageSrc("notes.txt")).toBe("");
  });

  test("renders an img with alt text and a fallback for non-images", () => {
    const html = markdown("![screenshot](out/shot.jpg)");
    expect(html).toContain(
      '<img class="md-image" src="/api/file?path=out%2Fshot.jpg" alt="screenshot" loading="lazy">',
    );
    expect(inline("![doc](notes.txt)")).toContain('<span class="md-image-missing">doc</span>');
  });
});

describe("markdown inline", () => {
  test("code spans are not emphasis, links or tags", () => {
    expect(inline("use `a**b**` here")).toBe("use <code>a**b**</code> here");
    expect(inline("`<script>` and <b>")).toBe("<code>&lt;script&gt;</code> and &lt;b&gt;");
    expect(inline("**bold `code` text**")).toBe("<strong>bold <code>code</code> text</strong>");
  });

  test("keeps snake_case identifiers intact", () => {
    expect(inline("first_prompt and second_prompt")).toBe("first_prompt and second_prompt");
    expect(inline("_real_ italic")).toBe("<em>real</em> italic");
  });

  test("renders links and bare urls", () => {
    expect(inline("[docs](https://example.com/a)")).toContain('href="https://example.com/a"');
    expect(inline("see https://example.com/x.")).toContain('href="https://example.com/x"');
    expect(inline("[local](README.md)")).toBe("local");
  });
});

describe("markdown blocks", () => {
  test("headings, rules and quotes", () => {
    const html = markdown("# Title\n\n---\n\n> quoted\n> lines");
    expect(html).toContain("<h2>Title</h2>");
    expect(html).toContain("<hr>");
    expect(html).toContain("<blockquote><p>quoted<br>lines</p></blockquote>");
  });

  test("nested and task lists", () => {
    const html = markdown("- [x] done\n- [ ] todo\n  - nested\n- plain");
    expect(html).toContain('<li class="task"><input class="task-box" type="checkbox" disabled checked> done</li>');
    expect(html).toContain('<li class="task"><input class="task-box" type="checkbox" disabled> todo');
    expect(html).toContain("<ul><li>nested</li></ul>");
    expect(html).toContain("<li>plain</li>");
  });

  test("ordered lists restart separately from bullets", () => {
    const html = markdown("1. one\n2. two\n- bullet");
    expect(html).toContain("<ol><li>one</li><li>two</li></ol>");
    expect(html).toContain("<ul><li>bullet</li></ul>");
  });

  test("an empty document renders nothing", () => {
    expect(markdown("")).toBe("");
  });
});

describe("mermaid diagrams", () => {
  test("a closed mermaid fence becomes a diagram block with source fallback", () => {
    const html = markdown("```mermaid\ngraph TD\n  A --> B\n```");
    expect(html).toContain('<div class="mermaid-block">');
    expect(html).toContain('class="mermaid-canvas"');
    expect(html).toContain('<pre class="mermaid-source" hidden>graph TD\n  A --&gt; B</pre>');
    expect(html).toContain('class="mermaid-toggle"');
    expect(html).not.toContain('class="code-block"');
  });

  test("an unclosed mermaid fence stays a code block while streaming", () => {
    const html = markdown("```mermaid\ngraph TD\n  A --> B");
    expect(html).not.toContain("mermaid-block");
    expect(html).toContain('class="code-block"');
    expect(html).toContain("language-mermaid");
  });
});

describe("code extraction", () => {
  test("joins every fenced block, including tilde fences and an unclosed one", () => {
    expect(extractCodeBlocks("a\n```ts\nconst a = 1;\n```\nmid\n```py\nprint(2)\n```")).toBe(
      "const a = 1;\n\nprint(2)",
    );
    expect(extractCodeBlocks("~~~sh\necho hi\n~~~")).toBe("echo hi");
    expect(extractCodeBlocks("```js\nstill streaming")).toBe("still streaming");
  });

  test("returns nothing when there is no fenced code", () => {
    expect(extractCodeBlocks("just prose and `inline code`")).toBe("");
    expect(extractCodeBlocks("")).toBe("");
  });
});

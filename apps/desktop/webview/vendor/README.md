# Vendor

Static third-party files served as-is; the webview has no build step.

| File | Source | Version | License |
| --- | --- | --- | --- |
| `mermaid.min.js` | `https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js` | 11.17.2 | MIT |

`mermaid.min.js` is loaded on demand by `webview/mermaid-view.js` only when a ` ```mermaid `
block appears, so pages without diagrams never download it.

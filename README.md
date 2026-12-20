# Math Callout Sections

Keep a theorem, its proof, and a worked example in one Obsidian callout.
Each section gets its own heading and color. You can return to the proof
without repeating its heading, or put a diagram beside the text that explains it.

Works in **Reading view** and **Live Preview** on desktop and mobile.
Requires Obsidian 1.4.0 or later. The plugin changes how notes look and
leaves the Markdown files untouched.

[Install](#installation) · [Built-in tags](#built-in-tags) · [Custom blocks](#custom-blocks) · [Figures](#figures)

## Screenshots

| Dark theme | Light theme |
| :---: | :---: |
| [![A theorem, definition, corollary, and proof with a graph in Obsidian's dark theme](docs/dark.png)](docs/dark.png) | [![A theorem and lemma followed by a proof with a graph in Obsidian's light theme](docs/light.png)](docs/light.png) |

Both screenshots show Russian sample notes. Select either image to see the
section colors, formulas, and side-by-side diagram at full size.

## Quick start

Paste this into a note with the plugin enabled.

```markdown
> [!th] Handshaking lemma
> In a finite undirected graph, the sum of all vertex degrees is $2|E|$.
> [!proof]
> Count the endpoints of every edge, counting a loop twice at its vertex.
> [!example] Triangle
> Three vertices of degree two give a total of six, twice the number of edges.
> [!end]
> Each edge contributes exactly two endpoints, so the sum is $2|E|$.
```

The example appears as a gold section inside the proof. The last line
returns to the green proof section, which ends with a single ∎.

Start each section on a new line with one `>` and a marker such as `[!proof]`.
You can put the markers directly after the previous paragraph. To start
a separate callout, leave a blank line without a `>`.

## Installation

1. Open the [latest release](https://github.com/checkBG/obsidian-math-callout-sections/releases/latest).
2. Under **Assets**, download `main.js`, `manifest.json`, and `styles.css`.
3. Inside your vault, create the folder `.obsidian/plugins/math-callout-sections/`
   and put all three files directly in it.
4. Restart Obsidian. Open **Settings → Community plugins**, turn on community
   plugins if prompted, and enable **Math Callout Sections**.

To update a manual installation, disable the plugin, replace the same three
files, and enable it again. Keep `data.json` in place to preserve your custom
blocks. Obsidian loads `styles.css` automatically.

## Built-in tags

Tags are case-insensitive. The tag you choose determines the heading.
For example, `[!th]` displays **Th**, `[!th] Pythagoras` displays
**Th: Pythagoras**, and `[!theorem] Pythagoras` displays **Theorem: Pythagoras**.

| Section | Tags | Accent |
| --- | --- | --- |
| Theorem | `th`, `theorem` | Violet |
| Lemma | `lm`, `lemma` | Violet |
| Definition | `def`, `definition` | Blue |
| Consequence or corollary | `conseq`, `consequence`, `corollary` | Crimson |
| Remark | `rem`, `remark` | Blue-gray |
| Property | `proper`, `property` | Amber |
| Notation | `name`, `notation` | Teal |
| Proof | `proof` | Green |
| Example | `example` | Gold |
| Figure | `fig`, `figure` | Inherited from the preceding section |

The built-in colors adapt to light and dark themes. You can adjust the
`--math-*` color variables in a CSS snippet to customize the palette.

### Returning to a previous section

Use `[!end]` to close the current section and continue the previous one
without repeating its heading. For example, inside a theorem you can open a
definition, then an example. The first `[!end]` returns to the definition.
The next `[!end]` returns to the theorem.

Figures are temporary. Closing a figure resumes the section that contained
it. The older markers `[!endfig]`, `[!figend]`, `[!end-fig]`, `[!fig-end]`,
and `[!endfigure]` all work like `[!end]`.

## Custom blocks

Open **Settings → Math Callout Sections** and use the button at the top
to add a block. Version 1.3.0 uses Russian labels in the settings panel.
The fields appear in this order.

| Field | Example | What it controls |
| --- | --- | --- |
| Display name | `Axiom` | The heading shared by the tag and all its aliases |
| Tag | `ax` or `[!ax]` | The primary marker for the block |
| Aliases | `axiom, postulate` | Optional alternative tags, separated by commas or spaces |
| Color | `#8b72e8` | The accent color, chosen with the picker or entered as a six-digit hex code |

Check the preview and save the block. You can now use any of its tags
on the first line of a callout or inside another supported section.

```markdown
> [!ax] Incidence
> Exactly one line passes through any two distinct points.
> [!rem]
> The points must be distinct.

> [!postulate] Parallel lines
> Through a point outside a line, exactly one parallel line can be drawn.
```

The two custom headings are **Axiom: Incidence** and **Axiom: Parallel lines**.

Tags and aliases can contain letters, digits, hyphens, and underscores.
Each must be unique across custom blocks, built-in tags, and closing markers.
Use the pencil to edit a block or the trash icon to delete it. Settings
belong to the current vault. To keep existing notes working after renaming
a tag, add its old spelling as an alias.

## Figures

Use `[!fig]` or `[!figure]` to place an image on the left and its explanation
on the right. Replace `triangle.png` with an image from your vault.

```markdown
> [!proof]
> Consider the triangle below.
> [!fig]
> ![[triangle.png]]
> Each vertex meets two edges. The three vertices contribute six endpoints.
> [!end]
> The same counting argument applies to every finite undirected graph.
```

The figure has no heading. It inherits the nearest preceding non-figure
section's color, including custom colors. If there is no such section,
the figure uses blue. The two-column layout also applies to print and PDF export.

### Image width

The plugin uses the first applicable rule.

1. **Width in the marker.** `[!fig|250]` and `[!fig|250px]` set a 250-pixel
   column. `[!fig|40%]` and `[!fig|0.4]` both use 40% of the content width.
   Other supported units include `em`, `rem`, `ch`, `vw`, and `vh`.
2. **Width in the image embed.** With a plain `[!fig]`, `![[triangle.png|300]]`
   sets the column to 300 pixels.
3. **Automatic sizing.** With no explicit width, the image scales to match
   the height of the explanation while preserving its aspect ratio. It uses
   at most half the available width and resizes when text wraps or formulas
   finish rendering. The fallback width is 30% while the image loads or
   when there is no text to measure.

## Tables and formulas

Leave a quoted blank line (`>`) before and after a Markdown table. This
keeps the following paragraph separate, especially when it contains
vertical bars in formulas.

```markdown
> [!example] Set sizes
>
> | Set | Elements |
> | --- | --- |
> | A | 1, 2 |
> | B | 3 |
>
> Therefore $|A| + |B| = 3$.
```

With Table Extended enabled, supported callouts in Reading view retain
Obsidian's native table formatting. Table Extended continues to handle
tables outside these callouts.

## Development

The plugin uses plain JavaScript with no build step. Run `node --check main.js`
to check the syntax. For a plugin release, match the tag to the version in
`manifest.json` without a `v` prefix, update `versions.json`, and attach
`main.js`, `manifest.json`, and `styles.css` to the GitHub release.

Documentation changes can go straight to `README.md` on the default branch
without a version bump or a new release.

## License

[MIT](LICENSE)

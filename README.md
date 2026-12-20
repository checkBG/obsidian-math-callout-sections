# Math Callout Sections

An Obsidian plugin for math notes: within a **single** callout (blockquote),
you can switch the callout type any number of times using `[!type]` markers.
The marker turns into a standalone section with its own color, font and
title — all sections stay visually glued into one panel. A special `fig`
type puts a figure on the left and the explanation on the right.

![Dark theme](docs/dark.png)

![Light theme](docs/light.png)

## How it works

```markdown
>[!th] Теорема Холла
>Текст теоремы
>[!def] Определение
>Текст определения
>[!conseq] Следствие
>Текст следствия
```

No blank lines are needed between sections in the source. After rendering,
the plugin splits the callout into consecutive callout sections — one per
`[!type]` line — so colors, background and font change with each new title
and last until the next one.

### Titles

- `[!th]` → `Th`
- `[!th] Холла` → `Th: Холла`
- `[!def] Определение` → `Def: Определение`

Icons in the titles are hidden.

### Supported types

`th`, `theorem`, `lemma`, `lm`, `def`, `definition`, `conseq`, `consequence`,
`corollary`, `rem`, `remark`, `proper`, `property`, `name`, `notation`,
`proof`, `example`, `fig`, `figure`.

| Type | Color |
|---|---|
| `th`, `theorem`, `lemma`, `lm` | violet |
| `def`, `definition` | blue |
| `conseq`, `consequence`, `corollary` | crimson |
| `rem`, `remark` | blue-grey |
| `proper`, `property` | amber |
| `name`, `notation` | teal |
| `proof` | green, with ∎ at the end |
| `example` | gold / yellow, readable on light and dark |
| `fig`, `figure` | inherits the color of the non-fig block above |

Colors are CSS variables (`--math-th`, `--math-def`, …) at the top of
`styles.css` — easy to tweak for your own theme.

### Custom blocks

Open **Settings → Math Callout Sections → Добавить блок**. Enter a display
name and a tag, add any aliases separated by commas or spaces, and pick a
color or enter a six-digit HEX value. The preview updates as you type.

For example, name a block **Аксиома**, give it the tag `ax` and the aliases
`axiom, акс`. All three tags use the same name and color.

```markdown
>[!ax] Выбор
>Текст аксиомы
>[!rem]
>Замечание
>[!end]
>Продолжение аксиомы

>[!акс]
>Другая аксиома
```

The first title reads **Аксиома: Выбор** and the second reads **Аксиома**.
You can also use custom tags inside built-in blocks. Figures inherit the
custom color, and `[!end]` resumes the previous section as usual.

Tags accept either `ax` or `[!ax]` in settings. They are case-insensitive
and can contain letters, digits, hyphens and underscores. Each tag or alias
must be unique, including the plugin's built-in tags and closing markers.
Settings are saved per vault. Editing or deleting a block leaves note files
unchanged. To keep an old tag working after a rename, add it as an alias.

### Figure on the left, explanation on the right

```markdown
>[!fig]
>![[image.png]]
>Текст пояснения к рисунку...
```

- the `fig` block has **no title** — it is just a colored block;
- its color is inherited from the nearest **non-fig** callout **above**:
  after `proof` it is green, after `th` violet, etc.; if there is no
  non-fig callout above, it is blue;
- the image is taken from the content and occupies the left column;
- `[!fig]` and `[!figure]` fit the image to the height of the text while
  preserving its aspect ratio. The image can use up to half the available
  width. It resizes when the text wraps or formulas finish rendering;
- to set the width yourself, use `[!fig|250]`, `[!fig|40%]`, `[!fig|0.4]`,
  `[!fig|300px]` or `[!fig|25em]`. The callout width takes precedence over
  an explicit image width such as `![[image.png|300]]`;
- the column defaults to `30%` while the image loads or if there is no
  text to measure;
- the image and the text can be in the same paragraph — the plugin splits
  them into a media block and a text column;
- the right column has no height limit;
- printing and PDF export keep two columns.

### Example callout

```markdown
>[!example] Пример
>Текст примера...
```

Rendered with a gold/yellow accent: dark goldenrod on light backgrounds
and bright yellow on dark backgrounds, with a slightly stronger tinted
background so it stays visible in both themes.

### `[!end]` — close any section

`[!end]` closes the **current** section and resumes the nearest non-fig
callout above it, without repeating its title. It works for any type, not
just `fig`:

- the nearest block above is used;
- if that block is a `[!fig]`, it is skipped and the nearest non-fig block
  is used;
- if the block above was itself a continuation created by `[!end]`, the
  plugin goes further up to the nearest non-ended block.

```markdown
>[!th] Теорема
>...
>[!def] Определение
>...
>[!end]
>Продолжение теоремы — снова `th`, без второго заголовка `Th`.
```

For `fig`, everything between `[!fig]` and `[!end]` belongs to the figure
block:

```markdown
>[!proof]
>Начало доказательства
>[!fig|200]
>![[image.png]]
>Подпись/пояснение справа
>[!end]
>Продолжение доказательства...
```

Visually `proof`, `fig` and the continuation remain one green block;
`Proof` is written only once, and ∎ appears at the very end.
Aliases: `[!endfig]`, `[!figend]`, `[!end-fig]`, `[!fig-end]`, `[!endfigure]`.

## Installation

### From the Community Plugins directory

Once published: `Settings → Community plugins → Browse` → search for
**Math Callout Sections** → `Install` → `Enable`.

### Manual

1. Download the [latest release](https://github.com/checkBG/obsidian-math-callout-sections/releases/latest)
   and unzip it.
2. Put the `math-callout-sections` folder into `Vault/.obsidian/plugins/`:

   ```
   Vault/.obsidian/plugins/math-callout-sections/
   ├── main.js
   ├── manifest.json
   ├── styles.css
   └── README.md
   ```

3. Restart Obsidian.
4. `Settings → Community plugins` → disable Restricted mode (if on) →
   `Reload plugins` → enable **Math Callout Sections**.

`styles.css` is loaded by Obsidian automatically — no extra CSS snippet is
needed.

## Notes

- The plugin does not modify note files — only the rendered DOM.
- Works in Reading view and Live Preview (in Live Preview via a
  MutationObserver, because Obsidian does not run Markdown postprocessors
  for callouts there).
- In Reading view, supported callouts keep Obsidian's native table formatting
  even when Table Extended handles native tables. Table Extended still
  handles tables outside these callouts.
- Nested callouts (`>>[!proof]`) are not touched.
- Requires Obsidian 1.4.0+, desktop and mobile.

## Development

Plain JavaScript, no build step: `main.js`, `manifest.json` and `styles.css`
are the release files.

## License

MIT — see [LICENSE](LICENSE).

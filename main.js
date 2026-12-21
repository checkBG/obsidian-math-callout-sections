'use strict';

const { Plugin, PluginSettingTab, Setting, Modal, Notice } = require('obsidian');

/*
 * Math callout sections
 * ---------------------
 * 1. Позволяет внутри одного blockquote иметь несколько секций:
 *
 *      > [!th]
 *      > текст теоремы
 *      > [!def]
 *      > текст определения
 *      > [!conseq]
 *      > текст следствия
 *
 *    Obsidian понимает только первый [!type] в цитате. Плагин режет
 *    такой callout на несколько соседних callout-ов.
 *
 * 2. Приводит заголовки к виду "Th", "Def", "Th: Холла":
 *    код типа + двоеточие + пользовательский заголовок.
 *
 * 3. Работает и в Reading view (Markdown postprocessor), и в Live
 *    Preview (MutationObserver: Obsidian не вызывает postprocessor
 *    для callout-ов в live preview).
 */

const SUPPORTED = new Set([
  'th', 'theorem', 'lemma', 'lm',
  'def', 'definition',
  'conseq', 'consequence', 'corollary',
  'rem', 'remark',
  'proper', 'property',
  'name', 'notation',
  'fig', 'figure',
  'example',
  'proof',
]);

// Закрывает текущую секцию (например, fig) и возвращает тип
// предыдущей секции — чтобы продолжить proof без нового [!proof].
const END_TYPES = new Set(['end', 'endfig', 'figend', 'end-fig', 'fig-end', 'endfigure']);

// Тип вышестоящего блока → CSS-переменная его цвета.
// Нужно, чтобы fig красился в цвет callout-а над ним.
const COLOR_VAR = {
  th: '--math-th',
  theorem: '--math-th',
  lemma: '--math-th',
  lm: '--math-th',
  def: '--math-def',
  definition: '--math-def',
  conseq: '--math-conseq',
  consequence: '--math-conseq',
  corollary: '--math-conseq',
  rem: '--math-rem',
  remark: '--math-rem',
  proper: '--math-proper',
  property: '--math-proper',
  name: '--math-name',
  notation: '--math-name',
  proof: '--math-proof',
  example: '--math-example',
  fig: '--math-fig',
  figure: '--math-fig',
};

// [!type] | [!type]- | [!type] Title | [!type|metadata] Title
const MARKER_RE = /^\s*\[!\s*([\p{L}\p{N}_-]+)(?:\|([^\]]*))?\][+-]?\s*/u;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOR = '#8b72e8';

function normalizeTag(value) {
  return value.trim().replace(/^\[!(.+)\]$/, '$1').toLowerCase();
}

function normalizeBlock({ name, tag, aliases = [], color }) {
  return {
    name: name.trim().replace(/\s+/g, ' '),
    tag: normalizeTag(tag),
    aliases: aliases.map(normalizeTag),
    color: color.trim().toLowerCase(),
  };
}

function validateBlock(block, others) {
  if (!block.name) return 'Введите название блока.';
  if (!HEX_COLOR.test(block.color)) return 'Введите цвет в формате #8b72e8.';
  if (!block.tag) return 'Введите основной тег.';

  const taken = new Set([...SUPPORTED, ...END_TYPES]);
  for (const other of others) {
    taken.add(other.tag);
    for (const alias of other.aliases) taken.add(alias);
  }
  for (const tag of [block.tag, ...block.aliases]) {
    if (!/^[\p{L}\p{N}_-]+$/u.test(tag)) {
      return 'В тегах и алиасах допустимы только буквы, цифры, дефис и подчёркивание.';
    }
    if (taken.has(tag)) return `Тег [!${tag}] уже используется.`;
    taken.add(tag);
  }
  return '';
}

function colorChannels(hex) {
  return hex.slice(1).match(/../g).map((part) => parseInt(part, 16)).join(', ');
}

function codeFor(type) {
  if (!type) return '';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

module.exports = class MathCalloutSections extends Plugin {
  async onload() {
    this.settings = { ...await this.loadData() };
    const blocks = [];
    if (Array.isArray(this.settings.customBlocks)) {
      for (const raw of this.settings.customBlocks) {
        if (typeof raw?.name !== 'string' || typeof raw.tag !== 'string' || typeof raw.color !== 'string') continue;
        if (raw.aliases !== undefined &&
            (!Array.isArray(raw.aliases) || !raw.aliases.every((a) => typeof a === 'string'))) continue;
        const block = normalizeBlock(raw);
        if (!validateBlock(block, blocks)) blocks.push(block);
      }
    }
    this.setBlocks(blocks);
    this.addSettingTab(new BlockSettingsTab(this.app, this));

    this._pending = new Set();
    this._raf = null;

    // Загрузка картинки, отрисовка формул и переносы строк меняют размеры
    // независимо. Запись ширины откладываем до следующего кадра.
    this.figureTargets = new WeakSet();
    this.figureResize = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const callout = target.closest('.callout');
        if (!target.isConnected || !callout) {
          this.figureResize.unobserve(target);
          this.figureTargets.delete(target);
        } else {
          this.queue(callout);
        }
      }
    });
    this.register(() => this.figureResize.disconnect());

    // Table Extended с включённым handleNativeTable заново разбирает всю
    // секцию с таблицей и превращает callout в обычный <blockquote>.
    // До обработчиков с приоритетом 0 запоминаем исходный узел Obsidian.
    // Его формулы и вложения должны остаться теми же DOM-узлами.
    const nativeCallouts = new WeakMap();
    this.registerMarkdownPostProcessor((el) => {
      const callout = el.firstElementChild;
      if (el.childElementCount !== 1 || !callout.matches('.callout')) return;
      const type = (callout.dataset.callout || '').toLowerCase();
      if (this.supports(type) && callout.querySelector('table')) {
        nativeCallouts.set(el, callout);
      }
    }, -1);

    // Reading view / встроенные рендеры.
    // Важно: обрабатываем синхронно, иначе Better Export PDF успевает
    // скопировать DOM до того, как сработает requestAnimationFrame.
    this.registerMarkdownPostProcessor((el) => {
      try {
        const original = nativeCallouts.get(el);
        if (original) {
          nativeCallouts.delete(el);
          const quote = el.firstElementChild;
          // Маркер перед самой таблицей может стать её <caption>.
          // Проверяем замену узла, не пытаясь прочитать маркер заново.
          if (!original.parentNode && quote?.tagName === 'BLOCKQUOTE') {
            quote.replaceWith(original);
          }
        }
        this.process(el);
      } catch (err) {
        console.error('[math-callout-sections]', err);
      }
    }, 1);

    // Live Preview: Obsidian не вызывает postprocessor, поэтому следим
    // за появлением отрендеренных .callout в DOM.
    this.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (
            (node.matches && node.matches('.callout, .cm-callout, .markdown-rendered')) ||
            (node.querySelector && node.querySelector('.callout'))
          ) {
            this.queue(node);
          } else if (node.closest) {
            const host = node.closest('.callout');
            if (host) this.queue(host);
          }
        }
      }
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
    this.register(() => this.observer.disconnect());

    this.app.workspace.onLayoutReady(() => this.queue(document.body));

    this.register(() => {
      if (this._raf) cancelAnimationFrame(this._raf);
    });
  }

  setBlocks(blocks) {
    this.settings.customBlocks = blocks;
    this.customByTag = new Map();
    for (const block of blocks) {
      for (const tag of [block.tag, ...block.aliases]) {
        this.customByTag.set(tag, block);
      }
    }
  }

  supports(type) {
    return SUPPORTED.has(type) || this.customByTag.has(type);
  }

  queue(root) {
    if (!root || !root.querySelectorAll) return;
    this._pending.add(root);
    if (this._raf) return;

    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      const roots = Array.from(this._pending);
      this._pending.clear();
      for (const r of roots) {
        try {
          this.process(r);
        } catch (err) {
          console.error('[math-callout-sections]', err);
        }
      }
    });
  }

  process(root) {
    const list = [];
    if (typeof root.matches === 'function' && root.matches('.callout')) {
      list.push(root);
    }
    root.querySelectorAll('.callout').forEach((c) => list.push(c));

    // Сначала самые вложенные, чтобы внешний callout видел готовые
    // секции вложенного.
    for (let i = list.length - 1; i >= 0; i--) {
      this.processCallout(list[i]);
    }
  }

  processCallout(callout) {
    const type = (callout.getAttribute('data-callout') || '').toLowerCase();
    if (!this.supports(type)) return;
    this.styleCustomBlock(callout, type);

    const figure = type === 'fig' || type === 'figure';
    if (!figure) this.normalizeTitle(callout, type);
    // Сначала отделяем секции, чтобы их текст не попал в высоту пояснения.
    if (callout.dataset.mcProcessed !== '1') this.splitSections(callout, type);
    if (figure) this.prepareFigure(callout);
  }

  splitSections(callout, type) {
    const content = this.directChild(callout, '.callout-content');
    const titleEl = this.directChild(callout, '.callout-title');
    if (!content || !titleEl) return;

    // Важно: если маркеров нет, вообще не трогаем содержимое.
    // collectUnits() перестраивает DOM, поэтому сначала проверяем
    // наличие маркеров «на чтение».
    if (!this.hasMarkers(content)) return;

    const units = this.collectUnits(content);
    if (!units.length) return;

    const sections = [];
    const outerType = type;
    // Стек активных не-fig секций. fig — временный блок поверх
    // текущей секции: он не добавляется в стек, а [!end] просто
    // возвращает к секции под ним.
    const stack = type === 'fig' || type === 'figure' ? [] : [type];
    let current = {
      type,
      metadata: '',
      units: [],
    };

    let found = false;

    for (const unit of units) {
      const marker = this.matchMarker(unit);
      if (marker) {
        found = true;
        sections.push(current);

        if (END_TYPES.has(marker.type)) {
          // Закрываем текущую секцию. fig не лежит в стеке,
          // поэтому его закрытие просто возвращает к секции под ним.
          if (current.type !== 'fig' && current.type !== 'figure') {
            stack.pop();
          }

          const resumeType = stack[stack.length - 1] || outerType;
          current = {
            type: resumeType,
            metadata: '',
            continuation: true,
            units: [],
          };
        } else {
          if (marker.type !== 'fig' && marker.type !== 'figure') {
            stack.push(marker.type);
          }
          this.stripMarker(unit, marker.prefixLength);
          current = {
            type: marker.type,
            titleNodes: Array.from(unit.childNodes),
            metadata: marker.metadata || '',
            units: [],
          };
        }
      } else {
        current.units.push(unit);
      }
    }

    sections.push(current);

    // Пустые continuation-секции (например, [!end] в самом конце) не нужны.
    const finalSections = sections.filter((s) => !s.continuation || s.units.length > 0);

    // Страховка: если маркера нет или резать нечего — возвращаем
    // содержимое на место, ничего не теряем.
    if (!found || finalSections.length < 2) {
      this.clear(content);
      content.append(...units);
      return;
    }

    callout.dataset.mcProcessed = '1';
    callout.classList.add('mc-section');
    callout.classList.remove('is-collapsed', 'is-collapsible');
    callout.removeAttribute('data-callout-fold');

    // Первая секция остаётся в исходном callout-е.
    const first = finalSections.shift();
    this.clear(content);
    content.append(...first.units);

    // Остальные секции — клоны исходной оболочки.
    let previous = callout;
    for (const sec of finalSections) {
      const el = this.buildSection(callout, sec);
      previous.after(el);
      if (sec.type === 'fig' || sec.type === 'figure') {
        this.prepareFigure(el);
      }
      previous = el;
    }

    // QED только у последней proof-секции.
    if ((previous.getAttribute('data-callout') || '').toLowerCase() === 'proof') {
      previous.classList.add('mc-qed');
    }
  }

  styleCustomBlock(callout, type) {
    const block = this.customByTag.get(type);
    if (block) {
      callout.classList.add('mc-custom');
      callout.style.setProperty('--callout-color', colorChannels(block.color));
    } else if (callout.classList.contains('mc-custom')) {
      // Клон оболочки пользовательского блока может стать обычной секцией.
      callout.classList.remove('mc-custom');
      callout.style.removeProperty('--callout-color');
    }
  }

  inheritColorFromPrevious(callout) {
    let prev = this.findPreviousCallout(callout);

    // fig не должен наследовать цвет предыдущего fig —
    // ищем последний не-fig callout выше.
    while (prev) {
      const t = (prev.getAttribute('data-callout') || '').toLowerCase();
      if (t !== 'fig' && t !== 'figure') break;
      prev = this.findPreviousCallout(prev);
    }

    const prevType =
      prev && prev.classList && prev.classList.contains('callout')
        ? (prev.getAttribute('data-callout') || '').toLowerCase()
        : '';

    const custom = this.customByTag.get(prevType);
    const token = COLOR_VAR[prevType];

    if (custom || token) {
      callout.style.setProperty('--callout-color', custom ? colorChannels(custom.color) : `var(${token})`);
      callout.dataset.mcFigColor = '1';
    } else if (callout.dataset.mcFigColor === '1') {
      callout.style.removeProperty('--callout-color');
      delete callout.dataset.mcFigColor;
    }
  }

  /*
   * Ищет предыдущий callout с учётом того, что в Live Preview
   * callout-ы обёрнуты в .cm-embed-block.
   */
  findPreviousCallout(callout) {
    let node = callout;

    while (node) {
      let prev = node.previousElementSibling;

      while (prev) {
        if (prev.classList && prev.classList.contains('callout')) return prev;

        const inner = prev.querySelector ? prev.querySelectorAll('.callout') : null;
        if (inner && inner.length) return inner[inner.length - 1];

        prev = prev.previousElementSibling;
      }

      const wrapper = node.closest ? node.closest('.cm-embed-block') : null;
      if (wrapper && wrapper !== node) {
        node = wrapper;
        continue;
      }

      break;
    }

    return null;
  }

  prepareFigure(callout) {
    this.inheritColorFromPrevious(callout);
    this.prepareFigureContent(callout);
    const meta = (callout.getAttribute('data-callout-metadata') || '').trim();
    const size = meta ? this.parseFigureSize(meta.split('|')[0]) : this.autoFigureWidth(callout);
    if (size) callout.style.setProperty('--math-fig-width', size);
    else callout.style.removeProperty('--math-fig-width');
  }

  autoFigureWidth(callout) {
    const content = this.directChild(callout, '.callout-content');
    const media = content?.firstElementChild;
    if (!media || callout.dataset.mcFigure !== '1') return null;

    const embed = media.matches('.internal-embed') ? media : media.querySelector('.internal-embed');
    const image = media.matches('img') ? media : media.querySelector('img');
    // Явная ширина в ![[файл.png|300]] имеет приоритет над подбором.
    const width = embed?.getAttribute('width') || image?.getAttribute('width');
    if (width && /^\d+$/.test(width)) return width + 'px';
    if (!image || !media.nextElementSibling) return null;

    // Одна ячейка с собственной высотой, не растянутой высотой рисунка.
    let caption = media.nextElementSibling;
    if (!caption.classList.contains('mc-fig-caption')) {
      caption = content.ownerDocument.createElement('div');
      caption.className = 'mc-fig-caption';
      while (media.nextSibling) caption.appendChild(media.nextSibling);
      content.appendChild(caption);
    }

    for (const target of [caption, image]) {
      if (this.figureTargets.has(target)) continue;
      this.figureTargets.add(target);
      this.figureResize.observe(target);
    }

    if (!image.naturalWidth || !image.naturalHeight) return null;
    const height = caption.getBoundingClientRect().height;
    if (!height) return null;
    const desired = Math.max(1, Math.round(height * image.naturalWidth / image.naturalHeight));
    // Половину доступной ширины после вычета зазора оставляем тексту.
    return `min(${desired}px, (100% - var(--math-fig-gap)) / 2)`;
  }

  parseFigureSize(raw) {
    const s = (raw || '').trim().toLowerCase();
    if (!s) return null;

    // 40% — проценты
    if (/^\d*\.?\d+%$/.test(s)) return s;

    // 0.4 → 40%, 300 → 300px, 20em/30vw/120px — как есть
    if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) {
      const n = parseFloat(s);
      return n <= 1 ? `${Math.round(n * 1000) / 10}%` : `${n}px`;
    }

    if (/^(?:\d+(?:\.\d+)?|\.\d+)(px|em|rem|ch|vw|vh)$/.test(s)) return s;

    return null;
  }

  /*
   * Приводит содержимое fig-блока к виду:
   *   <div class="mc-fig-media">картинка</div>
   *   <div class="mc-fig-text">пояснение</div>
   * ...
   * Это нужно, если картинка и текст находятся в одном абзаце.
   */
  prepareFigureContent(callout) {
    if (callout.dataset.mcFigure === '1') return;

    const content = this.directChild(callout, '.callout-content');
    if (!content) return;

    const mediaSelector =
      'img, .internal-embed, .media-embed, .image-embed, video, iframe, canvas';
    const media = content.querySelector(mediaSelector);
    if (!media) return;

    let block = media;
    while (block.parentNode && block.parentNode !== content) {
      block = block.parentNode;
    }
    if (!block || block.parentNode !== content) block = media;

    // Картинка сама является блоком — просто поднимаем её наверх.
    if (block === media) {
      if (content.firstElementChild !== block) {
        content.insertBefore(block, content.firstChild);
      }
      callout.dataset.mcFigure = '1';
      return;
    }

    const anchor = media.closest ? media.closest('a') : null;
    const mediaNode = anchor && block.contains(anchor) ? anchor : media;

    const onlyMedia = this.blockHasOnlyMedia(block, media);
    const isFirst = content.firstElementChild === block;

    if (isFirst && onlyMedia) {
      callout.dataset.mcFigure = '1';
      return;
    }

    const mediaBox = document.createElement('div');
    mediaBox.className = 'mc-fig-media';
    mediaBox.appendChild(mediaNode);

    const textBox = document.createElement('div');
    textBox.className = 'mc-fig-text';

    const rest = Array.from(block.childNodes);
    while (rest.length && this.isBlankNode(rest[0])) rest.shift();
    while (rest.length && this.isBlankNode(rest[rest.length - 1])) rest.pop();
    rest.forEach((node) => textBox.appendChild(node));

    const next = block.nextSibling;
    block.parentNode.removeChild(block);

    content.insertBefore(mediaBox, content.firstChild);

    if (textBox.childNodes.length) {
      if (isFirst) {
        content.insertBefore(textBox, mediaBox.nextSibling);
      } else if (next && next.parentNode === content) {
        content.insertBefore(textBox, next);
      } else {
        content.appendChild(textBox);
      }
    }

    callout.dataset.mcFigure = '1';
  }

  blockHasOnlyMedia(block, media) {
    for (const node of Array.from(block.childNodes)) {
      if (node === media) continue;

      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === 'BR') continue;
        if (node.contains && node.contains(media)) continue;
        return false;
      }

      if (node.nodeType === Node.TEXT_NODE && !node.data.trim()) continue;

      return false;
    }
    return true;
  }

  isBlankNode(node) {
    if (node.nodeType === Node.TEXT_NODE) return !node.data.trim();

    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.tagName === 'BR') return true;
      if (!node.textContent.trim()) {
        return !node.querySelector(
          'img, video, iframe, canvas, .internal-embed, .math, mjx-container'
        );
      }
    }

    return false;
  }

  normalizeTitle(callout, type) {
    const titleEl = this.directChild(callout, '.callout-title');
    if (!titleEl) return;

    const inner = titleEl.querySelector('.callout-title-inner');
    if (!inner) return;

    const custom = this.customByTag.get(type);
    const code = custom?.name || codeFor(type);
    const text = (inner.textContent || '').replace(/\s+/g, ' ').trim();

    // При отсутствии подписи Obsidian сам подставляет тег, заменяя дефисы пробелами.
    if (!inner.childElementCount) {
      const defaultTitle = codeFor(type.replace(/-/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!text || (custom && text === defaultTitle)) {
        if (text !== code) inner.textContent = code;
        return;
      }
    }
    if (text === code || text.startsWith(code + ':')) return;

    // Сохраняем возможную разметку в заголовке: не перезаписываем
    // содержимое, а просто добавляем "Th: " в начало.
    inner.insertBefore(document.createTextNode(code + ': '), inner.firstChild);
  }

  buildSection(source, sec) {
    const el = source.cloneNode(false);

    el.dataset.callout = sec.type;
    this.styleCustomBlock(el, sec.type);
    el.dataset.mcProcessed = '1';
    el.classList.add('mc-section');
    el.classList.remove('is-collapsed', 'is-collapsible');
    if (sec.metadata) {
      el.setAttribute('data-callout-metadata', sec.metadata);
    } else {
      el.removeAttribute('data-callout-metadata');
    }
    el.removeAttribute('data-callout-fold');

    const content = document.createElement('div');
    content.className = 'callout-content';
    content.append(...sec.units);

    if (sec.continuation) {
      el.classList.add('mc-cont');
      el.append(content);
    } else {
      const title = document.createElement('div');
      title.className = 'callout-title';

      const inner = document.createElement('div');
      inner.className = 'callout-title-inner';
      // Переносим исходные узлы: MathJax мог уже обработать .math или ещё
      // только запланировать отрисовку именно в этих элементах.
      inner.append(...sec.titleNodes);

      title.append(inner);
      el.append(title, content);
      this.normalizeTitle(el, sec.type);
    }

    return el;
  }

  /*
   * Превращает содержимое callout-а в плоский список "юнитов".
   * Прямые <p> разбиваются на строки (по <br>), чтобы можно было
   * найти строку-маркер внутри одного абзаца.
   */
  collectUnits(content) {
    const units = [];

    for (const node of Array.from(content.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'P') {
        units.push(...this.explodeParagraph(node));
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        // Списки, блоки кода, формулы, вложенные callout-ы и т.п.
        units.push(node);
      } else if (node.nodeType === Node.TEXT_NODE && node.data.trim()) {
        const line = document.createElement('div');
        line.className = 'mc-line mc-line-first';
        line.appendChild(node);
        units.push(line);
      }
    }

    return units.filter((u) => {
      if (!u.classList || !u.classList.contains('mc-line')) return true;
      return (
        u.textContent.trim() !== '' ||
        !!u.querySelector('img, svg, video, audio, iframe, mjx-container, .internal-embed, .math')
      );
    });
  }

  explodeParagraph(p) {
    const lines = [];
    let nodes = [];

    const pushLine = (isFirst) => {
      const line = document.createElement('div');
      line.className = 'mc-line' + (isFirst ? ' mc-line-first' : '');
      nodes.forEach((n) => line.appendChild(n));
      lines.push(line);
      nodes = [];
    };

    let isFirst = true;

    for (const node of Array.from(p.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        pushLine(isFirst);
        isFirst = false;
      } else if (node.nodeType === Node.TEXT_NODE && node.data.includes('\n')) {
        const parts = node.data.split('\n');
        parts.forEach((part, index) => {
          if (index > 0) {
            pushLine(isFirst);
            isFirst = false;
          }
          if (part) nodes.push(document.createTextNode(part));
        });
      } else {
        nodes.push(node);
      }
    }

    pushLine(isFirst);
    return lines;
  }

  matchMarker(unit) {
    if (!this.isLineLike(unit)) return null;

    // Строка вида `[!def]` внутри inline-code или ссылки — не маркер.
    const lead = unit.firstElementChild;
    if (
      lead &&
      (lead.tagName === 'CODE' || lead.tagName === 'A') &&
      lead.textContent.includes('[!')
    ) {
      return null;
    }

    return this.parseMarkerText(unit.textContent);
  }

  isLineLike(el) {
    if (el.matches && el.matches('ul, ol, li, table, pre, blockquote, .callout')) {
      return false;
    }
    return !el.querySelector('p, ul, ol, li, table, pre, blockquote, .callout');
  }

  parseMarkerText(text) {
    const m = (text || '').match(MARKER_RE);
    if (!m) return null;

    const type = m[1].toLowerCase();
    if (!this.supports(type) && !END_TYPES.has(type)) return null;

    return { type, metadata: (m[2] || '').trim(), prefixLength: m[0].length };
  }

  // Маркер может занимать несколько текстовых узлов. Удаляем только
  // префикс, сохраняя формулы, ссылки и выделение в оставшейся части.
  stripMarker(unit, length) {
    while (length > 0 && unit.firstChild) {
      const node = unit.firstChild;
      const size = node.textContent.length;
      if (size <= length) {
        node.remove();
        length -= size;
      } else {
        if (node.nodeType === Node.TEXT_NODE) node.deleteData(0, length);
        else this.stripMarker(node, length);
        break;
      }
    }
  }

  textHasMarker(text) {
    if (this.parseMarkerText(text)) return true;
    if (typeof text === 'string' && text.includes('\n')) {
      return text.split('\n').some((line) => !!this.parseMarkerText(line));
    }
    return false;
  }

  /*
   * Проверка «на чтение»: есть ли в содержимом строки-маркеры.
   * Нужна, чтобы не перестраивать DOM у обычных вложенных callout-ов.
   */
  hasMarkers(content) {
    for (const child of Array.from(content.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (this.parseMarkerText(child.data)) return true;
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;

      if (child.tagName === 'P') {
        let line = '';
        for (const node of Array.from(child.childNodes)) {
          if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
            if (this.textHasMarker(line)) return true;
            line = '';
          } else {
            line += node.textContent || '';
          }
        }
        if (this.textHasMarker(line)) return true;
      } else if (this.isLineLike(child) && this.textHasMarker(child.textContent)) {
        return true;
      }
    }
    return false;
  }

  directChild(parent, selector) {
    for (const child of parent.children) {
      if (child.matches(selector)) return child;
    }
    return null;
  }

  clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }
};

class BlockSettingsTab extends PluginSettingTab {
  display() {
    const root = this.containerEl;
    root.empty();
    new Setting(root)
      .setName('Свои блоки')
      .setDesc('Основной тег и его алиасы показывают один и тот же блок.')
      .addButton((button) => button.setButtonText('Добавить блок').setCta()
        .onClick(() => new BlockEditor(this).open()));

    for (const block of this.plugin.settings.customBlocks) {
      const tags = [block.tag, ...block.aliases].map((tag) => `[!${tag}]`);
      const row = new Setting(root)
        .setName(block.name)
        .setDesc(tags.join('  '))
        .addExtraButton((button) => button.setIcon('pencil').setTooltip('Изменить')
          .onClick(() => new BlockEditor(this, block).open()))
        .addExtraButton((button) => button.setIcon('trash-2').setTooltip('Удалить')
          .onClick(() => this.confirmDelete(block)));
      row.nameEl.createSpan({ cls: 'mc-color-swatch', prepend: true }).style.backgroundColor = block.color;
    }
  }

  confirmDelete(block) {
    const modal = new Modal(this.app);
    modal.titleEl.textContent = `Удалить блок «${block.name}»?`;
    modal.contentEl.createEl('p', {
      text: 'Теги останутся в заметках. Плагин перестанет применять к ним название и цвет блока.',
    });
    new Setting(modal.contentEl)
      .addButton((button) => button.setButtonText('Отмена').onClick(() => modal.close()))
      .addButton((button) => button.setButtonText('Удалить').setWarning()
        .onClick(() => this.save(modal, button, block, null)));
    modal.open();
  }

  async save(modal, button, previous, next) {
    const { plugin } = this;
    const blocks = [...plugin.settings.customBlocks];
    const index = previous ? blocks.indexOf(previous) : blocks.length;
    if (index < 0) return;
    if (next) blocks[index] = next;
    else blocks.splice(index, 1);

    button.setDisabled(true);
    try {
      await plugin.saveData({ ...plugin.settings, customBlocks: blocks });
    } catch (error) {
      console.error('[math-callout-sections]', error);
      new Notice('Не удалось сохранить настройки блока.');
      button.setDisabled(false);
      return;
    }
    plugin.setBlocks(blocks);
    modal.close();
    this.display();
    // Заново отрисовать открытые заметки, включая уже разделённые секции.
    this.app.workspace.trigger('post-processor-change');
  }
}

class BlockEditor extends Modal {
  constructor(tab, block) {
    super(tab.app);
    this.tab = tab;
    this.block = block;
  }

  onOpen() {
    const { block, tab } = this;
    this.titleEl.textContent = block ? 'Изменить блок' : 'Новый блок';
    const form = this.contentEl.createEl('form', { cls: 'mc-block-form' });
    const preview = form.createDiv({ cls: 'callout mc-custom mc-block-preview' });
    const heading = preview.createDiv({ cls: 'callout-title' });
    const example = preview.createEl('code');

    const field = (label, placeholder, initial, description) => {
      const setting = new Setting(form).setName(label);
      if (description) setting.setDesc(description);
      let input;
      setting.addText((text) => {
        input = text.inputEl;
        input.setAttribute('aria-label', label);
        text.setPlaceholder(placeholder).setValue(initial || '');
      });
      return input;
    };
    const name = field('Название', 'Аксиома', block?.name);
    const tag = field('Тег', 'ax', block?.tag, 'Например, ax или [!ax]. Регистр не важен.');
    const aliases = field('Алиасы', 'axiom, акс', block?.aliases.join(', '), 'Необязательно. Разделяйте запятыми или пробелами.');

    let picker, hex;
    new Setting(form).setName('Цвет')
      .addColorPicker((color) => {
        picker = color.colorPickerEl;
        picker.setAttribute('aria-label', 'Цвет');
        color.setValue(block?.color || DEFAULT_COLOR);
      })
      .addText((text) => {
        hex = text.inputEl;
        hex.classList.add('mc-hex');
        hex.setAttribute('aria-label', 'Цвет в формате HEX');
        text.setValue(picker.value);
      });

    const error = form.createDiv({ cls: 'mc-block-error', attr: { role: 'alert' } });
    let save;
    new Setting(form)
      .addButton((button) => {
        button.buttonEl.type = 'button';
        button.setButtonText('Отмена').onClick(() => this.close());
      })
      .addButton((button) => {
        save = button.setButtonText(block ? 'Сохранить' : 'Создать блок').setCta();
        button.buttonEl.type = 'submit';
      });

    const updatePreview = () => {
      heading.textContent = name.value.trim() || 'Аксиома';
      example.textContent = `> [!${normalizeTag(tag.value) || 'ax'}]`;
      preview.style.setProperty('--callout-color', colorChannels(picker.value));
      error.textContent = '';
    };
    form.addEventListener('input', (event) => {
      if (event.target === picker) hex.value = picker.value;
      if (event.target === hex && HEX_COLOR.test(hex.value.trim())) picker.value = hex.value.trim();
      updatePreview();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (save.buttonEl.disabled) return;
      const next = normalizeBlock({
        name: name.value,
        tag: tag.value,
        aliases: aliases.value.split(/[,;\s]+/).filter(Boolean),
        color: hex.value,
      });
      const others = tab.plugin.settings.customBlocks.filter((item) => item !== block);
      error.textContent = validateBlock(next, others);
      if (!error.textContent) tab.save(this, save, block, next);
    });
    updatePreview();
    name.focus();
  }
}

/* nosourcemap */

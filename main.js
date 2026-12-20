'use strict';

const { Plugin } = require('obsidian');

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
const MARKER_RE = /^\[!\s*([A-Za-zА-Яа-яЁё0-9_-]+)(?:\|([^\]]*))?\]([+-]?)\s*([\s\S]*)$/;

function codeFor(type) {
  if (!type) return '';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function formatTitle(type, custom) {
  const code = codeFor(type);
  const title = (custom || '').replace(/\s+/g, ' ').trim();
  if (!title || title === code) return code;
  if (title.startsWith(code + ':')) return title;
  return code + ': ' + title;
}

module.exports = class MathCalloutSections extends Plugin {
  onload() {
    this._pending = new Set();
    this._raf = null;

    // Table Extended с включённым handleNativeTable заново разбирает всю
    // секцию с таблицей и превращает callout в обычный <blockquote>.
    // До обработчиков с приоритетом 0 запоминаем исходный узел Obsidian.
    // Его формулы и вложения должны остаться теми же DOM-узлами.
    const nativeCallouts = new WeakMap();
    this.registerMarkdownPostProcessor((el) => {
      const callout = el.firstElementChild;
      if (el.childElementCount !== 1 || !callout.matches('.callout')) return;
      const type = (callout.dataset.callout || '').toLowerCase();
      if (SUPPORTED.has(type) && callout.querySelector('table')) {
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
    if (!SUPPORTED.has(type)) return;

    if (type === 'fig' || type === 'figure') {
      this.inheritColorFromPrevious(callout);
      this.applyFigureSettings(callout);
      this.prepareFigureContent(callout);
    } else {
      this.normalizeTitle(callout, type);
    }

    if (callout.dataset.mcProcessed === '1') return;

    const content = this.directChild(callout, '.callout-content');
    const titleEl = this.directChild(callout, '.callout-title');
    if (!content || !titleEl) return;

    // Важно: если маркеров нет, вообще не трогаем содержимое.
    // collectUnits() перестраивает DOM, поэтому сначала проверяем
    // наличие маркеров «на чтение».
    if (!this.hasMarkers(content)) return;

    const units = this.collectUnits(content);
    if (!units.length) return;

    const titleInner = titleEl.querySelector('.callout-title-inner');
    const sections = [];
    const outerType = type;
    // Стек активных не-fig секций. fig — временный блок поверх
    // текущей секции: он не добавляется в стек, а [!end] просто
    // возвращает к секции под ним.
    const stack = type === 'fig' || type === 'figure' ? [] : [type];
    let current = {
      type,
      title: (titleInner ? titleInner.textContent : '') || '',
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
            title: '',
            metadata: '',
            continuation: true,
            units: [],
          };
        } else {
          if (marker.type !== 'fig' && marker.type !== 'figure') {
            stack.push(marker.type);
          }
          current = {
            type: marker.type,
            title: marker.title || '',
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
        this.inheritColorFromPrevious(el);
        this.applyFigureSettings(el);
        this.prepareFigureContent(el);
      }
      previous = el;
    }

    // QED только у последней proof-секции.
    if ((previous.getAttribute('data-callout') || '').toLowerCase() === 'proof') {
      previous.classList.add('mc-qed');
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

    const token = COLOR_VAR[prevType];

    if (token) {
      callout.style.setProperty('--callout-color', `var(${token})`);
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

  applyFigureSettings(callout) {
    callout.style.removeProperty('--math-fig-width');

    const meta = (callout.getAttribute('data-callout-metadata') || '').trim();
    if (!meta) return;

    const first = meta.split('|')[0].trim();
    const size = this.parseFigureSize(first);
    if (size) callout.style.setProperty('--math-fig-width', size);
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

    const code = codeFor(type);
    const text = (inner.textContent || '').replace(/\s+/g, ' ').trim();

    if (!text || text === code || text.startsWith(code + ':')) return;

    // Сохраняем возможную разметку в заголовке: не перезаписываем
    // содержимое, а просто добавляем "Th: " в начало.
    inner.insertBefore(document.createTextNode(code + ': '), inner.firstChild);
  }

  buildSection(source, sec) {
    const el = source.cloneNode(false);

    el.dataset.callout = sec.type;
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
      inner.textContent = formatTitle(sec.type, sec.title);

      title.append(inner);
      el.append(title, content);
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
    const normalized = (text || '').replace(/\u00a0/g, ' ').trim();
    const m = normalized.match(MARKER_RE);
    if (!m) return null;

    const type = m[1].toLowerCase();
    if (!SUPPORTED.has(type) && !END_TYPES.has(type)) return null;

    return { type, metadata: (m[2] || '').trim(), title: (m[4] || '').trim() };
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

/* nosourcemap */

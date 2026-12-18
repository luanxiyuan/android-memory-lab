import { english } from './translations.js';
export const normalizeLanguage = value => value === 'en' ? 'en' : 'zh';
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const phrases = new RegExp(Object.keys(english).sort((a, b) => b.length - a.length).map(escapeRegex).join('|'), 'g');
// Only call on application-owned copy or diagnostics, never on user-entered content.
export function translate(value, language = 'zh') {
  const text = String(value ?? '');
  if (normalizeLanguage(language) !== 'en') return text;
  const translated = english[text] ?? text.replace(phrases, phrase => english[phrase]);
  return translated.replace(/[；：。，]/g, mark => ({ '；': '; ', '：': ': ', '。': '.', '，': ', ' }[mark]));
}
export function translator(language) {
  const t = value => translate(value, language);
  // Translate literal parts only. Interpolated values (names, notes, paths) stay intact.
  const tr = (parts, ...values) => parts.reduce((out, part, i) => out + t(part) + (i < values.length ? values[i] : ''), '');
  return { t, tr };
}
export function localizeScenario(scenario, language) {
  const { t } = translator(language);
  return { ...scenario, title: t(scenario.title), target: t(scenario.target), steps: scenario.steps.map(t), tip: t(scenario.tip) };
}
export function bindStaticTranslations(root = document) {
  const textNodes = [], attributes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest('script, style, #language')) continue;
    if (node.textContent.trim()) textNodes.push([node, node.textContent]);
  }
  for (const element of root.querySelectorAll('[placeholder], [aria-label]')) {
    for (const attribute of ['placeholder', 'aria-label']) {
      if (element.hasAttribute(attribute)) attributes.push([element, attribute, element.getAttribute(attribute)]);
    }
  }
  return language => {
    for (const [node, source] of textNodes) if (node.isConnected) node.textContent = translate(source, language);
    for (const [element, attribute, source] of attributes) if (element.isConnected) element.setAttribute(attribute, translate(source, language));
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
    document.title = language === 'en' ? 'Android Memory Lab' : 'Android 内存验证台';
  };
}

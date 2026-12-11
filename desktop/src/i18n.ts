import { setCurrentLanguage, translate, type Language } from '../../frontend/src/i18n/core';

const ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'alt'];

export function startNativeI18n() {
  const language: Language = window.localStorage.getItem('mc_language') === 'en' ? 'en' : 'zh';
  setCurrentLanguage(language);
  const localize = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      if (node instanceof Text && language === 'en') {
        const translated = translate(node.nodeValue?.trim() ?? '');
        if (translated !== node.nodeValue?.trim()) node.nodeValue = translated;
      }
      if (node instanceof Element && language === 'en') {
        for (const name of ATTRIBUTES) {
          const value = node.getAttribute(name);
          if (value) node.setAttribute(name, translate(value));
        }
      }
      node = walker.nextNode();
    }
  };
  localize(document.body);
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'characterData' && mutation.target instanceof Text && language === 'en') {
        const value = mutation.target.nodeValue?.trim() ?? '';
        mutation.target.nodeValue = translate(value);
      }
      if (mutation.type === 'attributes' && mutation.target instanceof Element && language === 'en') {
        for (const name of ATTRIBUTES) {
          const value = mutation.target.getAttribute(name);
          if (value) mutation.target.setAttribute(name, translate(value));
        }
      }
      mutation.addedNodes.forEach(localize);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  window.addEventListener('beforeunload', () => observer.disconnect());
}

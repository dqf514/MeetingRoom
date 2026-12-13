import { useEffect, useRef } from 'react';
import { translate, type Language } from './core';

type TrackedValue = { source: string; last: string };
const ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'alt'];

function translated(source: string, language: 'zh' | 'en'): string {
  if (language === 'zh') return source;
  const match = source.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return match ? `${match[1]}${translate(match[2], {}, language)}${match[3]}` : source;
}

export function I18nObserver({ language }: { language: Language }) {
  const textValues = useRef(new WeakMap<Text, TrackedValue>());
  const attributeValues = useRef(new WeakMap<Element, Map<string, TrackedValue>>());

  useEffect(() => {
    function localizeText(node: Text) {
      if (node.parentElement?.closest('script,style')) return;
      const current = node.nodeValue ?? '';
      const tracked = textValues.current.get(node);
      const source = tracked && tracked.last === current ? tracked.source : current;
      const target = translated(source, language);
      if (current !== target) node.nodeValue = target;
      textValues.current.set(node, { source, last: target });
    }

    function localizeElement(element: Element) {
      for (const name of ATTRIBUTES) {
        const current = element.getAttribute(name);
        if (current === null) continue;
        const values = attributeValues.current.get(element) ?? new Map<string, TrackedValue>();
        const tracked = values.get(name);
        const source = tracked && tracked.last === current ? tracked.source : current;
        const target = translated(source, language);
        if (current !== target) element.setAttribute(name, target);
        values.set(name, { source, last: target });
        attributeValues.current.set(element, values);
      }
    }

    function walk(root: Node) {
      if (root instanceof Text) localizeText(root);
      if (root instanceof Element) localizeElement(root);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let current = walker.nextNode();
      while (current) {
        if (current instanceof Text) localizeText(current);
        else if (current instanceof Element) localizeElement(current);
        current = walker.nextNode();
      }
    }

    walk(document.body);
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'characterData' && mutation.target instanceof Text) localizeText(mutation.target);
        if (mutation.type === 'attributes' && mutation.target instanceof Element) localizeElement(mutation.target);
        mutation.addedNodes.forEach(walk);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
    return () => observer.disconnect();
  }, [language]);

  return null;
}

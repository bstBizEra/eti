// Lao for authentik's eTI flow pages until authentik ships Lao (README.md).
// Caddy adds this script to the four eTI flow pages. It adds "ລາວ" to authentik's
// language menu and swaps authentik's exact English text for the reviewed strings in
// lo.json. Text it does not know stays English. Same origin only; no eval, no HTML.
(() => {
  const KEY = 'eti.broker.lang';
  const here = new URL(location.href);
  const wanted = () => {
    const asked = here.searchParams.get('eti_lang');
    if (asked === 'lo' || asked === 'en') localStorage.setItem(KEY, asked);
    const stored = localStorage.getItem(KEY);
    if (stored) return stored;
    // eTI's sign-in link sends ui_locales=lo when the app is in Lao (server/auth.ts).
    const next = new URLSearchParams(here.searchParams.get('next')?.split('?')[1] ?? '');
    if (/^lo\b/.test(next.get('ui_locales') ?? '')) return 'lo';
    return /^lo\b/i.test(navigator.language) ? 'lo' : 'en';
  };
  const lao = wanted() === 'lo';
  const go = (locale) => {
    const url = new URL(location.href);
    url.searchParams.delete('eti_lang');
    url.searchParams.set('locale', locale);
    location.replace(url);
  };
  // Lao is translated from authentik's English, so authentik must render English.
  if (lao && !/^en\b/i.test(document.documentElement.lang) && !here.searchParams.has('locale'))
    return go('en');

  let lo = new Map();
  const ATTRS = ['placeholder', 'aria-label', 'title', 'label'];
  const swap = (text) => {
    const key = text.trim();
    const value = key && lo.get(key);
    return value ? text.replace(key, value) : null;
  };
  const translate = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    // The root itself is a document or shadow root, not an element: start below it.
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        const parent = node.parentElement;
        if (!parent || parent.closest('script,style')) continue;
        const value = swap(node.data);
        if (value) {
          node.data = value;
          parent.lang = 'lo';
        }
        continue;
      }
      for (const name of ATTRS) {
        const value = node.hasAttribute(name) && swap(node.getAttribute(name));
        if (value) node.setAttribute(name, value);
      }
      if (node.shadowRoot) watch(node.shadowRoot);
    }
  };

  const menus = new WeakSet();
  const addLao = (select) => {
    if (menus.has(select)) return;
    menus.add(select);
    if (![...select.options].some((o) => o.value === 'lo')) {
      const option = new Option('ລາວ', 'lo');
      option.lang = 'lo';
      // Right after English, not at the end of authentik's long list.
      const en = [...select.options].findIndex((o) => o.value === 'en');
      select.add(option, en + 1);
    }
    if (lao) select.value = 'lo';
    select.addEventListener(
      'change',
      (event) => {
        if (select.value !== 'lo' && !lao) return; // authentik's own languages, as before
        event.stopImmediatePropagation();
        localStorage.setItem(KEY, select.value === 'lo' ? 'lo' : 'en');
        go(select.value === 'lo' ? 'en' : select.value);
      },
      true,
    );
  };
  const findMenus = (root) => {
    for (const select of root.querySelectorAll('select'))
      if ([...select.options].some((o) => o.value === 'en')) addLao(select);
  };

  const roots = new Set();
  let queued = false;
  const scan = () => {
    queued = false;
    for (const root of roots) {
      if (lao) translate(root);
      findMenus(root);
    }
    // authentik's tab title is "<flow title> - <brand title>".
    if (lao)
      document.title = document.title
        .split(' - ')
        .map((p) => lo.get(p) ?? p)
        .join(' - ');
  };
  const queue = () => {
    if (!queued) ((queued = true), requestAnimationFrame(scan));
  };
  const watch = (root) => {
    if (roots.has(root)) return;
    roots.add(root);
    new MutationObserver(queue).observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
    queue();
  };

  const start = () => {
    if (lao) document.documentElement.lang = 'lo';
    watch(document);
    // Shadow roots appear as authentik renders; each scan picks up new ones.
    const walkHosts = (root) => {
      for (const el of root.querySelectorAll('*')) if (el.shadowRoot) watch(el.shadowRoot);
    };
    new MutationObserver(() => [...roots].forEach(walkHosts)).observe(document, {
      childList: true,
      subtree: true,
    });
    [...roots].forEach(walkHosts);
  };
  if (!lao) return start();
  fetch('/eti-brand/i18n/lo.json', { credentials: 'omit' })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((data) => (lo = new Map(data.strings.map((s) => [s.en, s.lo]))))
    .catch(() => {}) // English stays when the file cannot load
    .finally(start);
})();

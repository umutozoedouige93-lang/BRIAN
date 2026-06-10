(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const state = {
    guidance: null,
    faqs: null
  };

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '<')
      .replaceAll('>', '>')
      .replaceAll('"', '"')
      .replaceAll("'", '&#039;');
  }

  function normalize(s) {
    return String(s).toLowerCase().trim();
  }

  function scoreRule(rule, queryTokens) {
    if (!rule || !Array.isArray(rule.keywords)) return 0;
    const keywords = rule.keywords.map(normalize).filter(Boolean);
    let score = 0;

    for (const token of queryTokens) {
      if (!token) continue;
      for (const kw of keywords) {
        if (kw.includes(token) || token.includes(kw)) {
          score += 2;
        } else if (kw === token) {
          score += 3;
        }
      }
    }

    // Also allow broad phrase includes
    const full = queryTokens.join(' ');
    if (full && rule.keywords.some(k => normalize(k).includes(full))) score += 4;

    return score;
  }

  function tokenize(q) {
    return normalize(q)
      .replaceAll(/[^a-z0-9\s\-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 12);
  }

  function categoryTag(category) {
    const map = {
      trash: { label: 'Trash', cls: 'red' },
      recycling: { label: 'Recycling', cls: 'blue' },
      compost: { label: 'Compost', cls: 'green' },
      hazardous: { label: 'Hazardous', cls: 'red' },
      'e-waste': { label: 'E-Waste', cls: 'blue' },
      'yard-waste': { label: 'Yard Waste', cls: 'green' },
      donate: { label: 'Donate', cls: 'green' },
      unknown: { label: 'When unsure', cls: 'blue' }
    };
    return map[category] || { label: category || 'Guidance', cls: 'blue' };
  }

  async function loadGuidance() {
    if (state.guidance) return state.guidance;
    const res = await fetch('data/waste-guidance.json', { cache: 'no-store' });
    state.guidance = await res.json();
    return state.guidance;
  }

  async function loadFaqs() {
    if (state.faqs) return state.faqs;
    const res = await fetch('data/faqs.json', { cache: 'no-store' });
    state.faqs = await res.json();
    return state.faqs;
  }

  function updateFaqCounts(faq, wrappers) {
    wrappers.forEach(wrapper => {
      const sectionKey = wrapper.getAttribute('data-faq-section') || 'general';
      const items = Array.isArray(faq[sectionKey]) ? faq[sectionKey] : null;
      if (!items || !items.length) return;

      const host = wrapper.closest('.card, .waste-card') || wrapper.parentElement;
      if (!host) return;

      const existing = host.querySelector('[data-faqcount]');
      if (existing) existing.remove();

      const label = document.createElement('div');
      label.setAttribute('data-faqcount', 'true');
      label.className = 'note';
      label.style.marginTop = '10px';
      label.style.color = 'rgba(255,255,255,.72)';
      label.style.fontWeight = '750';
      label.style.lineHeight = '1.7';
      label.textContent = `FAQ: ${sectionKey} • ${items.length} type(s)`;

      // Insert after the wrapper if possible
      if (wrapper.nextSibling) host.insertBefore(label, wrapper.nextSibling);
      else host.appendChild(label);
    });
  }




  function renderGuidance(result, host) {
    if (!host) return;
    if (!result) {
      host.innerHTML = `
        <div class="result-card">
          <div class="result-title">No match found</div>
          <div class="note" style="color:rgba(255,255,255,.72);font-weight:750;line-height:1.7;">
            Try a different phrase (e.g., “plastic bottle”, “batteries”, “cardboard box”).
          </div>
        </div>
      `;
      return;
    }

    const tag = categoryTag(result.category);

    const acceptedIf = Array.isArray(result.acceptedIf) && result.acceptedIf.length
      ? `<ul class="waste-list">${result.acceptedIf.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`
      : '';

    const notAcceptedIf = Array.isArray(result.notAcceptedIf) && result.notAcceptedIf.length
      ? `<ul class="waste-list" style="border-left:3px solid rgba(239,68,68,.35); padding-left:14px; margin-left:2px;">
           ${result.notAcceptedIf.map(x => `<li>${escapeHtml(x)}</li>`).join('')}
         </ul>`
      : '';

    const prep = Array.isArray(result.prep) && result.prep.length
      ? `<ul class="waste-list">${result.prep.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>`
      : '';

    host.innerHTML = `
      <div class="result-card">
        <div class="result-title">${escapeHtml(result.title)}</div>
        <div class="waste-method">
          <span class="tag ${tag.cls}">${escapeHtml(tag.label)}</span>
          <span class="tag">${escapeHtml(result.method || 'Follow local guidance')}</span>
        </div>
        ${acceptedIf}
        ${notAcceptedIf}
        <div style="margin-top:12px;color:rgba(255,255,255,.86);font-weight:950;">Prep steps</div>
        ${prep}
      </div>
    `;
  }

  function initSortPage() {
    const input = $('#itemInput');
    const output = $('#guidanceOutput');
    if (!input || !output) return;

    const chips = $$('.waste-chip[data-chipcat]');
    const chipAll = $('#chipAll');

    let activeCategory = 'all';

    function applyChip(cat) {
      activeCategory = cat;
      chips.forEach(c => c.classList.toggle('active', c.getAttribute('data-chipcat') === cat));
      if (chipAll) chipAll.classList.toggle('active', cat === 'all');
      run();
    }

    if (chipAll) chipAll.addEventListener('click', () => applyChip('all'));
    chips.forEach(c => c.addEventListener('click', () => applyChip(c.getAttribute('data-chipcat'))));

    let debounce = null;

    async function run() {
      const q = input.value;
      const guidance = await loadGuidance();
      const rules = guidance.rules || [];

      const queryTokens = tokenize(q);
      const filtered = activeCategory === 'all'
        ? rules
        : rules.filter(r => r.category === activeCategory);

      let best = null;
      let bestScore = -1;

      for (const r of filtered) {
        const s = scoreRule(r, queryTokens);
        if (s > bestScore) {
          bestScore = s;
          best = r;
        }
      }

      if (!q || !queryTokens.length) {
        output.innerHTML = '';
        return;
      }

      const unknownRule = rules.find(r => r.id === 'unknown');
      const threshold = 2;
      const chosen = bestScore >= threshold ? best : unknownRule;
      renderGuidance(chosen, output);
    }

    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(run, 220);
    });

    // Initial
    if (input.value.trim()) run();

    const btn = $('#sortBtn');
    if (btn) btn.addEventListener('click', run);
  }

  function initRulesPage() {
    const host = $('#rulesHost');
    const catSelect = $('#categorySelect');
    if (!host || !catSelect) return;

    loadGuidance().then(g => {
      const categories = Array.from(new Set((g.rules || []).map(r => r.category)));

      // Populate if empty
      const options = $$('option[data-auto]');
      if (!catSelect.querySelectorAll('option').length || options.length) {
        catSelect.innerHTML = '';
        catSelect.appendChild(new Option('All categories', 'all'));
        for (const c of categories) catSelect.appendChild(new Option(c, c));
      }

      function render() {
        const val = catSelect.value;
        const rules = g.rules || [];
        const filtered = val === 'all' ? rules : rules.filter(r => r.category === val);

        host.innerHTML = filtered.map(r => {
          const t = categoryTag(r.category);
          const kws = (r.keywords || []).slice(0, 8);
          return `
            <article class="result-card" style="background:rgba(255,255,255,.03);">
              <div class="result-title">${escapeHtml(r.title)}</div>
              <div class="waste-method">
                <span class="tag ${t.cls}">${escapeHtml(t.label)}</span>
                <span class="tag">${escapeHtml(r.method || '')}</span>
              </div>
              ${kws.length ? `<div class="note" style="margin-top:10px;color:rgba(255,255,255,.72);font-weight:750;line-height:1.7;">Keywords: ${escapeHtml(kws.join(', '))}</div>` : ''}
            </article>
          `;
        }).join('');

        if (!filtered.length) {
          host.innerHTML = '<div class="result-card">No rules found for that category.</div>';
        }
      }

      render();
      catSelect.addEventListener('change', render);
    });
  }

  function initSchedulePage() {
    const zip = $('#zip');
    const household = $('#household');
    const style = $('#serviceStyle');
    const reminder = $('#reminder');
    const host = $('#scheduleHost');
    if (!zip || !household || !style || !reminder || !host) return;

    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    function hashToIndex(s, mod) {
      let h = 0;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      return mod ? (h % mod) : 0;
    }

    function computeSchedule() {
      const z = zip.value.trim() || '00000';
      const hType = household.value;
      const sStyle = style.value;
      const r = Number(reminder.value || 1);

      const baseIndex = hashToIndex(z + '|' + hType + '|' + sStyle, 7);
      const pickers = [
        { label: 'Recycling', cat: 'recycling', dayOffset: (baseIndex + 1) % 7 },
        { label: 'Trash', cat: 'trash', dayOffset: (baseIndex + 3) % 7 },
        { label: 'Compost', cat: 'compost', dayOffset: (baseIndex + 5) % 7 }
      ];

      // Determine next pickup day from today
      const todayIdx = new Date().getDay() === 0 ? 6 : new Date().getDay() - 1; // Mon=0
      const nowIdx = todayIdx;

      function nextFor(dayOffset) {
        const delta = (dayOffset - nowIdx + 7) % 7;
        return delta === 0 ? 0 : delta;
      }

      const items = pickers.map(p => {
        const nextDelta = nextFor(p.dayOffset);
        const dayName = days[p.dayOffset];
        const dateHint = `Next: ${dayName}${nextDelta === 0 ? ' (today)' : ''}`;
        const reminderText = r === 0 ? 'No reminder' : `${r} day(s) before`;
        return { ...p, dayName, dateHint, reminderText };
      });

      return items;
    }

    function render() {
      const items = computeSchedule();
      const selected = household.value === 'apartment' ? items.filter(i => i.cat !== 'compost') : items;

      const cards = selected.map(it => {
        const tag = categoryTag(it.cat);
        return `
          <div class="result-card" style="background:rgba(255,255,255,.03);">
            <div class="result-title">${escapeHtml(it.label)}</div>
            <div class="waste-method">
              <span class="tag ${tag.cls}">${escapeHtml(tag.label)}</span>
              <span class="tag">${escapeHtml(it.dateHint)}</span>
            </div>
            <div class="note" style="margin-top:10px;color:rgba(255,255,255,.72);font-weight:750;line-height:1.7;">
              Reminder: ${escapeHtml(it.reminderText)}
            </div>
          </div>
        `;
      }).join('');

      const hint = `Demo planner — not a real municipal schedule. Enter your ZIP & preferences to see mock outputs.`;

      host.innerHTML = `
        <div class="result-card">
          <div class="result-title">Collection Planner (Demo)</div>
          <div class="note" style="color:rgba(255,255,255,.72);font-weight:750;line-height:1.7; margin-top:6px;">${escapeHtml(hint)}</div>
        </div>
        <div class="waste-results">${cards}</div>
      `;
    }

    const btn = $('#planBtn');
    const reset = $('#resetBtn');

    if (btn) btn.addEventListener('click', render);
    if (reset) reset.addEventListener('click', () => window.location.reload());

    render();
  }

  function initReportPage() {
    const form = $('#reportForm');
    const host = $('#reportList');
    if (!form || !host) return;

    const key = 'waste99_reports_v1';

    function load() {
      try {
        return JSON.parse(localStorage.getItem(key) || '[]');
      } catch {
        return [];
      }
    }

    function save(items) {
      localStorage.setItem(key, JSON.stringify(items));
    }

    function escapeHtml(str) {
      return String(str)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '<')
        .replaceAll('>', '>')
        .replaceAll('"', '"')
        .replaceAll("'", '&#039;');
    }

    function render() {
      const items = load();
      if (!items.length) {
        host.innerHTML = '<div class="result-card">No reports yet. Submit the form to add one.</div>';
        return;
      }

      host.innerHTML = items
        .slice()
        .reverse()
        .slice(0, 8)
        .map(r => {
          const dt = escapeHtml(new Date(r.createdAt).toLocaleString());
          return `
            <div class="result-card" style="background:rgba(255,255,255,.03);">
              <div class="result-title">Missed pickup report</div>
              <div class="note" style="color:rgba(255,255,255,.72);font-weight:750;line-height:1.7; margin-top:6px;">
                <div><b>ZIP:</b> ${escapeHtml(r.zip)}</div>
                <div><b>Bin type:</b> ${escapeHtml(r.binType)}</div>
                <div><b>Notes:</b> ${escapeHtml(r.notes || '-') }</div>
                <div><b>Submitted:</b> ${dt}</div>
              </div>
            </div>
          `;
        }).join('');
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const zip = $('#zip2').value.trim();
      const binType = $('#binType').value;
      const notes = $('#notes').value.trim();

      const err = $('#reportErr');
      if (err) err.style.display = 'none';

      const problems = [];
      if (!/^\d{5}(-\d{4})?$/.test(zip)) problems.push('Enter a valid ZIP code (e.g., 12345).');
      if (!binType) problems.push('Choose a bin type.');
      if (notes.length < 10) problems.push('Add a short note (at least 10 characters).');

      if (problems.length) {
        if (err) {
          err.style.display = 'block';
          err.textContent = '⚠️ ' + problems[0];
        }
        return;
      }

      const items = load();
      items.push({ zip, binType, notes, createdAt: Date.now() });
      save(items);

      form.reset();
      render();

      const toast = $('#reportToast');
      if (toast) {
        toast.style.display = 'block';
        toast.textContent = '✅ Report saved locally (demo).';
        setTimeout(() => (toast.style.display = 'none'), 2200);
      }
    });

    render();
  }

  function initFaqDropdown() {
    const wrappers = document.querySelectorAll('[data-faq-wrapper]');
    if (!wrappers.length) return;

    const load = async () => {
      try {
        const res = await fetch('data/faqs.json', { cache: 'no-store' });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    };

    load().then(faq => {
      if (!faq) return;

      // Enumerate FAQ types per dropdown section
      updateFaqCounts(faq, Array.from(wrappers));

      wrappers.forEach(wrapper => {
        const sectionKey = wrapper.getAttribute('data-faq-section') || 'general';
        const items = Array.isArray(faq[sectionKey]) ? faq[sectionKey] : null;
        const select = wrapper.querySelector('select[data-faq-select]');
        const details = wrapper.querySelector('[data-faq-details]');
        if (!select || !details || !items || !items.length) return;


        select.innerHTML = '';
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Choose an FAQ…';
        select.appendChild(placeholder);

        items.forEach((it, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          opt.textContent = it.q;
          select.appendChild(opt);
        });

        const renderByIndex = (idxStr) => {
          const idx = Number(idxStr);
          if (!Number.isFinite(idx) || idx < 0 || idx >= items.length) return;
          const item = items[idx];
          details.innerHTML = `
            <div class="result-card" style="padding:14px; margin-top:12px; background:rgba(0,0,0,.10); border:1px solid rgba(255,255,255,.10);">
              <div style="font-weight:950; margin-bottom:8px;">${escapeHtml(item.q)}</div>
              <div style="color:rgba(255,255,255,.78); font-weight:750; line-height:1.7;">${escapeHtml(item.a)}</div>
            </div>
          `;
        };

        select.addEventListener('change', () => renderByIndex(select.value));
      });
    });
  }

  function init() {
    // Set year if present
    const y = $('#year');
    if (y) y.textContent = String(new Date().getFullYear());

    initFaqDropdown();
    initSortPage();
    initRulesPage();
    initSchedulePage();
    initReportPage();

    // Mobile nav (reuse pattern if present)
    const toggle = $('.nav-toggle');
    const nav = $('#primary-nav');
    if (toggle && nav) {
      const close = () => {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      };
      const open = () => {
        nav.classList.add('open');
        toggle.setAttribute('aria-expanded', 'true');
      };
      toggle.addEventListener('click', () => {
        const isOpen = nav.classList.contains('open');
        isOpen ? close() : open();
      });
      $$('.primary-nav .nav-link').forEach(a => a.addEventListener('click', () => close()));
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') close();
      });
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();


/* Welcome-screen suggestion cards.
   Split out of console.js. These are classic scripts sharing one global
   scope; see channel/web/README.md before changing the load order.

   One spec for the first page load and for every new chat, so the nine cards
   cannot drift apart. Copy lives in i18n.js: `example_<key>_text` is the
   generic line and `example_<key>_text_filled` is the same line with
   {subject} / {class} / {textbook} / {name}. The filled line is used only when
   the teacher's profile supplies every token it names; otherwise the generic
   line is shown, never a half-filled one. */

const EXAMPLE_CARD_SPECS = [
    { key: 'example_lesson', icon: 'fa-file-pen', iconClass: 'text-emerald-600', bgClass: 'bg-sky-50 dark:bg-sky-900/30' },
    { key: 'example_deck', icon: 'fa-chalkboard', iconClass: 'text-orange-500', bgClass: 'bg-orange-50 dark:bg-orange-900/30' },
    { key: 'example_homework', icon: 'fa-clipboard-list', iconClass: 'text-sky-600', bgClass: 'bg-sky-50 dark:bg-sky-900/30' },
    { key: 'example_dictation', icon: 'fa-spell-check', iconClass: 'text-teal-600', bgClass: 'bg-teal-50 dark:bg-teal-900/30' },
    { key: 'example_talk', icon: 'fa-microphone-lines', iconClass: 'text-indigo-500', bgClass: 'bg-indigo-50 dark:bg-indigo-900/30' },
    { key: 'example_textbook', icon: 'fa-book-open', iconClass: 'text-cyan-600', bgClass: 'bg-cyan-50 dark:bg-cyan-900/30' },
    { key: 'example_today', icon: 'fa-calendar-day', iconClass: 'text-amber-600', bgClass: 'bg-amber-50 dark:bg-amber-900/30' },
    { key: 'example_scores', icon: 'fa-chart-line', iconClass: 'text-violet-500', bgClass: 'bg-violet-50 dark:bg-violet-900/30' },
    { key: 'example_class', icon: 'fa-users', iconClass: 'text-rose-500', bgClass: 'bg-slate-100 dark:bg-slate-800' },
];

/* '' until /api/teaching/profile answers, which is exactly "no profile": every
   card then shows its generic line. */
let exampleProfileVars = {};

function exampleVarsFromProfile(profile) {
    const p = profile && typeof profile === 'object' ? profile : {};
    const firstText = list => (Array.isArray(list)
        ? list.find(item => typeof item === 'string' && item.trim()) || ''
        : '');
    return {
        subject: firstText(p.subjects),
        class: firstText(p.classes),
        textbook: typeof p.textbook === 'string' ? p.textbook.trim() : '',
        name: typeof p.name === 'string' ? p.name.trim() : '',
    };
}

/** The line a card shows and sends: the filled template when every token it
    names has a value, the generic line otherwise. */
function exampleCardText(key) {
    const generic = t(key + '_text');
    const filledKey = key + '_text_filled';
    const filled = t(filledKey);
    if (!filled || filled === filledKey) return generic;
    let missing = false;
    const text = filled.replace(/\{(\w+)\}/g, (match, token) => {
        const value = exampleProfileVars[token];
        if (!value) {
            missing = true;
            return match;
        }
        return value;
    });
    return missing ? generic : text;
}

function exampleCardsHTML() {
    return EXAMPLE_CARD_SPECS.map(({ key, icon, iconClass, bgClass }) => {
        const text = exampleCardText(key);
        return `
            <div class="example-card group bg-panel border border-slate-200 dark:border-white/10 rounded-xl p-4
                        cursor-pointer hover:border-primary-300 dark:hover:border-primary-600 hover:shadow-md transition-all duration-200"
                 data-example="${key}" data-send="${escapeHtml(text)}">
                <div class="flex items-center gap-2 mb-2">
                    <div class="w-7 h-7 rounded-lg ${bgClass} flex items-center justify-center">
                        <i class="fas ${icon} ${iconClass} text-xs"></i>
                    </div>
                    <span class="font-medium text-sm text-slate-700 dark:text-slate-200">${escapeHtml(t(key + '_title'))}</span>
                </div>
                <p class="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">${escapeHtml(text)}</p>
            </div>`;
    }).join('');
}

/** Redraw the grid in place; safe to call before the profile has loaded. */
function renderExampleCards() {
    const grid = document.getElementById('example-cards');
    if (!grid) return;
    grid.innerHTML = exampleCardsHTML();
}

/* One request per page load: the profile only changes when the teacher edits
   it, and a failed load keeps the generic copy. `force` re-reads it, which is
   what opening a new chat does. */
let exampleProfileRequest = null;
function loadExampleCardProfile(force = false) {
    if (exampleProfileRequest && !force) return exampleProfileRequest;
    exampleProfileRequest = fetch('/api/teaching/profile', { headers: { Accept: 'application/json' } })
        .then(res => (res.ok ? res.json() : null))
        .then(payload => {
            if (!payload || payload.status !== 'success') return;
            exampleProfileVars = exampleVarsFromProfile(payload);
            renderExampleCards();
        })
        .catch(() => { /* the generic copy is the fallback */ });
    return exampleProfileRequest;
}

/* One delegated handler: the grid is rebuilt whenever the language or the
   teacher's profile changes, so per-card listeners would go stale. */
document.addEventListener('click', event => {
    const target = event.target;
    const card = target && target.closest ? target.closest('.example-card') : null;
    if (!card || !card.closest('#example-cards')) return;
    const textEl = card.querySelector('p');
    const text = card.dataset.send || (textEl ? textEl.textContent : '');
    if (!text) return;
    chatInput.value = text;
    chatInput.dispatchEvent(new Event('input'));
    chatInput.focus();
});

renderExampleCards();
loadExampleCardProfile();

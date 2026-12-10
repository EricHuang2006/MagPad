// Meta mode's panel: set any spell to any rank and cast it on a practice field, so every form
// can be seen without playing up to it. The panel only draws itself and reports clicks; what a
// click does to the run is decided in main.js.
import {MAX_RANK, SPELLS, iconMarkup, spellName} from './grimoire.js';

const OPTIONS = [
  ['field', 'Practice field', 'A standing formation of monsters in place of the waves. Nothing is earned, so no card choice interrupts.'],
  ['tough', 'Targets cannot die', 'The practice monsters survive every spell, so there is always something to strike.'],
  ['gate', 'Unbreakable gate', 'Nothing can damage the castle gate.'],
  ['quick', 'Quick recast', 'Every spell comes round again within 2.5 seconds.'],
  ['moment', 'Upgrade moment', 'Changing a rank also plays the banner, seal and pillar of taking its card.'],
];
const SPEEDS = [[1, '1×'], [0.5, '½×'], [0.25, '¼×']];
const RANKS = Array.from({length: MAX_RANK + 1}, (_, rank) => rank);

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(label, title, onClick, className) {
  const element = make('button', className, label);
  element.type = 'button';
  element.title = title;
  element.onclick = onClick;
  return element;
}

// Writes an attribute only when it changes, since the panel is brought up to date many times a second.
function mark(element, name, on) {
  if (element.hasAttribute(name) !== on) element.toggleAttribute(name, on);
}

function press(element, on) {
  const value = String(on);
  if (element.getAttribute('aria-pressed') !== value) element.setAttribute('aria-pressed', value);
}

export function createMeta(root, state, act) {
  const chip = button('Meta mode', 'Open the meta mode panel (M)', act.toggle, 'meta-chip');

  const head = make('header', 'meta-head');
  head.append(make('strong', '', 'Meta mode'), button('Hide', 'Hide this panel (M). Meta mode stays on.', act.toggle));

  const rows = Object.entries(SPELLS).map(([id, spell]) => {
    const row = make('li', 'meta-spell');
    row.style.setProperty('--tint', spell.color);
    const icon = make('span', 'meta-icon');
    icon.innerHTML = iconMarkup(spell.icon);
    const name = make('span', 'meta-name', spell.name);
    const ranks = make('span', 'meta-ranks');
    const steps = RANKS.map(rank => {
      const step = button(rank ? String(rank) : '–', rank ? spellName(id, rank) + ' · rank ' + rank : 'Forget ' + spell.name,
        () => act.rank(id, rank));
      // Ranks 3 and 5 are where a spell takes a new form.
      if (rank === 3 || rank === 5) step.dataset.form = '';
      return step;
    });
    ranks.append(...steps);
    const cast = button('Cast', 'Cast ' + spell.name + ' now', () => act.cast(id), 'meta-cast');
    row.append(icon, name, ranks, cast);
    return {id, row, name, steps, cast};
  });
  const list = make('ul', 'meta-spells');
  list.append(...rows.map(({row}) => row));

  const every = make('div', 'meta-line');
  every.append(make('span', '', 'All spells'), ...[0, 1, 3, 5].map(rank =>
    button(rank ? 'Rank ' + rank : 'None', rank ? 'Set every spell to rank ' + rank : 'Forget every spell', () => act.all(rank))));

  const boxes = OPTIONS.map(([key, label, title]) => {
    const wrap = make('label', 'meta-option');
    wrap.title = title;
    const box = make('input');
    box.type = 'checkbox';
    box.onchange = () => act.option(key, box.checked);
    wrap.append(box, make('span', '', label));
    return {key, box, wrap};
  });
  const options = make('div', 'meta-options');
  options.append(...boxes.map(({wrap}) => wrap));

  const speeds = SPEEDS.map(([value, label]) => ({value, element: button(label, 'Run the battle at ' + label + ' speed', () => act.speed(value))}));
  const pace = make('div', 'meta-line');
  pace.append(make('span', '', 'Speed'), ...speeds.map(({element}) => element));

  const field = make('div', 'meta-line');
  field.append(make('span', '', 'Field'),
    button('Dragon', 'Summon the Ashen Wyrm', () => act.summon('dragon')),
    button('Giant', 'Summon a Siege Giant', () => act.summon('giant')),
    button('Clear', 'Remove every monster from the field', act.clear));

  const leave = button('Leave meta mode', 'Turn meta mode off and go back to the menu', act.leave, 'meta-leave');

  const body = make('div', 'meta-body');
  body.append(head, make('p', 'meta-hint', 'Click a rank to set a spell to it and cast it at once.'), list, every, options, pace, field, leave);
  root.replaceChildren(chip, body);

  return {
    // Brings the panel up to date with the run and the chosen options.
    sync(run) {
      if (root.hidden === state.active) root.hidden = !state.active;
      if (!state.active) return;
      mark(root, 'data-closed', !state.open);
      for (const {id, row, name, steps, cast} of rows) {
        const rank = run.spells.find(spell => spell.id === id)?.rank ?? 0;
        const label = rank ? spellName(id, rank) : SPELLS[id].name;
        if (name.textContent !== label) name.textContent = label;
        mark(row, 'data-unknown', !rank);
        steps.forEach((step, index) => press(step, index === rank));
        if (cast.disabled === Boolean(rank)) cast.disabled = !rank;
      }
      for (const {key, box, wrap} of boxes) {
        if (box.checked !== state[key]) box.checked = state[key];
        const idle = key === 'tough' && !state.field;
        if (box.disabled !== idle) box.disabled = idle;
        mark(wrap, 'data-idle', idle);
      }
      for (const {value, element} of speeds) press(element, value === state.speed);
    },
  };
}

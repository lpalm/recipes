// Groups matching recipes in display order, with recently opened matches first.
import { formatText } from './recipe-text.js';

const CATEGORY_ORDER = ['Breakfast', 'Non-vegan Mains', 'Other Vegan Mains', 'Tofu Vegan Mains', 'Pizza Making', 'Sides', 'Snacks', 'Toddler', 'Dessert', 'Creami', 'Drinks', 'Cocktail', 'Spice mixes'];
const SEARCH_TIERS = [
  ['Title', e => e.recipe.title], ['Category', e => e.recipe.category || ''],
  ['Ingredients', e => e.recipe.ingredients.map(i => i.name).join('\n')],
  ['Steps', e => e.recipe.steps.map(s => [s.label, formatText(s.instruction, 1, 'metric'), ...s.equipment].join('\n')).join('\n')],
];
const categoryRank = c => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };

export function libraryView(library, query, recentIds) {
  const q = query.trim().toLowerCase();
  const unopened = new Map();
  for (const entry of library) {
    if (entry.recipe) unopened.set(entry.id, entry);
  }
  const opened = [];
  for (const id of recentIds) {
    const entry = unopened.get(id);
    if (entry) {
      opened.push(entry);
      unopened.delete(id);
    }
  }

  if (q) {
    const matchTier = entry => SEARCH_TIERS.findIndex(([, text]) => text(entry).toLowerCase().includes(q));
    const groups = SEARCH_TIERS.map(([name]) => ({ name, entries: [] }));
    for (const entry of unopened.values()) {
      const tier = matchTier(entry);
      if (tier >= 0) groups[tier].entries.push(entry);
    }
    return { recent: opened.filter(entry => matchTier(entry) >= 0), groups: groups.filter(group => group.entries.length) };
  }

  const recent = opened.splice(0, 5);
  const categories = new Map();
  for (const entry of [...opened, ...unopened.values()]) {
    const name = entry.recipe.category || '';
    if (!categories.has(name)) categories.set(name, []);
    categories.get(name).push(entry);
  }
  return {
    recent,
    groups: [...categories.keys()].sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b))
      .map(name => ({ name, entries: categories.get(name) })),
  };
}

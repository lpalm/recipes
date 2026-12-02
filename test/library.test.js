import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryView } from '../library.js';

const entry = (id, title, category, ingredient = '', instruction = '') => ({
  id, recipe: { title, category, ingredients: [{ name: ingredient }], steps: [{ label: 'Cook', instruction, equipment: [] }] },
});
const library = [
  entry('cod', 'Baked fish', 'Non-vegan Mains', 'fish'),
  entry('curry', 'Curry', 'Non-vegan Mains', 'fish'),
  entry('stew', 'Fish stew', 'Non-vegan Mains', 'fish'),
  entry('meatballs', 'Meatballs', 'Non-vegan Mains', 'beef'),
  entry('noodles', 'Noodles', 'Sides', 'fish sauce'),
  entry('rice', 'Rice', 'Sides', 'rice', 'Serve with fish.'),
  entry('waffles', 'Waffles', 'Breakfast', 'flour'),
];
const ids = entries => entries.map(e => e.id);
const groups = view => view.groups.map(group => [group.name, ids(group.entries)]);

test('recent matches come from the full history, excluding newer unrelated recipes', () => {
  const view = libraryView(library, ' FISH ', ['meatballs', 'waffles', 'noodles', 'curry', 'cod']);
  assert.deepEqual(ids(view.recent), ['noodles', 'curry', 'cod']);
  assert.deepEqual(groups(view), [['Title', ['stew']], ['Steps', ['rice']]]);
});

test('even the sixth opened match ranks above an unopened title match', () => {
  const recipes = [...library, entry('tacos', 'Fish tacos', 'Non-vegan Mains'), entry('wraps', 'Fish wraps', 'Sides')];
  const view = libraryView(recipes, 'fish', ['rice', 'stew', 'tacos', 'noodles', 'wraps', 'curry']);
  assert.deepEqual(ids(view.recent), ['rice', 'stew', 'tacos', 'noodles', 'wraps', 'curry']);
  assert.deepEqual(groups(view), [['Title', ['cod']]]);
});

test('categories show older visits in opening order before unopened recipes below the five shortcuts', () => {
  const recipes = [...library, entry('tacos', 'Tacos', 'Non-vegan Mains')];
  const view = libraryView(recipes, '  ', ['waffles', 'rice', 'tacos', 'noodles', 'meatballs', 'stew', 'curry']);
  assert.deepEqual(ids(view.recent), ['waffles', 'rice', 'tacos', 'noodles', 'meatballs']);
  assert.deepEqual(groups(view), [
    ['Non-vegan Mains', ['stew', 'curry', 'cod']],
  ]);
});

test('one matching visit does not pull in unrelated recipes to fill the recent section', () => {
  const view = libraryView(library, 'fish', ['meatballs', 'noodles']);
  assert.deepEqual(ids(view.recent), ['noodles']);
  assert.deepEqual(groups(view), [['Title', ['cod', 'stew']], ['Ingredients', ['curry']], ['Steps', ['rice']]]);
});

test('searches without matching history keep the existing tiers and empty results', () => {
  const view = libraryView(library, 'fish', ['meatballs']);
  assert.deepEqual(ids(view.recent), []);
  assert.deepEqual(groups(view), [['Title', ['cod', 'stew']], ['Ingredients', ['curry', 'noodles']], ['Steps', ['rice']]]);
  assert.deepEqual(libraryView(library, 'chocolate', ['meatballs', 'cod']), { recent: [], groups: [] });
});

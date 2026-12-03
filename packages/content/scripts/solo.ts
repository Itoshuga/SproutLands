// `pnpm content:solo`: what a synthetic solo player can reach with the content, and how many actions each
// skill asks by its best repeatable activity (lot 5.9). Development only.
import { loadContent } from '../src/index.ts';
import { needReached, skillPaces, soloReach } from '../src/solo.ts';

const content = loadContent();
const reach = soloReach(
  content,
  content.starterKit.map((s) => s.item),
  true,
);
const again = soloReach(content, ['item.hoe', 'item.watering-can', 'item.axe', 'item.pickaxe'], false);
const count = (all: Iterable<string>, has: (id: string) => boolean): string => {
  const ids = [...all];
  return `${ids.filter(has).length}/${ids.length}`;
};
console.log(`Content ${content.contentVersion}`);
console.log(`items held        ${count(content.items.keys(), (id) => reach.items.has(id))}`);
console.log(`items come back   ${count(content.items.keys(), (id) => again.items.has(id))}`);
console.log(`pages complete    ${count(content.collections.keys(), (id) => reach.pages.has(id))}`);
console.log(`letters done      ${count(content.quests.keys(), (id) => reach.letters.has(id))}`);
console.log(
  `achievements      ${count(content.achievements.keys(), (id) => needReached(content, reach, content.achievements.get(id)!.needs))}`,
);
console.log(
  `cosmetics         ${count(content.cosmetics.keys(), (id) => {
    const needs = content.cosmetics.get(id)?.needs;
    return !needs || needReached(content, reach, needs);
  })}`,
);
console.log('\nskill            best activity            xp/action  to 1   to 5   to last');
for (const p of skillPaces(content, reach))
  console.log(
    `${p.skill.padEnd(17)}${(p.best ?? '-').padEnd(25)}${String(p.xpPerAction).padEnd(11)}${String(p.actionsTo.first).padEnd(7)}${String(p.actionsTo.fifth).padEnd(7)}${p.actionsTo.last}`,
  );

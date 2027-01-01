import { APP_CATEGORY_ORDER, type AppDef } from '../../../config/apps';

/** Apps by category: registry order first, unknown categories last by name. */
export function groupAppsByCategory(apps: AppDef[]) {
  const byCategory = new Map<string, AppDef[]>();
  for (const app of apps) byCategory.set(app.category, [...(byCategory.get(app.category) ?? []), app]);
  const rank = (category: string) => {
    const i = (APP_CATEGORY_ORDER as readonly string[]).indexOf(category);
    return i === -1 ? APP_CATEGORY_ORDER.length : i;
  };
  return [...byCategory.entries()]
    .map(([category, list]) => ({ category, apps: list }))
    .sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category));
}

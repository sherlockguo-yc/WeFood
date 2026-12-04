import { api, type Dish, type Opinion, type Person, type Restaurant, type TagGroup } from '../api.js';
import { LoadState, Notice, PageHead, useLoad } from '../components/Ui.js';
import { DishForm } from './RestaurantForms.js';
import { navigate, setFlash } from '../router.js';

type Overview = { restaurant: Restaurant; dishes: Dish[]; opinions: Opinion[]; people: Person[] };

/** 菜品编辑用独立页面：菜名、规格、标签、备注、照片五类内容一起改，需要参照原有评价。 */
export function DishEditPage({ restaurantId, dishId }: { restaurantId: string; dishId: string }) {
  const ov = useLoad(() => api<Overview>(`/restaurants/${encodeURIComponent(restaurantId)}/overview`), [restaurantId]);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const back = `/restaurants/${encodeURIComponent(restaurantId)}`;
  if (!ov.data) return <><PageHead title="编辑菜品" back={back} /><LoadState error={ov.error} onRetry={ov.reload} /></>;
  const dish = ov.data.dishes.find(d => d.id === dishId);
  if (!dish) return <><PageHead title="编辑菜品" back={back} /><Notice tone="error">这道菜不存在或已被删除。</Notice></>;
  return <>
    <PageHead title="编辑菜品" sub={dish.name} back={back} />
    <DishForm restaurantId={restaurantId} dish={dish} groups={groups.data ?? []} brandName={ov.data.restaurant.brandName}
      onCancel={() => navigate(back)}
      onConflict={() => ov.reload()}
      onDone={saved => { setFlash(`已保存「${saved.name}」`); navigate(back); }} />
  </>;
}

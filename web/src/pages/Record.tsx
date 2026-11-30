import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api, message, newKey, type Dish, type Feeling, type Meal, type Person, type Restaurant } from '../api.js';
import { ShopPicker } from '../components/ShopPicker.js';
import { Button, Chip, Field, LoadState, Notice, PageHead, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';

type DraftDish = { key: string; id?: string; name: string; ratings: Record<string, Feeling> };

const FEELINGS: { value: Feeling; label: string }[] = [
  { value: 'like', label: '好吃' },
  { value: 'good', label: '良好' },
  { value: 'neutral', label: '一般' },
  { value: 'dislike', label: '不好吃' }
];

const digest = (value: string) => {
  let hash = 7;
  for (const char of value) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash.toString(36);
};

const byCreatedAt = (a: Person, b: Person) => a.createdAt.localeCompare(b.createdAt);

export function Record({ mealId }: { mealId?: string } = {}) {
  const editing = !!mealId;
  const [shop, setShop] = useState<Restaurant | null>(null);
  const [address, setAddress] = useState('');
  const [dishes, setDishes] = useState<DraftDish[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string[] | null>(null);
  const mealDate = useRef<string | null>(null);
  const seeded = useRef(false);

  const people = useLoad(() => api<Person[]>(mealId ? '/people?archived=include' : '/people'), [mealId]);
  const edit = useLoad(async () => {
    if (!mealId) return null;
    const meal = await api<Meal>(`/meals/${encodeURIComponent(mealId)}`);
    const [restaurant, list] = await Promise.all([
      api<Restaurant>(`/restaurants/${encodeURIComponent(meal.restaurantId)}`),
      api<Dish[]>(`/dishes?restaurantId=${encodeURIComponent(meal.restaurantId)}&archived=include&limit=1000`)
    ]);
    return { meal, restaurant, dishes: list };
  }, [mealId]);

  useEffect(() => {
    if (editing || selected !== null || !people.data) return;
    const me = people.data.find(p => p.name === '我') ?? people.data[0];
    setSelected(me ? [me.id] : []);
  }, [editing, people.data, selected]);

  useEffect(() => {
    if (!editing || !edit.data || seeded.current) return;
    seeded.current = true;
    const { meal, restaurant, dishes: library } = edit.data;
    const byId = new Map(library.map(d => [d.id, d]));
    setShop(restaurant);
    setAddress(restaurant.address);
    setDishes(meal.dishes.map(id => {
      const dish = byId.get(id);
      const ratings: Record<string, Feeling> = {};
      for (const opinion of meal.opinions) if (opinion.dishId === id && opinion.feeling) ratings[opinion.personId] = opinion.feeling;
      return { key: id, id, name: dish ? (dish.variant ? `${dish.name}（${dish.variant}）` : dish.name) : '已删除的菜', ratings };
    }));
    setSelected(meal.people);
    setName('');
    setError('');
  }, [editing, edit.data]);

  const backTo = editing && shop ? `/restaurants/${encodeURIComponent(shop.id)}?from=record` : '/record';

  function selectShop(restaurant: Restaurant) {
    setShop(restaurant);
    setAddress(restaurant.address);
    setDishes([]);
    setName('');
    setError('');
    mealDate.current = null;
  }

  function addDish() {
    const value = name.trim();
    if (!value) return;
    if (dishes.some(d => d.name === value)) { setError('这道菜已经加过了'); return; }
    setDishes(list => [...list, { key: newKey(), name: value, ratings: {} }]);
    setName('');
    setError('');
  }

  function togglePerson(id: string) {
    setSelected(list => {
      const current = list ?? [];
      return current.includes(id) ? current.filter(x => x !== id) : [...current, id];
    });
    setError('');
  }

  function rate(dishKey: string, personId: string, feeling: Feeling) {
    setDishes(list => list.map(d => {
      if (d.key !== dishKey) return d;
      const ratings = { ...d.ratings };
      if (ratings[personId] === feeling) delete ratings[personId];
      else ratings[personId] = feeling;
      return { ...d, ratings };
    }));
    setError('');
  }

  async function save() {
    if (!shop || busy) return;
    if (!editing && !address.trim()) { setError('请先填写店铺地址'); return; }
    if (!dishes.length) { setError('至少填写一道菜'); return; }
    const picked = selected ?? [];
    const raters = [...(people.data ?? [])].sort(byCreatedAt).filter(p => picked.includes(p.id));
    if (!raters.length) { setError(people.loading ? '正在读取账号资料，请稍候' : '请至少选择一位同行的人'); return; }
    const unrated = dishes.find(d => raters.every(p => !d.ratings[p.id]));
    if (unrated) { setError(`「${unrated.name}」还没有任何人的评价`); return; }

    setBusy(true);
    setError('');
    try {
      let current = shop;
      if (!editing && address.trim() !== shop.address) {
        current = await api<Restaurant>(`/restaurants/${shop.id}`, { method: 'PUT', json: { address: address.trim(), version: shop.version } });
        setShop(current);
      }

      const dishIds: string[] = [];
      for (const draft of dishes) {
        if (draft.id) { dishIds.push(draft.id); continue; }
        const dish = await api<Dish>('/dishes', { method: 'POST', json: { name: draft.name, restaurantId: current.id } });
        dishIds.push(dish.id);
      }

      const original = edit.data?.meal;
      const opinions: { personId: string; dishId?: string; feeling: Feeling | null; again: boolean | null; note: string }[] = [];
      dishes.forEach((draft, index) => {
        raters.forEach(p => {
          const feeling = draft.ratings[p.id];
          const existing = editing && draft.id && original ? original.opinions.find(o => o.dishId === draft.id && o.personId === p.id) : undefined;
          if (feeling) opinions.push({ personId: p.id, dishId: dishIds[index], feeling, again: existing?.again ?? null, note: existing?.note ?? '' });
          else if (existing && (existing.again !== null || existing.note.trim())) opinions.push({ personId: p.id, dishId: dishIds[index], feeling: null, again: existing.again, note: existing.note });
        });
      });
      if (editing && original) {
        for (const old of original.opinions) {
          if (old.dishId || !raters.some(p => p.id === old.personId)) continue;
          opinions.push({ personId: old.personId, feeling: old.feeling, again: old.again, note: old.note });
        }
      }

      if (editing) {
        if (!mealId || !original) throw new Error('记录尚未加载完成，请稍后重试');
        await api(`/meals/${encodeURIComponent(mealId)}`, { method: 'PUT', json: {
          restaurantId: original.restaurantId,
          date: original.date,
          mode: original.mode,
          amount: original.amount,
          note: original.note,
          people: raters.map(p => p.id),
          dishes: dishIds,
          opinions,
          photos: original.photos,
          version: original.version
        } });
      } else {
        mealDate.current ??= new Date().toISOString();
        const payload = {
          restaurantId: current.id,
          date: mealDate.current,
          mode: 'dine-in' as const,
          people: raters.map(p => p.id),
          dishes: dishIds,
          opinions
        };
        await api('/meals', { method: 'POST', key: `record-${digest(JSON.stringify(payload))}`, json: payload });
      }
      navigate(backTo, true);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  if (editing && !shop) return <>
    <PageHead title="编辑记录" back="/record" sub="正在读取这次记录" />
    <LoadState error={edit.error} onRetry={edit.reload} />
  </>;

  if (!shop) return <>
    <PageHead title="新增记录" back="/record" sub="先在地图上选一家店" />
    <ShopPicker onPick={selectShop} />
  </>;

  const peopleList = [...(people.data ?? [])].sort(byCreatedAt);
  const picked = selected ?? [];
  const raters = peopleList.filter(p => picked.includes(p.id));
  const missingAddress = !editing && !address.trim();
  const missingPeople = raters.length === 0;
  const missingRating = dishes.some(d => raters.every(p => !d.ratings[p.id]));
  const saveDisabled = busy || missingAddress || !dishes.length || missingPeople || missingRating || people.loading || !!people.error;

  return <>
    <PageHead title={editing ? '编辑记录' : '新增记录'} back={backTo} sub={editing ? '调整同行人和菜品评价，保存后更新原记录' : '填菜名，选好吃、良好、一般或不好吃'} />

    <section className="card" aria-label="选中的店铺">
      <div className="shop-head">
        <div>
          <h2>{shop.name}</h2>
          <p className="muted small">{address || '还没有店铺地址'}</p>
        </div>
        {editing ? <span className="badge">原店铺</span> : <Button variant="ghost" className="shop-change" aria-label="换一家店" onClick={() => { setShop(null); setDishes([]); setName(''); setError(''); }}>换店</Button>}
      </div>
      {!editing && missingAddress && <Field label="店铺地址（必填）">
        <input value={address} maxLength={300} onChange={e => setAddress(e.target.value)} placeholder="例如：广州市天河区体育西路 100 号" />
      </Field>}
    </section>

    <section className="card" aria-labelledby="who">
      <h2 className="card-title" id="who">这次和谁</h2>
      {people.error
        ? <Notice tone="error" action={<Button variant="soft" onClick={people.reload}>重试</Button>}>{people.error}</Notice>
        : !people.data
          ? <p className="muted small">正在加载人物…</p>
          : peopleList.length
            ? <>
              <div className="chips">{peopleList.map(p => <Chip key={p.id} on={picked.includes(p.id)} onClick={() => togglePerson(p.id)}>{p.name}</Chip>)}</div>
              <p className="muted small">每个人分别评价；没吃某道菜的人可以跳过。</p>
            </>
            : <p className="muted small">还没有人物，请先到“我的 → 资料管理”添加。</p>}
    </section>

    <section className="card" aria-labelledby="what">
      <h2 className="card-title" id="what">吃了什么</h2>
      <form className="inline-add" onSubmit={e => { e.preventDefault(); addDish(); }}>
        <input aria-label="菜名" value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="输入菜名" />
        <Button type="submit" variant="soft" disabled={!name.trim()}>添加</Button>
      </form>
      {!raters.length && <p className="muted small">先在上方选择这次和谁，再评价菜品。</p>}
      {!dishes.length
        ? <p className="muted small">还没有菜，先输入一道菜名。</p>
        : <ul className="plain-list">
          {dishes.map(d => <li key={d.key} className="record-dish">
            <div className="split">
              <strong>{d.name}</strong>
              <Button variant="ghost" aria-label={`删除 ${d.name}`} onClick={() => { setDishes(list => list.filter(x => x.key !== d.key)); setError(''); }}><X size={16} aria-hidden /></Button>
            </div>
            <div className="dish-people">
              {raters.map(p => <div className="dish-person" key={p.id}>
                <span className="rate-who">{p.name}</span>
                <div className="feeling" role="group" aria-label={`${p.name}对${d.name}的评价`}>
                  {FEELINGS.map(({ value, label }) => <button key={value} type="button" className={`feel feel-${value}${d.ratings[p.id] === value ? ' is-on' : ''}`}
                    aria-pressed={d.ratings[p.id] === value} onClick={() => rate(d.key, p.id, value)}>{label}</button>)}
                </div>
              </div>)}
            </div>
          </li>)}
        </ul>}
    </section>

    <div className="save-bar">
      {error && <Notice tone="error">{error}</Notice>}
      <p className="muted small">{missingAddress ? '先补店铺地址' : !dishes.length ? '至少添加一道菜' : missingPeople ? '至少选择一位同行的人' : missingRating ? '每道菜至少给一个人评价' : editing ? '保存后会更新这条记录' : '保存后会记在这家店下面'}</p>
      <Button className="btn-block" disabled={saveDisabled} onClick={() => void save()}>{busy ? '保存中…' : editing ? '保存修改' : '保存这一顿'}</Button>
    </div>
  </>;
}

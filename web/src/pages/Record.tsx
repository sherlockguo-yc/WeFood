import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { api, message, newKey, type Dish, type Feeling, type Person, type Restaurant } from '../api.js';
import { ShopPicker } from '../components/ShopPicker.js';
import { Button, Field, Notice, PageHead, useLoad } from '../components/Ui.js';
import { navigate } from '../router.js';

type DraftDish = { key: string; name: string; feeling: Feeling | null };

const FEELINGS: { value: Feeling; label: string }[] = [
  { value: 'like', label: '好吃' },
  { value: 'neutral', label: '一般' },
  { value: 'dislike', label: '不好吃' }
];

const digest = (value: string) => {
  let hash = 7;
  for (const char of value) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash.toString(36);
};

export function Record() {
  const [shop, setShop] = useState<Restaurant | null>(null);
  const [address, setAddress] = useState('');
  const [dishes, setDishes] = useState<DraftDish[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mealDate = useRef<string | null>(null);
  const people = useLoad(() => api<Person[]>('/people'), []);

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
    setDishes(list => [...list, { key: newKey(), name: value, feeling: null }]);
    setName('');
    setError('');
  }

  function rate(key: string, feeling: Feeling) {
    setDishes(list => list.map(d => d.key === key ? { ...d, feeling } : d));
    setError('');
  }

  async function save() {
    if (!shop || busy) return;
    if (!address.trim()) { setError('请先填写店铺地址'); return; }
    if (!dishes.length) { setError('至少填写一道菜'); return; }
    if (dishes.some(d => !d.feeling)) { setError('请给每道菜选择好吃、一般或不好吃'); return; }
    const me = people.data?.find(p => p.name === '我') ?? people.data?.[0];
    if (!me) { setError(people.loading ? '正在读取账号资料，请稍候' : '还没有可以评价的人物，请先到“我的”添加'); return; }

    setBusy(true);
    setError('');
    try {
      let current = shop;
      if (address.trim() !== shop.address) {
        current = await api<Restaurant>(`/restaurants/${shop.id}`, { method: 'PUT', json: { address: address.trim(), version: shop.version } });
        setShop(current);
      }

      const dishIds: string[] = [];
      for (const draft of dishes) {
        const dish = await api<Dish>('/dishes', { method: 'POST', json: { name: draft.name, restaurantId: current.id } });
        dishIds.push(dish.id);
      }

      mealDate.current ??= new Date().toISOString();
      const payload = {
        restaurantId: current.id,
        date: mealDate.current,
        mode: 'dine-in' as const,
        people: [me.id],
        dishes: dishIds,
        opinions: dishes.map((draft, index) => ({ personId: me.id, dishId: dishIds[index], feeling: draft.feeling, again: null, note: '' }))
      };
      await api('/meals', { method: 'POST', key: `record-${digest(JSON.stringify(payload))}`, json: payload });
      navigate(`/restaurants/${current.id}`);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  if (!shop) return <>
    <PageHead title="记录" sub="先在地图上选一家店" />
    <ShopPicker onPick={selectShop} />
  </>;

  const missingAddress = !address.trim();
  const missingRating = dishes.some(d => !d.feeling);
  const saveDisabled = busy || missingAddress || !dishes.length || missingRating || people.loading || !!people.error;

  return <>
    <PageHead title="记录" sub="填菜名，选好吃、一般或不好吃" />

    <section className="card" aria-label="选中的店铺">
      <div className="split">
        <div>
          <h2>{shop.name}</h2>
          <p className="muted small">{address || '还没有店铺地址'}</p>
        </div>
        <Button variant="ghost" onClick={() => { setShop(null); setDishes([]); setName(''); setError(''); }}>换一家店</Button>
      </div>
      {missingAddress && <Field label="店铺地址（必填）">
        <input value={address} maxLength={300} onChange={e => setAddress(e.target.value)} placeholder="例如：广州市天河区体育西路 100 号" />
      </Field>}
    </section>

    <section className="card" aria-labelledby="what">
      <h2 className="card-title" id="what">吃了什么</h2>
      <form className="inline-add" onSubmit={e => { e.preventDefault(); addDish(); }}>
        <input aria-label="菜名" value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="输入菜名" />
        <Button type="submit" variant="soft" disabled={!name.trim()}>添加</Button>
      </form>
      {!dishes.length
        ? <p className="muted small">还没有菜，先输入一道菜名。</p>
        : <ul className="plain-list">
          {dishes.map(d => <li key={d.key} className="record-dish">
            <div className="split">
              <strong>{d.name}</strong>
              <Button variant="ghost" aria-label={`删除 ${d.name}`} onClick={() => { setDishes(list => list.filter(x => x.key !== d.key)); setError(''); }}><X size={16} aria-hidden /></Button>
            </div>
            <div className="feeling" role="group" aria-label={`${d.name}的评价`}>
              {FEELINGS.map(({ value, label }) => <button key={value} type="button" className={`feel feel-${value}${d.feeling === value ? ' is-on' : ''}`}
                aria-pressed={d.feeling === value} onClick={() => rate(d.key, value)}>{label}</button>)}
            </div>
          </li>)}
        </ul>}
    </section>

    {people.error && <Notice tone="error" action={<Button variant="soft" onClick={people.reload}>重试</Button>}>{people.error}</Notice>}

    <div className="save-bar">
      {error && <Notice tone="error">{error}</Notice>}
      <Button className="btn-block" disabled={saveDisabled} onClick={() => void save()}>{busy ? '保存中…' : '保存这一顿'}</Button>
      <p className="muted small">{missingAddress ? '先补店铺地址' : !dishes.length ? '至少添加一道菜' : missingRating ? '每道菜选一个评价' : '保存后会记在这家店下面'}</p>
    </div>
  </>;
}

import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  ApiError, api, message,
  type Brand, type DraftDish, type DraftOpinion, type OpinionConflict, type Person, type PlaceCandidate, type PoiConflict,
  type TagGroup, type VoiceDraft, type VoiceDraftData
} from '../api.js';
import { Button, Chip, ConfirmDialog, Field, FeelingPicker, Group, Link, LoadState, Notice, PageHead, TagInput, useLoad } from '../components/Ui.js';
import { VoiceRecorder, canRecordAudio } from '../components/VoiceRecorder.js';
import { RestaurantForm, type RestaurantInput } from './RestaurantForms.js';
import { navigate, setFlash } from '../router.js';

const toInput = (r: VoiceDraftData['restaurant']): RestaurantInput => ({
  name: r.name, brandName: r.brandName ?? '', address: r.address, location: r.location ?? null, note: r.note, tags: r.tags,
  budget: r.budget, wantToVisit: r.wantToVisit ?? false, photos: r.photos, menuQr: r.menuQr ?? null, menuUrl: r.menuUrl ?? '', menuProgram: r.menuProgram ?? ''
});
const pickData = (d: VoiceDraft): VoiceDraftData => ({
  transcript: d.transcript, restaurant: d.restaurant, placeCandidates: d.placeCandidates, dishes: d.dishes, opinions: d.opinions, warnings: d.warnings
});

/** 语音录入的隐私说明：文案已定稿，但暂时不对外展示，改 true 即上线。 */
const SHOW_AI_NOTICE = false;
const AI_NOTICE_TEXT = '说一段话或直接打字，WeFood 会整理成店铺、菜品和评价的草稿。录音和文字会发送给阿里云百炼做识别和整理，录音本身不会保存。';

/** 录入页：录音或打字 → 转写文本可编辑 → 生成草稿。 */
export function VoiceNewPage() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canRecord = useMemo(canRecordAudio, []);

  async function generate() {
    if (busy || !text.trim()) return;
    setBusy(true); setError('');
    try {
      const draft = await api<VoiceDraft>('/voice/drafts', { method: 'POST', json: { text } });
      navigate(`/voice/drafts/${encodeURIComponent(draft.id)}`, true);
    } catch (x) { setError(message(x)); }
    finally { setBusy(false); }
  }

  return <>
    <PageHead title="语音记一笔" back="/shops" />
    {SHOW_AI_NOTICE && <Notice tone="info">{AI_NOTICE_TEXT}</Notice>}
    {error && <Notice tone="error" action={<Button variant="soft" onClick={() => void generate()}>重试</Button>}>{error}</Notice>}
    <section className="card">
      {canRecord
        ? <VoiceRecorder onText={value => setText(prev => (prev.trim() ? `${prev.trim()} ${value}` : value))} disabled={busy} />
        : <p className="muted small">当前环境不能录音（需要 HTTPS 或浏览器支持），可以直接在下面打字。</p>}
      <Field label="你说的话">
        <textarea className="voice-input" maxLength={4000} value={text} onChange={e => setText(e.target.value)}
          placeholder="例如：今天在海岸城三楼吃了海底捞，点了毛肚和虾滑，人均一百二，毛肚很脆很好吃，虾滑一般，我老婆说太辣了" />
      </Field>
      <div className="row form-actions">
        <Button onClick={() => void generate()} disabled={busy || !text.trim()}>{busy ? '正在整理…' : '生成草稿'}</Button>
        <Button variant="ghost" onClick={() => navigate('/shops/new')}>手动添加店铺</Button>
      </div>
    </section>
    <p className="center"><Link to="/voice/drafts" className="muted small">查看未完成的草稿</Link></p>
  </>;
}

type EditState = { data: VoiceDraftData; form: RestaurantInput };

/** 草稿页：店铺复用现有表单，菜品和评价在同一个表单里增删改，一次提交。 */
export function VoiceDraftPage({ id }: { id: string }) {
  const loaded = useLoad(() => api<VoiceDraft>(`/voice/drafts/${encodeURIComponent(id)}`), [id]);
  const groups = useLoad(() => api<TagGroup[]>('/tag-options'), []);
  const brands = useLoad(() => api<Brand[]>('/brands'), []);
  const people = useLoad(() => api<Person[]>('/people'), []);
  const [edits, setEdits] = useState<EditState | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [saveNote, setSaveNote] = useState('');
  const [poi, setPoi] = useState<PoiConflict | null>(null);
  const [conflicts, setConflicts] = useState<OpinionConflict[] | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const base = useMemo<EditState | null>(() => (loaded.data ? { data: pickData(loaded.data), form: toInput(loaded.data.restaurant) } : null), [loaded.data]);
  const view = edits ?? base;
  const change = (fn: (state: EditState) => EditState) => setEdits(current => { const start = current ?? base; return start ? fn(start) : current; });

  /** 草稿已经落库；这里把用户的修改也自动存回去，离开页面不会丢。 */
  useEffect(() => {
    if (!view || busy) return;
    const timer = window.setTimeout(() => {
      void api(`/voice/drafts/${encodeURIComponent(id)}`, { method: 'PUT', json: { ...view.data, restaurant: { ...view.form, brandId: '', archived: false } } })
        .then(() => setSaveNote(''))
        .catch(() => setSaveNote('草稿自动保存失败，离开页面可能丢失这次修改'));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [view, busy, id]);

  const activePeople = (people.data ?? []).filter(p => !p.archived);
  const tasteGroups = (groups.data ?? []).filter(g => g.category === '口味');

  const updateDish = (index: number, patch: Partial<DraftDish>) => change(s => ({ ...s, data: { ...s.data, dishes: s.data.dishes.map((dish, i) => (i === index ? { ...dish, ...patch } : dish)) } }));
  const updateOpinion = (index: number, patch: Partial<DraftOpinion>) => change(s => ({ ...s, data: { ...s.data, opinions: s.data.opinions.map((opinion, i) => (i === index ? { ...opinion, ...patch } : opinion)) } }));
  const addDish = () => change(s => ({ ...s, data: { ...s.data, dishes: [...s.data.dishes, { name: '', tags: [], note: '' }] } }));
  const addOpinion = () => change(s => ({
    ...s,
    data: { ...s.data, opinions: [...s.data.opinions, { personId: activePeople[0]?.id ?? '', personName: activePeople[0]?.name ?? '', dishIndex: null, feeling: null, again: null, note: '' }] }
  }));
  const removeOpinion = (index: number) => change(s => ({ ...s, data: { ...s.data, opinions: s.data.opinions.filter((_, i) => i !== index) } }));
  const removeDish = (index: number) => change(s => {
    const removed = s.data.opinions.filter(opinion => opinion.dishIndex === index).length;
    setHint(removed ? `已同时移除 ${removed} 条针对这道菜的评价` : '');
    return {
      ...s,
      data: {
        ...s.data,
        dishes: s.data.dishes.filter((_, i) => i !== index),
        opinions: s.data.opinions
          .filter(opinion => opinion.dishIndex !== index)
          .map(opinion => (opinion.dishIndex !== null && opinion.dishIndex > index ? { ...opinion, dishIndex: opinion.dishIndex - 1 } : opinion))
      }
    };
  });
  const useCandidate = (candidate: PlaceCandidate) => {
    change(s => ({ ...s, form: { ...s.form, address: candidate.address || s.form.address, location: candidate.location, name: s.form.name.trim() ? s.form.name : candidate.name } }));
    /** 表单只在挂载时读 initial，选中候选后重新挂载一次让它带上新地址；onChange 已保证不会丢改动。 */
    setFormKey(key => key + 1);
    setHint('已填入地址和坐标；想再调整可以用「地图选店」。');
  };

  async function commit(policy?: 'skip' | 'overwrite', override?: RestaurantInput) {
    const restaurant = override ?? view?.form;
    if (!view || !restaurant || busy) return;
    setBusy(true); setError('');
    try {
      const result = await api<{ restaurantId: string; dishes: number; opinions: number; skipped: { personName: string; dishName: string }[] }>(`/voice/drafts/${encodeURIComponent(id)}/commit`, {
        method: 'POST',
        json: { restaurant: { ...restaurant, brandId: '', archived: false }, dishes: view.data.dishes, opinions: view.data.opinions, ...(policy ? { opinionPolicy: policy } : {}) }
      });
      setFlash(result.skipped.length ? `已添加店铺，跳过 ${result.skipped.length} 条已有评价` : '已添加店铺');
      navigate(`/restaurants/${encodeURIComponent(result.restaurantId)}`);
    } catch (x) {
      if (x instanceof ApiError && x.code === 'POI_EXISTS') setPoi(x.detail as PoiConflict);
      else if (x instanceof ApiError && x.code === 'OPINION_EXISTS') setConflicts(x.detail as OpinionConflict[]);
      else setError(message(x));
    } finally { setBusy(false); }
  }

  async function discard() {
    setBusy(true); setError('');
    try { await api(`/voice/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }); navigate('/shops'); }
    catch (x) { setError(message(x)); setBusy(false); }
  }

  const loadingError = loaded.error || people.error || groups.error || brands.error;
  if (!view || !people.data || !groups.data || !brands.data) {
    return <><PageHead title="确认草稿" back="/shops" />
      <LoadState error={loadingError || undefined} onRetry={() => { loaded.reload(); people.reload(); groups.reload(); brands.reload(); }} /></>;
  }
  const { data, form } = view;

  const extra = <>
    <section className="form-section">
      <h2 className="form-section-heading">菜品（{data.dishes.length}）</h2>
      {data.dishes.map((dish, index) => (
        <div className="draft-item" key={index}>
          <div className="inline-add">
            <input aria-label={`第 ${index + 1} 道菜的菜名`} value={dish.name} maxLength={120} placeholder="菜名" onChange={e => updateDish(index, { name: e.target.value })} />
            <Button variant="ghost" aria-label={`删除第 ${index + 1} 道菜`} onClick={() => removeDish(index)}><Trash2 size={16} aria-hidden /></Button>
          </div>
          <details className="draft-more">
            <summary>标签与备注</summary>
            <TagInput label={`第 ${index + 1} 道菜的标签`} value={dish.tags} onChange={tags => updateDish(index, { tags })} groups={tasteGroups} />
            <Field label="备注"><textarea rows={2} maxLength={4000} value={dish.note} onChange={e => updateDish(index, { note: e.target.value })} /></Field>
          </details>
        </div>
      ))}
      <Button variant="soft" onClick={addDish}><Plus size={16} aria-hidden />添加一道菜</Button>
    </section>

    <section className="form-section">
      <h2 className="form-section-heading">评价（{data.opinions.length}）</h2>
      {data.opinions.map((opinion, index) => (
        <div className="draft-item" key={index}>
          <Group label="谁的感受">
            <div className="chips">
              {activePeople.map(person => <Chip key={person.id} on={opinion.personId === person.id} onClick={() => updateOpinion(index, { personId: person.id, personName: person.name })}>{person.name}</Chip>)}
            </div>
          </Group>
          {!activePeople.some(person => person.id === opinion.personId) && <p className="warn-line">请选择评价人（原话：{opinion.personName || '没识别出来'}）</p>}
          <Group label="评价对象">
            <div className="chips">
              <Chip on={opinion.dishIndex === null} onClick={() => updateOpinion(index, { dishIndex: null })}>店铺整体</Chip>
              {data.dishes.map((dish, dishIndex) => <Chip key={dishIndex} on={opinion.dishIndex === dishIndex} onClick={() => updateOpinion(index, { dishIndex })}>{dish.name || `第 ${dishIndex + 1} 道菜`}</Chip>)}
            </div>
          </Group>
          <FeelingPicker name={activePeople.find(p => p.id === opinion.personId)?.name ?? opinion.personName ?? '某人'} feeling={opinion.feeling} again={opinion.again} onChange={value => updateOpinion(index, value)} />
          <Field label="一句话（可选）"><textarea rows={2} maxLength={2000} value={opinion.note} onChange={e => updateOpinion(index, { note: e.target.value })} /></Field>
          <Button variant="ghost" onClick={() => removeOpinion(index)}><Trash2 size={16} aria-hidden />删除这条评价</Button>
        </div>
      ))}
      <Button variant="soft" onClick={addOpinion}><Plus size={16} aria-hidden />添加一条评价</Button>
    </section>
  </>;

  return <>
    <PageHead title="确认草稿" back="/shops" sub={form.name || '还没填店名'} />
    {data.warnings.length > 0 && <Notice tone="warn"><ul className="reasons">{data.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></Notice>}
    {error && <Notice tone="error">{error}</Notice>}
    {hint && <Notice tone="info">{hint}</Notice>}
    {saveNote && <Notice tone="warn">{saveNote}</Notice>}

    {data.placeCandidates.length > 0 && <section className="card">
      <h2 className="card-title">地图候选</h2>
      <p className="muted small">选一个候选会填好地址和坐标；不选就只保留文字地址。</p>
      <ul className="poi-list">
        {data.placeCandidates.map((candidate, index) => <li key={index}>
          <div><strong>{candidate.name}</strong><p className="muted small">{candidate.address}</p></div>
          <Button variant="soft" onClick={() => useCandidate(candidate)}>用这个位置</Button>
        </li>)}
      </ul>
    </section>}

    <RestaurantForm key={formKey} mode="create" initial={form} groups={groups.data} brands={brands.data}
      submitLabel="保存到记忆库" onSubmit={async value => { await commit(undefined, value); }} onChange={value => change(s => ({ ...s, form: value }))} extra={extra} />

    <div className="row form-actions">
      <Button variant="danger" onClick={() => setDiscarding(true)} disabled={busy}>丢弃这份草稿</Button>
    </div>

    {poi && <ConfirmDialog title="这家店已经在记忆库里了" confirmLabel="查看这家店" cancelLabel="返回改位置" onConfirm={() => { setPoi(null); navigate(`/restaurants/${encodeURIComponent(poi.id)}`); }} onCancel={() => setPoi(null)}>
      「{poi.name}」{poi.address ? `（${poi.address}）` : ''}已经收录过。为了不覆盖原来的记录，这次没有保存；你可以直接去这家店补充菜品和评价，或者回草稿换一个位置。
    </ConfirmDialog>}

    {conflicts && <ConfirmDialog title="有人已经评价过其中一项" confirmLabel="覆盖已有评价" cancelLabel="跳过这些评价"
      onConfirm={() => { setConflicts(null); void commit('overwrite'); }} onCancel={() => { setConflicts(null); void commit('skip'); }}>
      <ul className="reasons">
        {conflicts.map((item, index) => <li key={index}>{item.personName} 对「{item.dishName}」已有评价{item.note ? `：${item.note}` : ''}</li>)}
      </ul>
      <p className="muted small">覆盖会替换成这次的内容；跳过则保留原来的评价。</p>
    </ConfirmDialog>}

    {discarding && <ConfirmDialog title="丢弃这份草稿？" confirmLabel="丢弃" cancelLabel="保留" danger onConfirm={() => { setDiscarding(false); void discard(); }} onCancel={() => setDiscarding(false)}>
      丢弃后无法恢复。
    </ConfirmDialog>}
  </>;
}

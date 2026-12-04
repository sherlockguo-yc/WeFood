import { useState } from 'react';
import { Copy, UserPlus, Users } from 'lucide-react';
import { api, message, type UserInfo } from '../api.js';
import { Button, ConfirmDialog, LoadState, Notice, PageHead, copyText, useLoad } from '../components/Ui.js';

type FamilyMember = { id: string; username: string; role: string; isOwner: boolean };
type FamilyInfo = { ownerId: string; members: FamilyMember[] };

export function Family({ user }: { user: UserInfo }) {
  const family = useLoad(() => api<FamilyInfo>('/auth/family'), []);
  const [invite, setInvite] = useState('');
  const [removing, setRemoving] = useState<FamilyMember | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const isOwner = !!family.data && family.data.ownerId === user.id;

  async function createInvite() {
    setMsg(null);
    try {
      const r = await api<{ token: string }>('/auth/family-invites', { method: 'POST' });
      setInvite(`${location.origin}/join?family=${r.token}`);
    } catch (x) { setMsg({ tone: 'error', text: message(x) }); }
  }

  async function removeMember(member: FamilyMember) {
    setMsg(null);
    try {
      await api(`/auth/family/members/${encodeURIComponent(member.id)}`, { method: 'DELETE' });
      family.reload();
      setMsg({ tone: 'ok', text: `已将「${member.username}」移出家庭` });
    } catch (x) { setMsg({ tone: 'error', text: message(x) }); }
  }

  return (
    <>
      <PageHead title="家庭" back="/me" />
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {!family.data ? <LoadState error={family.error} onRetry={family.reload} /> : (
        <section className="card" aria-labelledby="family-members-title">
          <div className="card-head">
            <h2 className="card-title" id="family-members-title">家庭成员</h2>
            <span className="muted small">{family.data.members.length} 人</span>
          </div>
          <ul className="plain-list member-list">
            {family.data.members.map(member => (
              <li className="member-row" key={member.id}>
                <div className="member-person">
                  <span className="avatar member-avatar" aria-hidden>{member.username.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <strong>{member.username}{member.id === user.id && <span className="badge">我</span>}</strong>
                    <p className="muted small">{member.isOwner ? '家庭管理员' : '家庭成员'}</p>
                  </div>
                </div>
                {isOwner && !member.isOwner && <Button variant="ghost" onClick={() => setRemoving(member)}>移除</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {family.data && <section className="card" aria-labelledby="family-invite-title">
        <div className="card-head"><h2 className="card-title" id="family-invite-title">邀请家人</h2><UserPlus size={18} aria-hidden /></div>
        {isOwner ? <>
          <p className="muted small">对方注册后会加入这个家庭，共享同一份店铺、菜品和评价。邀请 7 天内有效，只能用一次。</p>
          {invite ? <div className="row"><Button variant="soft" onClick={async () => setMsg(await copyText(invite) ? { text: '已复制家庭邀请链接', tone: 'ok' } : { text: '复制失败，请稍后重试', tone: 'error' })}><Copy size={16} aria-hidden />复制邀请链接</Button></div>
            : <Button variant="soft" onClick={createInvite}><UserPlus size={16} aria-hidden />生成家庭邀请链接</Button>}
        </> : <p className="muted small family-note"><Users size={16} aria-hidden />只有家庭管理员可以邀请新成员。</p>}
      </section>}
      {removing && <ConfirmDialog title={`将「${removing.username}」移出家庭？`} confirmLabel="移出家庭" cancelLabel="取消" danger
        onConfirm={() => { const member = removing; setRemoving(null); void removeMember(member); }} onCancel={() => setRemoving(null)}>
        对方会失去这个家庭的数据访问权限。
      </ConfirmDialog>}
    </>
  );
}

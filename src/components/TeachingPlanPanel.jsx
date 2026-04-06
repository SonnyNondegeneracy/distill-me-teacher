import { useState, useEffect, useCallback } from 'react';

const panelStyle = { padding: 16, height: '100%', overflowY: 'auto', color: '#e0e0e0' };
const inputStyle = { width: '100%', padding: '8px 12px', border: '1px solid #444', borderRadius: 6, background: '#1a1a2e', color: '#e0e0e0', fontSize: 14, boxSizing: 'border-box' };
const btnStyle = { padding: '8px 16px', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 14, fontWeight: 600 };
const greenBtn = { ...btnStyle, background: '#3a6a3a', color: '#fff' };
const redBtn = { ...btnStyle, background: '#6a3a3a', color: '#fff' };
const cardStyle = { background: '#1a1a2e', border: '1px solid #333', borderRadius: 8, padding: 12, marginBottom: 10 };

export default function TeachingPlanPanel({ onStartLecture }) {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [topic, setTopic] = useState('');
  const [editingPlan, setEditingPlan] = useState(null);

  const fetchPlans = useCallback(async () => {
    try {
      const resp = await fetch('/api/plans');
      setPlans(await resp.json());
    } catch {}
  }, []);

  useEffect(() => { fetchPlans(); }, [fetchPlans]);

  const handleGenerate = async () => {
    if (!topic.trim()) return;
    setGenerating(true);
    try {
      const resp = await fetch('/api/plans/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: topic.trim() }),
      });
      const plan = await resp.json();
      if (plan.error) { alert(plan.error); return; }
      setPlans(prev => [plan, ...prev]);
      setTopic('');
    } catch (e) {
      alert('生成失败: ' + e.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleActivate = async (planId) => {
    try {
      await fetch(`/api/plans/${planId}/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      fetchPlans();
    } catch {}
  };

  const handleDelete = async (planId) => {
    if (!confirm('确认删除此教学计划？')) return;
    try {
      await fetch(`/api/plans/${planId}`, { method: 'DELETE' });
      setPlans(prev => prev.filter(p => p.id !== planId));
    } catch {}
  };

  const handleStartLecture = (plan, sectionIndex) => {
    if (onStartLecture) onStartLecture(plan.id, sectionIndex);
  };

  const statusBadge = (status) => {
    const colors = { active: '#4a8', draft: '#888', completed: '#666' };
    const labels = { active: '进行中', draft: '草稿', completed: '已完成' };
    return (
      <span style={{ background: colors[status] || '#666', color: '#fff', padding: '2px 8px', borderRadius: 10, fontSize: 11 }}>
        {labels[status] || status}
      </span>
    );
  };

  return (
    <div style={panelStyle}>
      <h3 style={{ margin: '0 0 12px', color: '#5a8a5a' }}>教学计划</h3>

      {/* Generate new plan */}
      <div style={{ ...cardStyle, display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          style={{ ...inputStyle, flex: 1 }}
          placeholder="输入主题，AI 自动生成教学计划..."
          value={topic}
          onChange={e => setTopic(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleGenerate()}
        />
        <button style={greenBtn} onClick={handleGenerate} disabled={generating}>
          {generating ? '生成中...' : '生成计划'}
        </button>
      </div>

      {/* Plans list */}
      {plans.length === 0 && (
        <p style={{ color: '#666', textAlign: 'center', marginTop: 40 }}>暂无教学计划。输入主题自动生成，或手动创建。</p>
      )}

      {plans.map(plan => (
        <div key={plan.id} style={{ ...cardStyle, borderColor: plan.status === 'active' ? '#5a8a5a' : '#333' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div>
              <strong>{plan.title}</strong>
              {plan.subject && <span style={{ color: '#888', marginLeft: 8 }}>{plan.subject}</span>}
            </div>
            {statusBadge(plan.status)}
          </div>

          {plan.objectives?.length > 0 && (
            <div style={{ fontSize: 12, color: '#999', marginBottom: 8 }}>
              目标：{plan.objectives.join('、')}
            </div>
          )}

          {/* Sections */}
          {plan.sections?.map((section, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'center', padding: '4px 0', borderTop: idx > 0 ? '1px solid #2a2a3e' : 'none' }}>
              <span style={{ flex: 1, fontSize: 13 }}>
                {idx + 1}. {section.title}
                {section.estimated_minutes && <span style={{ color: '#666', marginLeft: 6 }}>({section.estimated_minutes}min)</span>}
              </span>
              <button
                style={{ ...btnStyle, background: '#2a4a2a', color: '#8c8', fontSize: 11, padding: '3px 10px' }}
                onClick={() => handleStartLecture(plan, idx)}
                title="开始讲授此节"
              >
                讲课
              </button>
            </div>
          ))}

          {/* Actions */}
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            {plan.status !== 'active' && (
              <button style={{ ...btnStyle, background: '#2a4a3a', color: '#8c8', fontSize: 12, padding: '4px 12px' }} onClick={() => handleActivate(plan.id)}>
                设为当前
              </button>
            )}
            <button style={{ ...redBtn, fontSize: 12, padding: '4px 12px' }} onClick={() => handleDelete(plan.id)}>
              删除
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

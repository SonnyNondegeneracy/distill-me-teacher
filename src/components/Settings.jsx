import React, { useState, useEffect, useRef } from 'react';

export default function Settings() {
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const saveTimerRef = useRef(null);

  useEffect(() => {
    fetch('/api/settings').then(r => r.json()).then(setSettings).catch(console.error);
  }, []);

  const update = (path, value) => {
    setSettings(prev => {
      const next = { ...prev };
      const parts = path.split('.');
      let obj = next;
      for (let i = 0; i < parts.length - 1; i++) {
        obj[parts[i]] = { ...obj[parts[i]] };
        obj = obj[parts[i]];
      }
      obj[parts[parts.length - 1]] = value;

      // Debounced save
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        setSaving(true);
        const payload = {};
        const root = parts[0];
        payload[root] = next[root];
        fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(() => setSaving(false)).catch(() => setSaving(false));
      }, 500);

      return next;
    });
  };

  if (!settings) return <div style={{ color: '#666', fontSize: 12 }}>Loading...</div>;

  const inputStyle = {
    width: '100%', padding: '6px 10px', background: '#2a2a4a', border: '1px solid #444',
    borderRadius: 4, color: '#e0e0e0', fontSize: 12, boxSizing: 'border-box',
  };
  const labelStyle = { fontSize: 12, color: '#888', display: 'block', marginBottom: 2 };
  const sectionStyle = { marginBottom: 14 };
  const sectionTitle = { fontSize: 12, color: '#aaa', fontWeight: 600, marginBottom: 6, textTransform: 'uppercase' };

  return (
    <div style={{ overflowY: 'auto', flex: 1 }}>
      {saving && <div style={{ fontSize: 11, color: '#5a8a5a', marginBottom: 4 }}>保存中...</div>}

      {/* DistillMe Path */}
      <div style={sectionStyle}>
        <div style={sectionTitle}>DistillMe 路径</div>
        <label style={labelStyle}>distill-me 项目路径</label>
        <input style={inputStyle} value={settings.distillMePath || ''} onChange={e => update('distillMePath', e.target.value)} placeholder="/path/to/distill-me" />
      </div>

      {/* LLM */}
      <div style={sectionStyle}>
        <div style={sectionTitle}>LLM API</div>
        <label style={labelStyle}>API Key</label>
        <input style={inputStyle} value={settings.anthropic?.apiKey || ''} onChange={e => update('anthropic.apiKey', e.target.value)} placeholder="sk-..." type="password" />
        <label style={{ ...labelStyle, marginTop: 6 }}>Base URL</label>
        <input style={inputStyle} value={settings.anthropic?.baseUrl || ''} onChange={e => update('anthropic.baseUrl', e.target.value)} />
        <label style={{ ...labelStyle, marginTop: 6 }}>Model</label>
        <input style={inputStyle} value={settings.anthropic?.model || ''} onChange={e => update('anthropic.model', e.target.value)} />
      </div>

      {/* TTS */}
      <div style={sectionStyle}>
        <div style={sectionTitle}>TTS API (DashScope)</div>
        <label style={labelStyle}>API Key</label>
        <input style={inputStyle} value={settings.dashscope?.apiKey || ''} onChange={e => update('dashscope.apiKey', e.target.value)} placeholder="sk-..." type="password" />
        <label style={{ ...labelStyle, marginTop: 6 }}>TTS Model</label>
        <input style={inputStyle} value={settings.dashscope?.ttsModel || ''} onChange={e => update('dashscope.ttsModel', e.target.value)} />
      </div>

      {/* Persona */}
      <div style={sectionStyle}>
        <div style={sectionTitle}>教师人格</div>
        <label style={labelStyle}>Slug</label>
        <input style={inputStyle} value={settings.persona?.slug || ''} onChange={e => update('persona.slug', e.target.value)} />
        <label style={{ ...labelStyle, marginTop: 6 }}>学生ID</label>
        <input style={inputStyle} value={settings.persona?.userId || ''} onChange={e => update('persona.userId', e.target.value)} />
      </div>

      {/* Knowledge */}
      <div style={sectionStyle}>
        <div style={sectionTitle}>知识检索</div>
        <label style={labelStyle}>默认重要性</label>
        <input style={inputStyle} type="number" step="0.05" min="0" max="1" value={settings.knowledge?.defaultImportance || 0.85} onChange={e => update('knowledge.defaultImportance', parseFloat(e.target.value))} />
        <label style={{ ...labelStyle, marginTop: 6 }}>Top-K</label>
        <input style={inputStyle} type="number" min="1" max="50" value={settings.knowledge?.topK || 12} onChange={e => update('knowledge.topK', parseInt(e.target.value))} />
      </div>

      {/* Image Generation */}
      <div style={sectionStyle}>
        <div style={sectionTitle}>图片生成</div>
        <label style={labelStyle}>API Key（留空则使用 DashScope Key）</label>
        <input style={inputStyle} value={settings.imageGen?.apiKey || ''} onChange={e => update('imageGen.apiKey', e.target.value)} placeholder="留空使用 DashScope Key" type="password" />
        <label style={{ ...labelStyle, marginTop: 6 }}>Base URL</label>
        <input style={inputStyle} value={settings.imageGen?.baseUrl || ''} onChange={e => update('imageGen.baseUrl', e.target.value)} placeholder="https://dashscope.aliyuncs.com" />
        <label style={{ ...labelStyle, marginTop: 6 }}>Model</label>
        <input style={inputStyle} value={settings.imageGen?.model || ''} onChange={e => update('imageGen.model', e.target.value)} placeholder="wanx-v1" />
        <label style={{ ...labelStyle, marginTop: 6 }}>Size</label>
        <input style={inputStyle} value={settings.imageGen?.size || ''} onChange={e => update('imageGen.size', e.target.value)} placeholder="1024*1024" />
      </div>
    </div>
  );
}

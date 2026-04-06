import React, { useState, useEffect, useRef, useCallback } from 'react';

const STEPS = {
  load: '加载人格',
  flatten: '平面化教学档案',
  scan: '扫描文件',
  init: '初始化',
  profile: '提取教学人格',
  memories: '提取记忆',
  index: '构建索引',
  links: '生成链接',
  skill: '生成技能',
  voice: '克隆声音',
  knowledge: '处理知识库',
  knowledge_index: '知识索引',
  markdone: '完成收尾',
  diff: '检测变更',
};

function fmtChars(n) {
  if (!n) return '0';
  if (n < 1000) return String(n);
  if (n < 1000000) return (n / 1000).toFixed(1) + 'K';
  return (n / 1000000).toFixed(1) + 'M';
}

export default function DistillPanel({ currentSlug }) {
  const [slug, setSlug] = useState(currentSlug || '');
  const [name, setName] = useState('');
  const [files, setFiles] = useState([]);
  const [personas, setPersonas] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [mode, setMode] = useState('adapt'); // 'adapt' or 'create'
  const [selectedPersona, setSelectedPersona] = useState('');
  const fileInputRef = useRef(null);
  const logRef = useRef(null);

  useEffect(() => {
    if (currentSlug && !slug) setSlug(currentSlug);
  }, [currentSlug]);

  // Load existing personas
  useEffect(() => {
    fetch('/api/personas').then(r => r.json()).then(setPersonas).catch(() => {});
  }, []);

  const loadFiles = useCallback(async () => {
    if (!slug) return;
    try {
      const resp = await fetch(`/api/distill/files?slug=${encodeURIComponent(slug)}`);
      setFiles(await resp.json());
    } catch {}
  }, [slug]);

  useEffect(() => { loadFiles(); }, [loadFiles]);
  useEffect(() => { logRef.current?.scrollTo(0, logRef.current.scrollHeight); }, [steps]);

  const handleUpload = async (fileList) => {
    if (!fileList?.length) return;
    const s = slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
    if (!s) return;
    if (!slug) setSlug(s);
    setUploading(true);
    const formData = new FormData();
    formData.append('slug', s);
    for (const f of fileList) formData.append('files', f);
    try {
      await fetch(`/api/distill/upload?slug=${encodeURIComponent(s)}`, { method: 'POST', body: formData });
      await loadFiles();
    } catch {}
    setUploading(false);
  };

  const runPipeline = async () => {
    setRunning(true);
    setSteps([]);
    setResult(null);
    setError(null);

    const endpoint = mode === 'adapt'
      ? '/api/distill/adapt'
      : '/api/distill/create';

    const body = mode === 'adapt'
      ? { slug: selectedPersona || slug }
      : { slug, name: name || slug };

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!resp.ok) {
        const err = await resp.json();
        setError(err.error || 'Request failed');
        setRunning(false);
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        let eventType = null;
        for (const line of lines) {
          if (line.startsWith('event: ')) eventType = line.slice(7).trim();
          else if (line.startsWith('data: ') && eventType) {
            try {
              const data = JSON.parse(line.slice(6));
              if (eventType === 'progress') {
                setSteps(prev => {
                  const idx = prev.findIndex(s => s.step === data.step);
                  if (idx >= 0) { const next = [...prev]; next[idx] = data; return next; }
                  return [...prev, data];
                });
              } else if (eventType === 'done') setResult(data);
              else if (eventType === 'error') setError(data.message);
            } catch {}
            eventType = null;
          }
        }
      }
    } catch (e) { setError(e.message); }
    setRunning(false);
  };

  return (
    <div style={{ overflowY: 'auto', flex: 1 }}>
      {/* Mode selector */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button onClick={() => setMode('adapt')} style={{
          flex: 1, padding: '8px 0', fontSize: 12, fontWeight: mode === 'adapt' ? 600 : 400,
          background: mode === 'adapt' ? '#2a3a2a' : 'transparent',
          border: `1px solid ${mode === 'adapt' ? '#5a8a5a' : '#444'}`,
          borderRadius: 6, color: mode === 'adapt' ? '#8a8' : '#666', cursor: 'pointer',
        }}>
          从已有人格创建
        </button>
        <button onClick={() => setMode('create')} style={{
          flex: 1, padding: '8px 0', fontSize: 12, fontWeight: mode === 'create' ? 600 : 400,
          background: mode === 'create' ? '#2a2a3a' : 'transparent',
          border: `1px solid ${mode === 'create' ? '#5a5aaa' : '#444'}`,
          borderRadius: 6, color: mode === 'create' ? '#aaf' : '#666', cursor: 'pointer',
        }}>
          全新蒸馏
        </button>
      </div>

      {/* Method A: Adapt existing persona */}
      {mode === 'adapt' && (
        <div style={{ marginBottom: 12 }}>
          <label style={{ fontSize: 12, color: '#888', display: 'block', marginBottom: 4 }}>选择已有人格</label>
          <select value={selectedPersona} onChange={e => setSelectedPersona(e.target.value)}
            style={{ width: '100%', padding: '8px 12px', background: '#2a2a4a', border: '1px solid #444', borderRadius: 6, color: '#e0e0e0', fontSize: 12 }}>
            <option value="">-- 选择 --</option>
            {personas.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <div style={{ fontSize: 12, color: '#666', marginTop: 4 }}>
            将已有人格的教学相关特质提取为教师档案
          </div>
        </div>
      )}

      {/* Method B: Fresh distillation */}
      {mode === 'create' && (
        <>
          <div style={{ marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: '#888', display: 'block', marginBottom: 4 }}>教师名称</label>
            <input value={name}
              onChange={e => { setName(e.target.value); setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/-+$/, '')); }}
              placeholder="例如 张教授"
              disabled={running}
              style={{ width: '100%', padding: '8px 12px', background: '#2a2a4a', border: '1px solid #444', borderRadius: 6, color: '#e0e0e0', fontSize: 12, boxSizing: 'border-box' }} />
          </div>

          {/* Upload */}
          <div
            onDrop={e => { e.preventDefault(); handleUpload(e.dataTransfer.files); }}
            onDragOver={e => e.preventDefault()}
            onClick={() => !running && fileInputRef.current?.click()}
            style={{ border: '2px dashed #444', borderRadius: 8, padding: '16px', textAlign: 'center', color: '#666', fontSize: 12, cursor: running ? 'default' : 'pointer', marginBottom: 12 }}>
            {uploading ? '上传中...' : '拖拽教师材料到这里或点击上传'}
            <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }}
              onChange={e => { handleUpload(e.target.files); e.target.value = ''; }} />
          </div>

          {/* File list */}
          {files.length > 0 && (
            <div style={{ marginBottom: 12, maxHeight: 120, overflowY: 'auto' }}>
              {files.map(f => (
                <div key={f.name} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 8px', fontSize: 12, color: '#bba', background: '#2a2a1a', borderRadius: 4, marginBottom: 1 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{f.name} <span style={{ color: '#666' }}>{Math.round(f.size / 1024)}KB</span></span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Run button */}
      {!running && !result && (
        <button onClick={runPipeline}
          disabled={(mode === 'adapt' && !selectedPersona) || (mode === 'create' && (!name || files.length === 0))}
          style={{
            width: '100%', padding: '10px 16px', fontSize: 12, fontWeight: 600,
            background: '#3a6a3a', border: 'none', borderRadius: 8, color: '#fff', cursor: 'pointer',
            opacity: ((mode === 'adapt' && !selectedPersona) || (mode === 'create' && (!name || files.length === 0))) ? 0.5 : 1,
            marginBottom: 12,
          }}>
          {mode === 'adapt' ? '创建教学分身' : '蒸馏'}
        </button>
      )}

      {/* Progress */}
      {steps.length > 0 && (
        <div ref={logRef} style={{ background: '#0d0d1a', borderRadius: 6, padding: 10, maxHeight: 180, overflowY: 'auto', marginBottom: 12 }}>
          {steps.map((s, i) => (
            <div key={i} style={{ fontSize: 12, padding: '3px 0', color: s.status === 'done' ? '#6b6' : s.status === 'error' ? '#f66' : '#aaa' }}>
              {s.status === 'done' ? '\u2713' : s.status === 'error' ? '\u2717' : '\u25CB'}{' '}
              {STEPS[s.step] || s.step}
              {s.current && s.total ? ` (${s.current}/${s.total})` : ''}
              {s.count != null ? ` - ${s.count} items` : ''}
              {s.error ? ` - ${s.error}` : ''}
            </div>
          ))}
        </div>
      )}

      {error && <div style={{ color: '#f66', fontSize: 12, padding: '8px 12px', background: '#2a1a1a', borderRadius: 6, marginBottom: 8 }}>Error: {error}</div>}

      {result && (
        <div style={{ color: '#6b6', fontSize: 12, padding: '12px 16px', background: '#1a2a1a', borderRadius: 8, textAlign: 'center' }}>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 4 }}>教学分身创建完成</div>
          <div style={{ color: '#8a8' }}>{result.name || result.slug}{result.memoryCount != null && ` - ${result.memoryCount} memories`}</div>
        </div>
      )}

      {running && <div style={{ textAlign: 'center', color: '#888', fontSize: 12, marginTop: 8 }}>处理中...</div>}
    </div>
  );
}

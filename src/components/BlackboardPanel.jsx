import React, { useState, useEffect } from 'react';

export default function BlackboardPanel({ blackboards = [] }) {
  const [history, setHistory] = useState([]);
  const [manualLatex, setManualLatex] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [error, setError] = useState(null);

  // Load history
  useEffect(() => {
    fetch('/api/blackboard/history')
      .then(r => r.json())
      .then(setHistory)
      .catch(() => {});
  }, [blackboards.length]);

  const handleCompile = async () => {
    if (!manualLatex.trim()) return;
    setCompiling(true);
    setError(null);
    try {
      const resp = await fetch('/api/blackboard/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latex: manualLatex }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error);
      setPreviewUrl(data.imageUrl);
      // Refresh history
      const hist = await fetch('/api/blackboard/history').then(r => r.json());
      setHistory(hist);
    } catch (e) {
      setError(e.message);
    }
    setCompiling(false);
  };

  return (
    <div style={{ overflowY: 'auto', flex: 1 }}>
      {/* Manual editor */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ fontSize: 12, color: '#888', marginBottom: 4, textTransform: 'uppercase' }}>LaTeX 编辑器</div>
        <textarea
          value={manualLatex}
          onChange={e => setManualLatex(e.target.value)}
          placeholder={`\\documentclass[border=10pt,varwidth]{standalone}\n\\usepackage{amsmath}\n\\begin{document}\n$E = mc^2$\n\\end{document}`}
          style={{
            width: '100%', height: 100, padding: 8,
            background: '#0d0d1a', border: '1px solid #333',
            borderRadius: 4, color: '#e0e0e0', fontSize: 12,
            fontFamily: 'monospace', resize: 'vertical',
            boxSizing: 'border-box',
          }}
        />
        <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
          <button onClick={handleCompile} disabled={compiling || !manualLatex.trim()}
            style={{
              padding: '6px 16px', fontSize: 12, background: '#3a6a3a', border: 'none',
              borderRadius: 4, color: '#fff', cursor: 'pointer',
              opacity: (compiling || !manualLatex.trim()) ? 0.5 : 1,
            }}>
            {compiling ? '编译中...' : '编译'}
          </button>
          <button onClick={() => setManualLatex(`\\documentclass[border=10pt,varwidth]{standalone}
\\usepackage{amsmath,amssymb}
\\begin{document}
\\[
  \\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}
\\]
\\end{document}`)}
            style={{ padding: '6px 12px', fontSize: 12, background: '#2a2a4a', border: '1px solid #444', borderRadius: 4, color: '#aaa', cursor: 'pointer' }}>
            示例
          </button>
        </div>
        {error && <div style={{ color: '#f66', fontSize: 11, marginTop: 4 }}>{error}</div>}
      </div>

      {/* Preview */}
      {previewUrl && (
        <div style={{ marginBottom: 12, textAlign: 'center' }}>
          <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>预览</div>
          <img src={previewUrl} alt="板书预览"
            style={{ maxWidth: '100%', borderRadius: 4, background: '#1a1a2e', border: '1px solid #333' }}
            onError={() => setPreviewUrl(null)} />
        </div>
      )}

      {/* History */}
      {history.length > 0 && (
        <div>
          <div style={{ fontSize: 12, color: '#888', marginBottom: 4, textTransform: 'uppercase' }}>
            历史板书 ({history.length})
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
            {history.slice(0, 12).map(item => (
              <div key={item.id} style={{
                background: '#1a1a2e', border: '1px solid #333', borderRadius: 4,
                padding: 4, cursor: 'pointer',
              }} onClick={() => {
                setPreviewUrl(item.imageUrl);
                setManualLatex(item.latex);
              }}>
                <img src={item.imageUrl} alt={item.id}
                  style={{ width: '100%', borderRadius: 2 }}
                  onError={(e) => { e.target.style.display = 'none'; }} />
                <div style={{ fontSize: 10, color: '#666', marginTop: 2 }}>
                  {new Date(item.createdAt).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {history.length === 0 && !previewUrl && (
        <div style={{ fontSize: 12, color: '#555', textAlign: 'center', padding: 16 }}>
          还没有板书。对话中的公式推导会自动生成板书。
        </div>
      )}
    </div>
  );
}

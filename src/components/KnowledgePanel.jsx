import React, { useState, useEffect, useRef, useCallback } from 'react';

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.aac']);

export default function KnowledgePanel({ currentSlug }) {
  const [files, setFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [subject, setSubject] = useState('');
  const [chapter, setChapter] = useState('');
  const fileInputRef = useRef(null);

  const loadFiles = useCallback(async () => {
    if (!currentSlug) return;
    try {
      const resp = await fetch(`/api/distill/knowledge/files?slug=${encodeURIComponent(currentSlug)}`);
      setFiles(await resp.json());
    } catch {}
  }, [currentSlug]);

  useEffect(() => { loadFiles(); }, [loadFiles]);

  const handleUpload = async (fileList) => {
    if (!fileList?.length || !currentSlug) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('slug', currentSlug);
    if (subject) formData.append('subject', subject);
    if (chapter) formData.append('chapter', chapter);
    for (const f of fileList) formData.append('files', f);
    try {
      await fetch(`/api/distill/knowledge/upload?slug=${encodeURIComponent(currentSlug)}`, { method: 'POST', body: formData });
      await loadFiles();
    } catch {}
    setUploading(false);
  };

  const handleDelete = async (fileName) => {
    try {
      await fetch(`/api/distill/knowledge/files/${encodeURIComponent(fileName)}?slug=${encodeURIComponent(currentSlug)}`, { method: 'DELETE' });
      await loadFiles();
    } catch {}
  };

  return (
    <div style={{ overflowY: 'auto', flex: 1 }}>
      {!currentSlug && (
        <div style={{ fontSize: 12, color: '#f96', padding: '8px', background: '#2a1a1a', borderRadius: 4, marginBottom: 12 }}>
          请先在设置中配置人格slug，或先完成蒸馏。
        </div>
      )}

      {/* Tags */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <div style={{ flex: 1 }}>
          <label style={{ fontSize: 12, color: '#888', display: 'block', marginBottom: 2 }}>科目</label>
          <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="例如 量子力学"
            style={{ width: '100%', padding: '6px 10px', background: '#2a2a4a', border: '1px solid #444', borderRadius: 4, color: '#e0e0e0', fontSize: 12, boxSizing: 'border-box' }} />
        </div>
        <div style={{ flex: 1 }}>
          <label style={{ fontSize: 12, color: '#888', display: 'block', marginBottom: 2 }}>章节</label>
          <input value={chapter} onChange={e => setChapter(e.target.value)} placeholder="例如 第三章"
            style={{ width: '100%', padding: '6px 10px', background: '#2a2a4a', border: '1px solid #444', borderRadius: 4, color: '#e0e0e0', fontSize: 12, boxSizing: 'border-box' }} />
        </div>
      </div>

      {/* Upload */}
      <div
        onDrop={e => { e.preventDefault(); handleUpload(e.dataTransfer.files); }}
        onDragOver={e => e.preventDefault()}
        onClick={() => fileInputRef.current?.click()}
        style={{ border: '2px dashed #444', borderRadius: 8, padding: '16px', textAlign: 'center', color: '#666', fontSize: 12, cursor: 'pointer', marginBottom: 12 }}>
        {uploading ? '上传中...' : '拖拽知识库文件到这里或点击上传'}
        <div style={{ fontSize: 11, color: '#555', marginTop: 4 }}>
          支持：教材、讲义、笔记、论文（txt, md, pdf, docx）
        </div>
        <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }}
          onChange={e => { handleUpload(e.target.files); e.target.value = ''; }} />
      </div>

      {/* File list */}
      {files.length > 0 && (
        <div>
          <div style={{ fontSize: 12, color: '#888', marginBottom: 4 }}>知识库文件 ({files.length})</div>
          <div style={{ maxHeight: 200, overflowY: 'auto' }}>
            {files.map(f => (
              <div key={f.name} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                padding: '4px 8px', fontSize: 12, color: '#bbb',
                background: f.ingested ? '#1a2a1a' : '#2a2a1a',
                borderLeft: f.ingested ? '2px solid #4a6a4a' : '2px solid #6a6a3a',
                borderRadius: 4, marginBottom: 1,
              }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                  {f.name}
                  <span style={{ color: '#666', marginLeft: 6 }}>{Math.round(f.size / 1024)}KB</span>
                  {f.ingested && <span style={{ color: '#4a6a4a', marginLeft: 6 }}>已处理</span>}
                </span>
                <button onClick={() => handleDelete(f.name)} style={{
                  background: 'none', border: 'none', color: '#666', cursor: 'pointer', fontSize: 12, padding: '0 4px',
                }}>x</button>
              </div>
            ))}
          </div>
        </div>
      )}

      {files.length === 0 && currentSlug && (
        <div style={{ fontSize: 12, color: '#555', textAlign: 'center', padding: 16 }}>
          还没有上传知识库文件
        </div>
      )}
    </div>
  );
}

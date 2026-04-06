import React, { useState, useEffect, useRef } from 'react';

export default function DistillPanel({ currentSlug }) {
  const [cloning, setCloning] = useState(false);
  const [cloneResult, setCloneResult] = useState(null);
  const [cloneError, setCloneError] = useState(null);
  const [styleProfile, setStyleProfile] = useState(null);
  const [uploadError, setUploadError] = useState(null);
  const [uploadOk, setUploadOk] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const cloneInputRef = useRef(null);
  const profileInputRef = useRef(null);

  // Load existing style profile
  useEffect(() => {
    fetch('/api/distill/style')
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data && Object.keys(data).length > 0) setStyleProfile(data); })
      .catch(() => {});
  }, []);

  // Voice clone handler
  const handleClone = async (file) => {
    if (!file) return;
    setCloning(true);
    setCloneResult(null);
    setCloneError(null);

    const formData = new FormData();
    formData.append('audio', file);
    if (currentSlug) formData.append('slug', currentSlug);
    formData.append('name', currentSlug || 'cloned');

    try {
      const resp = await fetch('/api/distill/clone', { method: 'POST', body: formData });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Clone failed');
      setCloneResult(data);
    } catch (e) {
      setCloneError(e.message);
    }
    setCloning(false);
  };

  // Style profile upload handler
  const handleProfileUpload = async (file) => {
    if (!file) return;
    setUploadError(null);
    setUploadOk(false);

    try {
      if (file.name.endsWith('.json')) {
        // JSON file: parse and send as JSON
        const text = await file.text();
        const profile = JSON.parse(text);
        const resp = await fetch(`/api/distill/style/upload?slug=${currentSlug || 'default'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(profile),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Upload failed');
        setStyleProfile(data.profile);
        setUploadOk(true);
      } else {
        throw new Error('请上传 .json 格式的风格配置文件');
      }
    } catch (e) {
      setUploadError(e.message);
    }
  };

  // Drag & drop for clone area
  const handleCloneDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleClone(file);
  };

  return (
    <div style={{ overflowY: 'auto', flex: 1 }}>
      {/* Section 1: Voice Clone */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 6 }}>声音克隆</div>
        <div
          onDrop={handleCloneDrop}
          onDragOver={e => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onClick={() => !cloning && cloneInputRef.current?.click()}
          style={{
            border: `2px dashed ${dragOver ? '#5a8a5a' : '#444'}`,
            borderRadius: 8,
            padding: '16px 12px',
            textAlign: 'center',
            color: dragOver ? '#8a8' : '#666',
            fontSize: 12,
            cursor: cloning ? 'default' : 'pointer',
            background: dragOver ? '#1a2a1a' : 'transparent',
            transition: 'all 0.2s',
          }}
        >
          {cloning ? '克隆中...' : '拖拽录音文件或点击上传（取前10秒）'}
          <div style={{ fontSize: 11, color: '#555', marginTop: 2 }}>mp3/wav/m4a/ogg</div>
          <input
            ref={cloneInputRef}
            type="file"
            accept="audio/*"
            style={{ display: 'none' }}
            onChange={e => { handleClone(e.target.files?.[0]); e.target.value = ''; }}
          />
        </div>
        {cloneResult && (
          <div style={{ color: '#6b6', fontSize: 11, marginTop: 4 }}>
            声音克隆成功: {cloneResult.voiceId?.slice(-12)}
          </div>
        )}
        {cloneError && (
          <div style={{ color: '#f66', fontSize: 11, marginTop: 4 }}>{cloneError}</div>
        )}
      </div>

      {/* Section 2: Style Profile Upload */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 6 }}>语言风格配置</div>
        <button
          onClick={() => profileInputRef.current?.click()}
          style={{
            width: '100%',
            padding: '10px 0',
            fontSize: 12,
            color: '#aaa',
            background: '#1a1a2e',
            border: '1px dashed #444',
            borderRadius: 6,
            cursor: 'pointer',
          }}
        >
          上传 style_profile.json
        </button>
        <input
          ref={profileInputRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={e => { handleProfileUpload(e.target.files?.[0]); e.target.value = ''; }}
        />
        {uploadOk && (
          <div style={{ color: '#6b6', fontSize: 11, marginTop: 4 }}>风格配置已更新</div>
        )}
        {uploadError && (
          <div style={{ color: '#f66', fontSize: 11, marginTop: 4 }}>{uploadError}</div>
        )}
      </div>

      {/* Section 3: Current Style Profile */}
      {styleProfile && (
        <div style={{ background: '#1a1a2e', border: '1px solid #333', borderRadius: 8, padding: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#888', marginBottom: 8 }}>当前语言风格</div>
          {styleProfile.name && (
            <div style={{ fontSize: 13, color: '#ccc', marginBottom: 4 }}>{styleProfile.name}</div>
          )}
          {styleProfile.tone && (
            <div style={{ fontSize: 12, color: '#999', marginBottom: 2 }}>语气：{styleProfile.tone}</div>
          )}
          {styleProfile.catchphrases?.length > 0 && (
            <div style={{ fontSize: 12, color: '#999', marginBottom: 2 }}>
              口头禅：{styleProfile.catchphrases.join('、')}
            </div>
          )}
          {styleProfile.explanation_style && (
            <div style={{ fontSize: 12, color: '#999', marginBottom: 2 }}>
              解释风格：{styleProfile.explanation_style}
            </div>
          )}
          {styleProfile.humor_style && (
            <div style={{ fontSize: 12, color: '#999' }}>幽默风格：{styleProfile.humor_style}</div>
          )}
        </div>
      )}
    </div>
  );
}

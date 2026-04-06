import React from 'react';

export default function ConversationSidebar({
  conversations = [], activeConvoId, onNew, onSwitch, onDelete,
}) {
  return (
    <div style={{
      width: 200, flexShrink: 0, marginLeft: 10,
      display: 'flex', flexDirection: 'column',
      borderLeft: '1px solid #222', paddingLeft: 10,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <span style={{ fontSize: 12, color: '#888', textTransform: 'uppercase' }}>对话</span>
        <button onClick={onNew} style={{
          padding: '4px 10px', fontSize: 12, background: '#2a3a2a', border: '1px solid #3a5a3a',
          borderRadius: 4, color: '#8a8', cursor: 'pointer',
        }}>
          +
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {conversations.map(c => (
          <div
            key={c.id}
            onClick={() => onSwitch(c.id)}
            style={{
              padding: '8px 10px', marginBottom: 2, borderRadius: 6, cursor: 'pointer',
              background: c.id === activeConvoId ? '#1a2a1a' : 'transparent',
              border: c.id === activeConvoId ? '1px solid #3a5a3a' : '1px solid transparent',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}
          >
            <span style={{
              fontSize: 12, color: c.id === activeConvoId ? '#aaa' : '#666',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
            }}>
              {c.title || '新对话'}
            </span>
            <button
              onClick={e => { e.stopPropagation(); onDelete(c.id); }}
              style={{
                background: 'none', border: 'none', color: '#444', cursor: 'pointer',
                fontSize: 12, padding: '0 4px', flexShrink: 0,
              }}
            >
              x
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

'use client';

export const runtime = 'edge';

// Mira 對話單頁（手機用；桌機改用 layout.tsx 的右側 dock）
// SDD: polaris/mira/.agents/specs/mira-app/design.md §3.6.5

import Link from 'next/link';
import MiraChat from '../_shared/MiraChat';
import '../mira.css';

export default function MiraChatPage() {
  return (
    <main className="mira-page mira-chat-page">
      <header style={{ padding: '16px 0 4px' }}>
        <Link href="/mira/feed" style={{ color: '#888', fontSize: 14, textDecoration: 'none' }}>← 河道</Link>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#fff', margin: '6px 0 0' }}>💬 跟 Mira 對話</h1>
        <p style={{ color: '#888', fontSize: 12, marginTop: 2 }}>會先翻你的 wiki / 河道再回答</p>
      </header>
      <MiraChat />
    </main>
  );
}

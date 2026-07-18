import { redirect } from 'next/navigation';

// Mira 首頁 → redirect 到河道
// SDD: polaris/mira/.agents/specs/mira-app/design.md §5.2 v2.1
// v2.1 改側邊欄式版面後，原本的卡片入口導覽移到側邊欄（MiraSidebar），
// 首頁不再需要列入口，直接進河道（feed = 主要輸入/瀏覽頁）
export default function MiraHubPage() {
  redirect('/mira/feed');
}

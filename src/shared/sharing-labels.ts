import type { UiLanguage } from './languages'

const labels = {
  lane: ["字幕方向","字幕方向","Direction","字幕の方向","자막 방향"],
  scene: ["字幕来源","字幕來源","Caption source","字幕ソース","자막 소스"],
  live: ["实时翻译","即時翻譯","Live translation","リアルタイム翻訳","실시간 번역"],
  meeting: ["会议口译","會議口譯","Meeting","会議通訳","회의 통역"],
  background: ["背景样式","背景樣式","Background","背景スタイル","배경 스타일"],
  transparent: ["透明描边","透明描邊","Outline","縁取り","윤곽선"],
  pill: ["圆角底框","圓角底框","Rounded box","角丸ボックス","둥근 상자"],
  bar: ["通栏底条","通欄底條","Full-width bar","全幅バー","전체 너비"],
  chroma: ["绿幕","綠幕","Green screen","グリーンバック","녹색 화면"],
  limit: ["最多显示句数","最多顯示句數","Visible captions","最大表示件数","최대 표시 문장"],
  placement: ["垂直位置","垂直位置","Vertical position","縦位置","세로 위치"],
  top: ["顶部","頂端","Top","上","위"],
  bottom: ["底部","底部","Bottom","下","아래"],
  fade: ["自动淡出","自動淡出","Auto fade","自動フェード","자동 페이드"],
  example: ["今天我们一起讨论下一步计划。","今天我們一起討論下一步計畫。","Let’s discuss the next steps today.","今日は次の手順を話し合います。","오늘 다음 계획을 함께 논의하겠습니다."],
  loading: ["正在读取源地址…","正在讀取來源位址…","Getting source URL…","ソース URL を取得中…","소스 주소 가져오는 중…"],
  again: ["重新读取","重新讀取","Retry","再試行","다시 시도"],
  title: ["分享字幕","分享字幕","Share captions","字幕を共有","자막 공유"],
  share: ["分享","分享","Share","共有","공유"],
  active: ["分享中","分享中","Sharing","共有中","공유 중"],
  startFirst: ["启动同传后即可分享字幕。","啟動口譯後即可分享字幕。","Start interpreting to share captions.","通訳を開始すると字幕を共有できます。","통역을 시작하면 자막을 공유할 수 있습니다."],
  start: ["开始分享","開始分享","Start sharing","共有を開始","공유 시작"],
  stop: ["停止分享","停止分享","Stop sharing","共有を停止","공유 중지"],
  rotate: ["更换链接","更換連結","Replace link","リンクを更新","링크 교체"],
  network: ["局域网","區域網路","Local network","ローカルネットワーク","로컬 네트워크"],
  networkMissing: ["未检测到可用的局域网，请检查 Wi-Fi 或有线网络。","未偵測到可用的區域網路，請檢查 Wi-Fi 或有線網路。","No local network. Check Wi-Fi or Ethernet.","Wi-Fi または有線ネットワークを確認してください。","Wi-Fi 또는 유선 네트워크를 확인하세요."],
  language: ["字幕语言","字幕語言","Caption languages","字幕言語","자막 언어"],
  duration: ["有效期","有效期限","Expires","有効期限","유효 기간"],
  untilEnd: ["本场结束","本場結束","End of session","セッション終了時","세션 종료 시"],
  minutes: ["分钟","分鐘","min","分","분"],
  connections: ["个连接","個連線","connections","件の接続","개 연결"],
  outgoing: ["我方","我方","Outgoing","自分","내 발화"],
  incoming: ["对方","對方","Incoming","相手","상대방"],
  all: ["全部","全部","All","すべて","전체"],
  reset: ["重置此地址","重設此位址","Reset this URL","この URL をリセット","이 주소 초기화"],
  confirm: ["旧地址将永久失效，需在 OBS 中重新粘贴。","舊位址將永久失效，請在 OBS 中重新貼上。","The old URL will stop working. Paste the new URL in OBS.","古い URL は無効になります。新しい URL を OBS に貼り付けてください。","이전 주소는 무효화됩니다. 새 주소를 OBS에 붙여넣으세요."],
  sample: ["播放示例","播放範例","Play example","サンプルを再生","예시 재생"],
}

export function sharingLabels(language: UiLanguage) {
  const index = { 'zh-CN': 0, 'zh-TW': 1, 'zh-HK': 1, en: 2, ja: 3, ko: 4 }[language]
  return Object.fromEntries(Object.entries(labels).map(([key, values]) => [key, values[index]])) as Record<keyof typeof labels, string>
}

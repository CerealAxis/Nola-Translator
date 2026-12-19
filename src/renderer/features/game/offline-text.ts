import type { UiLanguage } from '@/i18n'

const labels = {
  exporting: ['正在导出', '正在匯出', '書き出し中', '내보내는 중', 'Exporting'],
  exported: ['导出成功', '匯出成功', '書き出しが完了しました', '내보내기 완료', 'Export successful'],
  exportEntry: ['无法确定启动文件，请用「选择游戏」导入可运行的游戏版本。', '無法判斷啟動檔，請以「選擇遊戲」匯入可執行的遊戲版本。', '起動ファイルを特定できません。「ゲームを選択」から実行可能なゲームを読み込んでください。', '실행 파일을 확인할 수 없습니다. 「게임 선택」에서 실행 가능한 게임을 가져오세요.', 'Could not identify the launcher. Use Select Game to import a runnable game.'],
  openOutput: ['打开文件夹', '開啟資料夾', 'フォルダーを開く', '폴더 열기', 'Open folder'],
  encoding: ['原文编码', '原文編碼', '原文の文字コード', '원문 인코딩', 'Source encoding'],
  autoEncoding: ['自动识别', '自動辨識', '自動検出', '자동 감지', 'Auto detect'],
  encodingHint: ['导入前设置，适用于 RPG Maker 2000/2003 和 KAG 脚本。', '匯入前設定，適用於 RPG Maker 2000/2003 和 KAG 指令碼。', 'RPG Maker 2000/2003 と KAG スクリプト用です。読み込み前に設定します。', 'RPG Maker 2000/2003 및 KAG 스크립트를 가져오기 전에 설정합니다.', 'Set before importing RPG Maker 2000/2003 games or KAG scripts.'],
  font: ['游戏字体', '遊戲字體', 'ゲームフォント', '게임 글꼴', 'Game font'],
  fontHint: ['选择系统字体，导出时应用到游戏译版。', '選擇系統字體，匯出時套用至遊戲譯版。', 'システムフォントを書き出す翻訳版に適用します。', '시스템 글꼴을 선택하면 내보낸 번역본에 적용됩니다.', 'Apply an installed font to the exported game.'],
  defaultFont: ['默认', '預設', '既定', '기본값', 'Default'],
  invalidFont: ['无法将该字体用于游戏译版', '無法將此字體用於遊戲譯版', 'このフォントは翻訳版で使用できません', '이 글꼴을 번역본에 사용할 수 없습니다', 'Could not use this font in the translated game'],
  fontSize: ['游戏字号', '遊戲字級', 'ゲームの文字サイズ', '게임 글자 크기', 'Game text size'],
  fontSizeHint: ['导出时按原字号缩放，适用于支持调整的文字区域。', '匯出時依原字級縮放，適用於支援調整的文字區域。', '書き出し時に対応するテキスト領域の文字サイズを拡大・縮小します。', '내보낼 때 크기 조정을 지원하는 게임 텍스트 영역에 적용합니다.', 'Scale supported game text areas on export.'],
  shorten: ['译文超过游戏字段长度，请缩短译文', '譯文超過遊戲欄位長度，請縮短譯文', 'ゲームの文字数制限を超えています。訳文を短くしてください', '게임의 길이 제한을 초과했습니다. 번역을 줄여 주세요', 'The translation does not fit in this game field. Shorten it to continue.'],
  packed: ['无法读取以下类型的游戏资源', '無法讀取以下類型的遊戲資源', '読み取れないゲームリソース', '읽을 수 없는 게임 리소스', 'Could not read these game resources'],
  review: ['译文未通过检查，已保留原内容', '譯文未通過檢查，已保留原內容', '訳文が検証に失敗したため、元の内容を保持しました。', '번역이 검사를 통과하지 못해 기존 내용을 유지했습니다.', 'The translation failed validation. The previous text was kept.'],
  direction: ['切换语言会保留当前原文。各语言的译文分别保留到关闭游戏。', '切換語言會保留目前原文。各語言的譯文分別保留到關閉遊戲。', '原文は維持され、ゲームを閉じるまで言語ごとの訳文が残ります。', '원문은 유지되며 게임을 닫을 때까지 언어별 번역이 보관됩니다.', 'The source stays the same. Each language keeps its translations until you close the game.'],
  pipeline: ['跟随网关使用当前翻译模型。分步翻译可单独选择模型。', '跟隨閘道使用目前的翻譯模型。分步翻譯可單獨選擇模型。', 'ゲートウェイの翻訳モデルを使うか、段階翻訳で個別に選択できます。', '게이트웨이의 번역 모델을 사용하거나 단계별 번역에서 모델을 직접 선택하세요.', 'Use the gateway translation model or choose a model in step-by-step mode.'],
  translated: ['翻译完成', '翻譯完成', '翻訳が完了しました', '번역 완료', 'Translation complete'],
  column: ['无法写入该语言列，请选择与原文列和标识列不同的目标语言。', '無法寫入此語言欄，請選擇與原文欄和識別欄不同的目標語言。', '原文やキーの列は上書きできません。別の翻訳先を選択してください。', '원문이나 키 열은 덮어쓸 수 없습니다. 다른 대상 언어를 선택하세요.', 'Choose another target language. The source and key columns cannot be overwritten.'],
  edit: ['编辑译文', '編輯譯文', '訳文を編集', '번역문 편집', 'Edit translation'],
  modelNotice: ['模型：{name}', '模型：{name}', 'モデル：{name}', '모델: {name}', 'Model: {name}'],
  retry: ['重新翻译', '重新翻譯', '再翻訳', '다시 번역', 'Translate again'],
  discard: ['关闭后会清除所有语言的临时译文。', '關閉後會清除所有語言的暫存譯文。', '閉じると全言語の一時的な訳文が消去されます。', '닫으면 모든 언어의 임시 번역이 지워집니다.', 'Closing discards temporary translations in all languages.'],
  live: ['实时翻译', '即時翻譯', 'リアルタイム翻訳', '실시간 번역', 'Real-time translation'],
  offline: ['离线翻译', '離線翻譯', 'オフライン翻訳', '오프라인 번역', 'Offline translation'],
  folder: ['选择文件夹', '選擇資料夾', 'ゲームフォルダーを選択', '게임 폴더 선택', 'Select game folder'],
  choose: ['选择游戏', '選擇遊戲', 'ゲームを選択', '게임 선택', 'Select game'],
  hint: ['选择游戏文件或文件夹以提取文本', '選擇遊戲檔案或資料夾以擷取文字', 'ゲームファイルまたはフォルダーを選んでテキストを抽出', '게임 파일이나 폴더를 선택해 텍스트를 추출하세요', 'Select a game file or folder to extract text'],
  cloud: ['游戏文本将发送给云端翻译服务。', '遊戲文字將傳送至雲端翻譯服務。', 'ゲームのテキストはクラウド翻訳サービスに送信されます。', '게임 텍스트가 클라우드 번역 서비스로 전송됩니다.', 'Game text will be sent to the cloud translation service.'],
  search: ['搜索原文或译文', '搜尋原文或譯文', '原文または訳文を検索', '원문 또는 번역문 검색', 'Search source or translation'],
  empty: ['未找到可读取的游戏文本', '找不到可讀取的遊戲文字', '読めるゲームテキストがありません', '읽을 수 있는 게임 텍스트가 없습니다', 'No readable game text found'],
  reading: ['正在提取文本', '正在擷取文字', 'テキストを抽出中', '텍스트 추출 중', 'Extracting text'],
  draft: ['导出对照表', '匯出對照表', '対訳表を書き出す', '대역표 내보내기', 'Export bilingual table'],
  restore: ['导入对照表', '匯入對照表', '対訳表を読み込む', '대역표 가져오기', 'Import bilingual table'],
  mismatch: ['请检查对照表的语言、原文和文件路径', '請檢查對照表的語言、原文和檔案路徑', '対訳表の言語、原文、パスを確認してください', '대역표의 언어, 원문과 경로를 확인하세요', 'Check the language, source text and paths in the bilingual table'],
  check: ['请保留原文中的控制符和换行', '請保留原文中的控制符號和換行', '制御文字と改行を保持してください', '제어 문자와 줄바꿈을 유지하세요', 'Keep the original control codes and line breaks'],
  target: ['译文', '譯文', '訳文', '번역문', 'Translation'],
  skipped: ['未读取的文件', '未讀取的檔案', '読み飛ばしたファイル', '건너뛴 파일', 'Files skipped'],
} as const

export function offlineText(language: UiLanguage) {
  const index = ['zh-CN', 'zh-TW', 'ja', 'ko', 'en'].indexOf(language === 'zh-HK' ? 'zh-TW' : language)
  return (key: keyof typeof labels) => labels[key][index] ?? labels[key][4]
}

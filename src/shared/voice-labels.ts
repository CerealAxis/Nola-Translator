import type { UiLanguage } from './languages'

const copy = {
  preparing: ['正在准备麦克风', '正在準備麥克風', 'Starting microphone', 'マイクを準備中', '마이크 준비 중'],
  listening: ['正在聆听', '正在聆聽', 'Listening', '聞き取り中', '듣는 중'],
  recognizing: ['正在识别', '正在辨識', 'Transcribing', '文字起こし中', '음성 인식 중'],
  translating: ['正在翻译', '正在翻譯', 'Translating', '翻訳中', '번역 중'],
  editing: ['正在改写', '正在改寫', 'Rewriting', '編集中', '수정 중'],
  thinking: ['正在思考', '正在思考', 'Thinking', '考え中', '생각 중'],
  writing: ['正在输入', '正在輸入', 'Inserting', '入力中', '입력 중'],
  done: ['已输入', '已輸入', 'Inserted', '入力しました', '입력 완료'],
  copied: ['已复制', '已複製', 'Copied', 'コピーしました', '복사됨'],
  cancel: ['取消', '取消', 'Cancel', 'キャンセル', '취소'],
  close: ['关闭', '關閉', 'Close', '閉じる', '닫기'],
  finish: ['结束录音', '結束錄音', 'Finish recording', '録音を終了', '녹음 종료'],
  stopAnswer: ['停止回答', '停止回答', 'Stop response', '回答を停止', '답변 중지'],
  pin: ['固定', '固定', 'Pin', '固定', '고정'],
  unpin: ['取消固定', '取消固定', 'Unpin', '固定を解除', '고정 해제'],
  follow: ['继续提问', '繼續提問', 'Ask a follow-up', '続けて質問', '추가 질문'],
  send: ['发送', '傳送', 'Send', '送信', '보내기'],
  newQuestion: ['新问题', '新問題', 'New question', '新しい質問', '새 질문'],
  back: ['返回', '返回', 'Back', '戻る', '뒤로'],
  bubble: ['查看回答', '查看回答', 'View answer', '回答を表示', '답변 보기'],
  minimize: ['折叠为气泡', '收合為氣泡', 'Fold into bubble', '折りたたむ', '접기'],
  open: ['转到工作台', '移至工作台', 'Open in workbench', 'ワークベンチで開く', '워크벤치에서 열기'],
  menu: ['更多操作', '更多操作', 'More actions', 'その他の操作', '더 보기'],
  settings: ['助手设置', '助理設定', 'Assistant settings', 'アシスタント設定', '도우미 설정'],
  hide: ['隐藏悬浮球', '隱藏浮球', 'Hide orb', 'フロートを隠す', '플로팅 버튼 숨기기'],
  speakText: ['朗读', '朗讀', 'Read aloud', '読み上げる', '읽어 주기'],
  stopSpeech: ['停止朗读', '停止朗讀', 'Stop reading', '読み上げを停止', '읽기 중지'],
  saved: ['问答历史', '問答記錄', 'History', '履歴', '대화 기록'],
  clear: ['清空历史', '清除記錄', 'Clear history', '履歴を消去', '기록 지우기'],
  confirm: ['确认清空', '確認清除', 'Confirm deletion', '削除を確認', '삭제 확인'],
  noHistory: ['还没有问答记录', '尚無問答記錄', 'No answers saved yet', 'まだ履歴はありません', '저장된 답변이 없습니다'],
  ocrData: ['来自屏幕文字识别', '來自螢幕文字辨識', 'Using screen OCR', '画面の文字認識を使用', '화면 문자 인식 사용'],
  retry: ['重新处理', '重新處理', 'Try again', '再試行', '다시 시도'],
  select: ['请先选中要编辑的文字', '請先選取要編輯的文字', 'Select the text to edit first', '先に編集する文字を選択してください', '먼저 편집할 텍스트를 선택하세요'],
  noSpeech: ['没有听到有效语音，请重试', '沒有聽到有效語音，請重試', 'No speech detected. Try again.', '音声が聞き取れませんでした', '음성이 감지되지 않았습니다'],
  sensitive: ['此处无法安全读取或写入，已停止', '此處無法安全讀取或寫入，已停止', 'Stopped to protect a private field', '安全のため処理を停止しました', '개인 정보 보호를 위해 중지했습니다'],
  selectionPermission: ['请在助手设置中允许向在线模型发送选区', '請在助理設定中允許傳送選取文字至線上模型', 'Allow online access to selected text in assistant settings', '設定で選択テキストのオンライン送信を許可してください', '도우미 설정에서 선택 텍스트의 온라인 전송을 허용하세요'],
  microphone: ['无法录音，请检查麦克风和权限', '無法錄音，請檢查麥克風和權限', 'Check microphone access and device', 'マイクと権限を確認してください', '마이크와 권한을 확인하세요'],
  model: ['请先在模型网关选择并启用模型', '請先在模型閘道選取並啟用模型', 'Select and enable a model in Model Gateway', 'モデルゲートウェイでモデルを有効にしてください', '모델 게이트웨이에서 모델을 선택하고 활성화하세요'],
  targetChanged: ['输入位置已变化，请手动复制', '輸入位置已變更，請手動複製', 'The target changed. Copy the result manually.', '入力先が変わりました。手動でコピーしてください', '입력 위치가 변경되었습니다. 직접 복사하세요'],
  incomplete: ['内容不完整，未替换原文', '內容不完整，未取代原文', 'Incomplete text. Nothing was replaced.', '内容が不完全なため置き換えませんでした', '내용이 불완전하여 교체하지 않았습니다'],
  unconfirmed: ['无法确认写入结果，请检查原窗口', '無法確認輸入結果，請檢查原視窗', 'Check the original window before pasting again', '貼り付け結果を元の画面で確認してください', '원래 창의 입력 결과를 확인하세요'],
  web: ['当前模型不支持联网检索', '目前的模型不支援網路搜尋', 'This model cannot search the web.', 'このモデルはウェブ検索に対応していません', '이 모델은 웹 검색을 지원하지 않습니다'],
  empty: ['模型没有返回正文', '模型沒有傳回正文', 'The model returned no text.', 'モデルからの回答がありません', '모델 응답이 비어 있습니다'],
  timedOut: ['处理超时，请重试', '處理逾時，請重試', 'The request timed out. Try again.', '時間切れです。再試行してください', '요청 시간이 초과되었습니다. 다시 시도하세요'],
  busy: ['请先结束当前任务', '請先結束目前的工作', 'Finish the current task first', '実行中の操作を終了してください', '현재 작업을 먼저 종료하세요'],
  failed: ['处理失败，请检查模型设置后重试', '處理失敗，請檢查模型設定後再試', 'Check model settings and try again', 'モデル設定を確認して再試行してください', '모델 설정을 확인하고 다시 시도하세요'],
  accessibility: ['请在系统设置中允许辅助功能', '請在系統設定中允許輔助使用', 'Allow Accessibility in System Settings', 'システム設定でアクセシビリティを許可してください', '시스템 설정에서 손쉬운 사용을 허용하세요'],
  screenFailed: ['无法读取当前窗口，请检查录屏权限或 OCR 模型', '無法讀取目前視窗，請檢查錄影權限或 OCR 模型', 'Check screen recording access and OCR model', '画面収録の権限と OCR モデルを確認してください', '화면 녹화 권한과 OCR 모델을 확인하세요'],
  conflict: ['快捷键已被占用，请重新设置', '快速鍵已被占用，請重新設定', 'Shortcut in use. Choose another.', '別のショートカットを選択してください', '이미 사용 중인 단축키입니다'],
} as const

export function voiceLabels(locale: UiLanguage) {
  const index = { 'zh-CN': 0, 'zh-TW': 1, 'zh-HK': 1, en: 2, ja: 3, ko: 4 }[locale]
  return Object.fromEntries(Object.entries(copy).map(([key, row]) => [key, row[index]])) as Record<keyof typeof copy, string>
}

export function voiceError(error: unknown, locale: UiLanguage) {
  const key = error instanceof Error ? error.message : String(error)
  const labels = voiceLabels(locale)
  if (['asr', 'llm', 'mt', 'tts', 'modelNotReady'].includes(key)) return labels.model + ' · ' + key.toUpperCase()
  if (key === 'shortcutConflict') return labels.conflict
  if (key === 'accessibilityPermissionRequired') return labels.accessibility
  if (/assistantPaste|RestoreFailed/.test(key)) return labels.unconfirmed
  if (/^assistant|targetUnavailable/.test(key)) return labels.targetChanged
  if (error instanceof DOMException && error.name === 'TimeoutError') return labels.timedOut
  if (/ocr|opencv|screenCapture/i.test(key)) return labels.screenFailed
  if (error instanceof DOMException && ['NotAllowedError', 'NotReadableError', 'NotFoundError', 'OverconstrainedError'].includes(error.name)) return labels.microphone
  return Object.hasOwn(labels, key) ? labels[key as keyof typeof labels] : labels.failed
}

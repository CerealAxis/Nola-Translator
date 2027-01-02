import type { UiLanguage } from '../../shared/languages'

const dictionary = {
  keyHint: ['填写服务商提供的 API 密钥。已有密钥时，留空可保留原值。', '填入服務商提供的 API 金鑰。已有金鑰時，留空可保留原值。', '填入服務商提供的 API 金鑰。已有金鑰時，留空可保留原值。', '서비스 제공자의 API 키를 입력하세요. 기존 키를 유지하려면 비워 두세요.', 'サービス提供元の API キーを入力します。空欄にすると保存済みのキーを保持します。', 'Enter the provider’s API key. Leave it blank to keep a saved key.'],
  captureHint: ['选择跟随光标、识别固定区域，或只捕获指定窗口。', '選擇跟隨游標、辨識固定區域，或只擷取指定視窗。', '選擇跟隨游標、辨識固定區域，或只擷取指定視窗。', '커서 주변, 고정 영역 또는 특정 창을 캡처합니다.', 'カーソル周辺、固定領域、指定したウィンドウから選びます。', 'Capture around the cursor, in fixed regions or in a selected window.'],
  ocrModeHint: ['选择何时识别文字，可按时间间隔、画面变化或键鼠操作触发。', '選擇何時辨識文字，可依時間間隔、畫面變化或鍵盤滑鼠操作觸發。', '選擇何時辨識文字，可按時間間隔、畫面變化或鍵盤滑鼠操作觸發。', '일정한 간격, 화면 변화 또는 키보드와 마우스 입력에 따라 문자를 인식합니다.', '一定間隔、画面の変化、キーボードやマウスの操作に応じて文字を認識します。', 'Run OCR on a timer, after the image settles or on mouse and keyboard input.'],
  intervalHint: ['间隔越短，识别越频繁，资源占用越高。', '間隔越短，辨識越頻繁，資源用量越高。', '間隔越短，辨識越頻繁，資源用量越高。', '간격이 짧을수록 인식 빈도와 리소스 사용량이 늘어납니다.', '間隔を短くすると認識の頻度が上がり、負荷も増えます。', 'Shorter intervals run OCR more often and use more resources.'],
  screenPipelineHint: ['跟随网关使用默认模型。分步翻译可分别选择文字识别和翻译模型。', '跟隨閘道使用預設模型。分步翻譯可分別選擇文字辨識和翻譯模型。', '跟隨閘道使用預設模型。分步翻譯可分別選擇文字辨識和翻譯模型。', '게이트웨이 기본 모델을 사용하거나 문자 인식 및 번역 모델을 따로 선택합니다.', 'ゲートウェイの既定モデルを使うか、文字認識と翻訳のモデルを個別に選びます。', 'Use the gateway defaults or choose separate OCR and translation models.'],
  voiceHint: ['选择朗读译文的音色，可选音色取决于模型和目标语言。', '選擇朗讀譯文的聲音，選項依模型和目標語言而定。', '選擇朗讀譯文的聲音，選項視乎模型和目標語言。', '번역문을 읽을 음성입니다. 모델과 대상 언어에 따라 선택할 수 있는 음성이 달라집니다.', '訳文を読み上げる声です。選択肢はモデルと翻訳先言語によって変わります。', 'Choose a voice for the translation. Available voices depend on the model and target language.'],
  apply: ['应用更改', '套用變更', '套用變更', '변경 적용', '変更を適用', 'Apply changes'],
  back: ['返回同传', '返回口譯', '返回傳譯', '통역으로 돌아가기', '通訳に戻る', 'Back to session'],
  next: ['开始下一段', '開始下一段', '開始下一段', '다음 구간 시작', '次のセッションを開始', 'Start next session'],
  restartHint: ['确认后会结束本段同传和分享，保留记录，再按新设置开始下一段。', '確認後會結束本段口譯和分享，保留紀錄，再依新設定開始下一段。', '確認後會結束本段傳譯和分享，保留記錄，再按新設定開始下一段。', '확인하면 통역과 공유를 종료하고 기록을 저장한 후 새 설정으로 시작합니다.', '確定すると通訳と共有を終了し、記録を保存して新しい設定で再開します。', 'Confirm to end this session and sharing, save the record and start a new session with these settings.'],
  audioBusy: ['停止同传后可以测试设备或更改虚拟声卡。', '停止口譯後可以測試裝置或變更虛擬音效卡。', '停止傳譯後可以測試裝置或更改虛擬音效卡。', '통역을 중지한 후 장치를 테스트하거나 가상 오디오 장치를 변경하세요.', '通訳を停止するとデバイスのテストや仮想オーディオの変更ができます。', 'Stop interpreting to test devices or change the virtual audio driver.'],
  inputHint: ['选择要识别的声音，可用麦克风、系统声音或单个应用。', '選擇要辨識的聲音，可用麥克風、系統聲音或單一應用程式。', '選擇要辨識的聲音，可用咪高峰、系統聲音或單一應用程式。', '마이크, 시스템 또는 앱 하나의 소리를 인식합니다.', 'マイク、システム音声、または特定のアプリを認識対象にします。', 'Capture a microphone, system audio or one application.'],
  revealOutputs: ['显示其他输出设备（需麦克风权限）', '顯示其他輸出裝置（需麥克風權限）', '顯示其他輸出裝置（需咪高峰權限）', '다른 출력 장치 표시(마이크 권한 필요)', '他の出力デバイスを表示（マイクの許可が必要）', 'Show other outputs (requires microphone access)'],
  micHint: ['选择收录现场人声的麦克风。', '選擇收錄現場人聲的麥克風。', '選擇收錄現場人聲的咪高峰。', '현장 음성을 입력할 마이크를 선택하세요.', '話し声を拾うマイクを選択します。', 'Select the microphone that captures speech in the room.'],
  outputHint: ['选择播放译音的扬声器或耳机。', '選擇播放譯音的喇叭或耳機。', '選擇播放譯音的揚聲器或耳機。', '통역을 재생할 스피커나 헤드폰을 선택하세요.', '訳音を再生するスピーカーやヘッドホンを選びます。', 'Select the speakers or headphones that play the translation.'],
  speakHint: ['选择目标语言后，可朗读该语言的译文。', '選擇目標語言後，可朗讀該語言的譯文。', '選擇目標語言後，可朗讀該語言的譯文。', '대상 언어를 선택하면 번역문을 읽어 줍니다.', '翻訳先の言語を選ぶと訳文を読み上げられます。', 'Select a target language to read the translation aloud.'],
  displayHint: ['只改变悬浮字幕的显示，不影响记录。', '只改變浮動字幕的顯示，不影響紀錄。', '只改變浮動字幕的顯示，不影響記錄。', '자막 표시만 바뀌며 기록에는 영향이 없습니다.', 'フローティング字幕の表示だけを変更し、記録には影響しません。', 'Only changes the floating captions. Saved records are unaffected.'],
  layoutHint: ['分区分别显示原文和译文，逐句将每句原文与译文排在一起。', '分區分別顯示原文和譯文，逐句將每句原文與譯文排在一起。', '分區分別顯示原文和譯文，逐句將每句原文與譯文排在一起。', '원문과 번역을 따로 표시하거나 문장별로 묶습니다.', '原文と訳文を別々の領域に表示するか、文ごとに並べます。', 'Show separate tracks or pair each sentence with its translation.'],
  add: ['添加译文', '新增譯文', '新增譯文', '번역 추가', '訳文を追加', 'Add translation'],
  remove: ['移除译文', '移除譯文', '移除譯文', '번역 제거', '訳文を削除', 'Remove translation'],
  speak: ['播报语言', '播報語言', '朗讀語言', '재생 언어', '読み上げ言語', 'Spoken language'],
  interrupted: ['同传已中断，请确认音频设备后恢复。', '同傳已中斷，請確認音訊裝置後恢復。', '傳譯已中斷，請確認音訊裝置後恢復。', '통역이 중단되었습니다. 오디오 장치를 확인한 후 재개하세요.', '通訳が中断しました。音声デバイスを確認してから再開してください。', 'Interpreting was interrupted. Check the audio devices before resuming.'],
  pair: ['并排显示', '並排顯示', '並排顯示', '나란히 보기', '並べて表示', 'Side by side'],
  one: ['单列显示', '單欄顯示', '單欄顯示', '한 열로 보기', '一列で表示', 'Single column'],
  catchUp: ['回到实时', '回到即時', '返回即時', '실시간으로 이동', '現在に追いつく', 'Catch up'],
  rate: ['译音速度', '譯音速度', '譯音速度', '재생 속도', '読み上げ速度', 'Playback speed'],
  missing: ['未收到音频，请检查输入设备', '未收到音訊，請檢查輸入裝置', '未收到音訊，請檢查輸入裝置', '오디오 입력 장치를 확인하세요', '音声入力デバイスを確認してください', 'No audio received. Check the input device.'],
  silent: ['未检测到声音，请检查音量', '未偵測到聲音，請檢查音量', '偵測不到聲音，請檢查音量', '소리가 없습니다. 볼륨을 확인하세요', '音声がありません。音量を確認してください', 'No sound detected. Check the volume.'],
  sound: ['正在收音', '正在收音', '正在收音', '입력 중', '収音中', 'Receiving audio'],
  waiting: ['已收到声音，等待识别', '已收到聲音，等待辨識', '已收到聲音，等候識別', '음성 인식 대기 중', '音声認識を待機中', 'Audio received. Waiting for recognition.'],
  timing: ['同传延迟', '同傳延遲', '傳譯延遲', '통역 지연', '通訳の遅延', 'Interpreting latency'],
  first: ['首译字', '首譯字', '首譯字', '첫 번역', '最初の訳文', 'First translation'],
  packet: ['首音包', '首個音訊封包', '首個音訊封包', '첫 오디오 패킷', '最初の音声パケット', 'First audio packet'],
  played: ['开始播放', '開始播放', '開始播放', '재생 시작', '再生開始', 'Playback start'],
  final: ['译文定稿', '譯文定稿', '譯文定稿', '번역 확정', '訳文確定', 'Final translation'],
  failed: ['失败', '失敗', '失敗', '실패', '失敗', 'Failed'],
} as const

export function liveText(language: UiLanguage, key: keyof typeof dictionary) {
  const index = ['zh-CN', 'zh-TW', 'zh-HK', 'ko', 'ja', 'en'].indexOf(language)
  return dictionary[key][index] ?? dictionary[key][5]
}

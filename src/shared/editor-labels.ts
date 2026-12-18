import type { UiLanguage } from './languages'

const labels = {
  missingTags: ["缺少必填标签「{tags}」","缺少必填標籤「{tags}」","Add the required tags ({tags})","必須タグがありません（{tags}）","필수 태그가 없습니다({tags})"],
  draftKept: ["已保留草稿，翻译仍使用上次有效的模板。","已保留草稿，翻譯仍使用上次有效的範本。","Draft kept. Translation still uses the last valid template.","下書きを保持しました。翻訳には前回の有効なテンプレートを使用します。","초안을 보관했습니다. 번역에는 마지막으로 유효했던 템플릿이 계속 사용됩니다."],
  prompt: ["字幕台词","字幕台詞","Subtitle dialogue","字幕の台詞","자막 대사"],
  hint: ["用于字幕结构化翻译。行号和回填格式由程序处理。","用於字幕結構化翻譯。行號及回填格式由程式處理。","Structured subtitles. Line IDs and formatting are handled automatically.","字幕用。行番号と出力形式は自動処理されます。","자막 전용입니다. 줄 번호와 출력 형식은 자동으로 처리합니다."],
  all: ["翻译全部缺项","翻譯全部缺項","Translate all missing","未翻訳をすべて翻訳","미번역 모두 번역"],
  export: ["导出已完成","匯出已完成","Export completed","完了分を出力","완료 파일 내보내기"],
  review: ["在视频翻译中校对","在影片翻譯中校對","Review in Video Translation","動画翻訳で校正","동영상 번역에서 교정"],
  tsv: ["导出术语 TSV","匯出術語 TSV","Export terms as TSV","用語を TSV 出力","용어 TSV 내보내기"],
  failed: ["有未完成的文件，请检查后重试。","有未完成的檔案，請檢查後重試。","Some files are incomplete. Check and retry.","未完了のファイルを確認して再実行してください。","미완료 파일을 확인하고 다시 시도하세요."],
  preserve: ["保留原文","保留原文","Kept as source","原文を保持","원문 유지"],
  resume: ["恢复本地草稿","恢復本機草稿","Restore local draft","下書きを復元","로컬 초안 복원"],
  transfer: ["来自浏览器的字幕","來自瀏覽器的字幕","Captions from browser","ブラウザーの字幕","브라우저 자막"],
  record: ["保存到同传记录","儲存至口譯紀錄","Save to records","履歴に保存","기록에 저장"],
  untimed: ["无视频时间轴，仅保存文字","無影片時間軸，只儲存文字","Text only, no video timeline","動画の時間情報なし。テキストのみ","동영상 시간 정보 없음. 텍스트만 저장"],
  resetScope: ["导出语言、原文和译文，不包含备注、密钥或设置。","匯出語言、原文及譯文，不包含備註、金鑰或設定。","Exports language, source and translation without notes, keys or settings.","言語、原文、訳文のみ。メモ、キー、設定は含みません。","언어, 원문, 번역만 포함합니다. 메모, 키, 설정은 제외됩니다."],
}

export function editorLabels(language: UiLanguage) {
  const index = { 'zh-CN': 0, 'zh-TW': 1, 'zh-HK': 1, en: 2, ja: 3, ko: 4 }[language]
  return Object.fromEntries(Object.entries(labels).map(([key, values]) => [key, values[index]])) as Record<keyof typeof labels, string>
}

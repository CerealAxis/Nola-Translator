import type { UiLanguage } from '@/i18n'
import type { SampleLanguage } from '../game/demo/session'

export const revisedGameTranslation = {
  zh: '信上没有署名。',
  'zh-Hant': '信上沒有署名。',
  en: 'The letter is unsigned.',
  ja: '差出人の名は書かれていません。',
  ko: '편지에 보낸 사람 이름이 없어요.',
} satisfies Record<SampleLanguage, string>

export const transcript = {
  en: ['The public preview moves to Friday.', 'I will send the updated schedule before noon.', 'We should review the subtitles together before sharing them.'],
  'zh-CN': ['公开预览改到周五。', '我会在中午前发出更新后的日程。', '先一起核对字幕，再发给团队。'],
  'zh-TW': ['公開預覽改到週五。', '我會在中午前發出更新後的行程。', '先一起核對字幕，再發給團隊。'],
  'zh-HK': ['公開預覽改到星期五。', '我會在中午前發出更新後的日程。', '先一起核對字幕，再發給團隊。'],
  ja: ['公開プレビューは金曜日に変更します。', '正午までに新しい日程を共有します。', 'その前に字幕を一緒に確認しましょう。'],
  ko: ['공개 프리뷰를 금요일로 옮깁니다.', '정오 전에 새 일정을 공유하겠습니다.', '먼저 자막을 함께 검토해요.'],
} satisfies Record<UiLanguage, readonly string[]>

export const liveTranscript = {
  en: ['We’re moving the public preview to Friday afternoon.', 'I’ll share the updated schedule with the team before noon.', 'Let’s review the subtitles together before we share the draft.'],
  'zh-CN': ['我们把公开预览改到本周五下午，给大家多留一点准备时间。', '我会在中午前把更新后的日程发给团队，方便大家安排时间。', '我们先一起核对字幕，确认译文之后再把共享稿发出去。'],
  'zh-TW': ['我們把公開預覽改到本週五下午，給大家多留一點準備時間。', '我會在中午前把更新後的行程發給團隊，方便大家安排時間。', '我們先一起核對字幕，確認譯文之後再把共享稿發出去。'],
  'zh-HK': ['我們把公開預覽改到本星期五下午，給大家多留一點準備時間。', '我會在中午前把更新後的日程發給團隊，方便大家安排時間。', '我們先一起核對字幕，確認譯文之後再把共享稿發出去。'],
  ja: ['準備の時間を確保するため、公開プレビューを今週の金曜日の午後に変更します。', '正午までに新しいスケジュールをチームに共有します。', '字幕を一緒に確認してから、共有用の原稿を送りましょう。'],
  ko: ['준비 시간을 확보할 수 있도록 공개 프리뷰를 이번 주 금요일 오후로 옮깁니다.', '팀에서 일정을 조정할 수 있도록 정오 전에 새 일정을 공유하겠습니다.', '초안을 공유하기 전에 자막을 함께 확인하고 번역을 점검해요.'],
} satisfies Record<UiLanguage, readonly string[]>

export const recordingFollowup = {
  en: ['I’ve added the latest video to the shared draft. Use that version to check the subtitle timings.', 'I’ll review the opening first, since a few lines switch speakers very quickly.', 'Please mark any lines that overlap, and leave a note if the translation needs more context.', 'Once the review is done, I’ll export a fresh copy with the corrected timings.', 'We can send the final link to the team on Friday morning.'],
  'zh-CN': ['我已经把最新版视频放进共享稿了，核对时间轴时用这个版本。', '我先检查开场那一段，那里有几句对白的说话人切换得很快。', '如果发现两句字幕重叠，先标出来。译文需要补充语境的地方也可以留个备注。', '校对结束后，我会按修正后的时间轴再导出一份。', '周五上午确认最终版本之后，我们再把链接发给团队。'],
  'zh-TW': ['我已經把最新版影片放進共享稿了，核對時間軸時請用這個版本。', '我先檢查開場那一段，那裡有幾句對白的說話者切換得很快。', '如果發現兩句字幕重疊，請先標出來。譯文需要補充語境的地方也可以留下備註。', '校對結束後，我會依修正後的時間軸再匯出一份。', '週五上午確認最終版本之後，我們再把連結發給團隊。'],
  'zh-HK': ['我已把最新版影片放進共享稿了，核對時間軸時請用這個版本。', '我先檢查開場那段，有幾句對白很快就換了說話者。', '如果發現兩句字幕重疊，請先標出來。譯文需要補充語境的地方也可以加上備註。', '校對完成後，我會按修正後的時間軸再匯出一份。', '星期五上午確認最終版本後，我們再把連結發給團隊。'],
  ja: ['共有原稿に最新版の動画を追加しました。字幕のタイミングはこの版で確認してください。', '冒頭は話者が短い間隔で切り替わるので、先に確認します。', '字幕の重なりを見つけたら印を付け、訳に補足が必要な箇所にはメモを残してください。', '校正が終わったら、修正したタイミングで新しいファイルを書き出します。', '金曜日の午前中に最終版を確認してからリンクを共有しましょう。'],
  ko: ['공유 초안에 최신 영상을 올렸어요. 자막 타이밍은 이 버전에서 확인해 주세요.', '첫 부분에는 화자가 빠르게 바뀌는 대사가 몇 개 있어서 먼저 살펴볼게요.', '자막이 겹치는 곳을 표시하고 맥락을 더 보충해야 할 번역에는 메모를 남겨 주세요.', '검토가 끝나면 수정된 타이밍을 적용해 새 파일을 내보내겠습니다.', '금요일 오전에 최종본을 확인한 뒤 팀에 링크를 공유해요.'],
} satisfies Record<UiLanguage, readonly string[]>

export const workbenchExample = {
  en: {
    prompt: 'Write a team update. The preview moves to Friday. Ask everyone to check subtitles by Thursday.',
    plan: 'The team needs both dates at a glance. Put Friday’s preview first, then make the Thursday subtitle deadline actionable by saying where to leave corrections.',
    reply: 'Hi team, we’re moving the public preview to Friday. The rest of the schedule stays the same, so please continue with your current assignments.\n\nPlease review the subtitles by Thursday afternoon and leave any wording or timing corrections in the shared draft. I’ll consolidate the feedback and confirm the final version before Friday’s preview.',
  },
  'zh-CN': {
    prompt: '帮我写一封团队通知。公开预览改到周五，请大家周四前核对字幕。',
    plan: '先在开头说明预览改到周五。字幕核对是另一项任务，单独交代周四的截止时间和反馈位置，方便团队直接照着做。',
    reply: '大家好，公开预览改到本周五。其他安排照常，请大家继续按原计划推进手头的工作。\n\n请在周四下午前核对字幕，把措辞或时间轴需要调整的地方标在共享稿上。我会汇总反馈，并在周五预览开始前确认最终版本。',
  },
  'zh-TW': {
    prompt: '幫我寫一封團隊通知。公開預覽改到週五，請大家週四前核對字幕。',
    plan: '先交代預覽日期，再明確說明字幕核對任務。保留週四的截止時間。',
    reply: '大家好，公開預覽改到本週五。其餘行程照常，請大家繼續按原計畫推進手上的工作。\n\n請在週四下午前核對字幕，把措辭或時間軸需要調整的地方標在共享稿上。我會彙整意見，並在預覽開始前確認最終版本。',
  },
  'zh-HK': {
    prompt: '幫我寫一封團隊通知。公開預覽改到星期五，請大家星期四前核對字幕。',
    plan: '先交代預覽日期，再明確說明字幕核對任務。保留星期四的截止時間。',
    reply: '大家好，公開預覽改到本星期五。其餘安排照常，請大家繼續按原計劃處理手上的工作。\n\n請在星期四下午前核對字幕，把措辭或時間軸需要調整的地方標在共享稿上。我會整理意見，並在預覽開始前確認最終版本。',
  },
  ja: {
    prompt: '公開プレビューを金曜日に変更し、木曜までに字幕を確認するようチームに連絡してください。',
    plan: '公開日と字幕確認の期限を分けて伝えます。修正内容を共有する方法も明記します。',
    reply: 'チームの皆さん、公開プレビューを金曜日に変更します。それ以外の日程は変わりませんので、担当の作業は予定どおり進めてください。\n\n木曜日の午後までに字幕を確認し、表現や表示タイミングの修正点を共有原稿に記入してください。プレビューの前に意見をまとめて最終版を確認します。',
  },
  ko: {
    prompt: '공개 프리뷰를 금요일로 옮기고 목요일까지 자막을 검토해 달라고 팀에 알리는 글을 써 주세요.',
    plan: '공개 일정 변경과 자막 검토 기한을 각각 안내합니다. 수정 사항을 남길 위치를 명시합니다.',
    reply: '안녕하세요. 공개 프리뷰를 금요일로 옮깁니다. 나머지 일정은 그대로이니 담당 작업은 예정대로 진행해 주세요.\n\n목요일 오후까지 자막을 검토하고 표현이나 표시 시간을 수정할 부분을 공유 문서에 남겨 주세요. 프리뷰 전에 의견을 모아 최종본을 확인하겠습니다.',
  },
} satisfies Record<UiLanguage, { prompt: string; plan: string; reply: string }>

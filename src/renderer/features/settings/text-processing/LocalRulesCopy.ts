import { useI18n } from '@/i18n'
import { defaultLocalRules, type LocalRule } from '../../../../shared/text-processing'

const names: Record<string, readonly [string, string, string, string]> = {
  'fillers-core': ['刪除嗯、呃等語氣詞', 'Remove Chinese fillers like 嗯 and 呃', '中国語の「嗯」「呃」などを削除', '嗯, 呃 등 중국어 군말 제거'],
  'fillers-bound': ['刪除獨立的啊、哦等語氣詞', 'Remove standalone fillers like 啊 and 哦', '単独の「啊」「哦」などを削除', '단독으로 쓰인 啊, 哦 등 제거'],
  'fillers-en': ['刪除英文語氣詞', 'Remove English fillers like um and uh', '英語の「um」「uh」などを削除', 'um, uh 등 영어 군말 제거'],
  'dedupe-stutter': ['合併重複的代名詞和常用詞', 'Merge repeated Chinese pronouns and common words', '繰り返された中国語の代名詞や常用語をまとめる', '반복된 중국어 대명사와 상용어 합치기'],
  'fillers-soft': ['刪除句首口頭禪', 'Remove Chinese fillers at the start of sentences', '文頭の中国語の口癖を削除', '문장 시작 부분의 중국어 군말 제거'],
  'start-strip-punct': ['刪除句首標點', 'Remove leading punctuation', '文頭の句読点を削除', '문장 앞의 문장 부호 제거'],
  'dedupe-punct': ['合併連續標點', 'Merge consecutive punctuation marks', '連続する句読点をまとめる', '연속된 문장 부호 합치기'],
  'punct-space': ['清除中文標點兩側的空格', 'Remove spaces around Chinese punctuation', '中国語の句読点の前後の空白を削除', '중국어 문장 부호 앞뒤 공백 제거'],
  'trim-spaces': ['合併連續空格', 'Merge consecutive spaces', '連続する空白をまとめる', '연속된 공백 합치기'],
  'collapse-repeat': ['合併連續三次以上的疊字', 'Merge Chinese characters repeated three or more times', '3 回以上連続する漢字をまとめる', '세 번 이상 반복된 한자 합치기'],
  'cjk-latin-space': ['在漢字與英文、數字之間加空格', 'Separate Chinese characters from Latin letters and digits', '漢字と英数字の間に空白を挿入', '한자와 영숫자 사이에 공백 추가'],
  'end-strip-punct': ['去除句末標點，保留問號、驚嘆號和刪節號', 'Remove trailing punctuation except ?, ! and …', '疑問符・感嘆符・三点リーダー以外の末尾の句読点を削除', '물음표, 느낌표, 말줄임표를 제외한 문장 끝 부호 제거'],
}

const labels = {
  batch: ['批量编辑', '批次編輯', 'Bulk edit', '一括編集', '일괄 편집'],
  blacklist: ['黑名单', '黑名單', 'Excluded phrases', '除外する語句', '제외 문구'],
  separated: ['用逗号、竖线或换行分隔', '以逗號、直線或換行分隔', 'Separate with commas, | or line breaks', 'カンマ、| または改行で区切る', '쉼표, | 또는 줄바꿈으로 구분'],
  remove: ['留空则删除匹配内容', '留空可刪除符合的內容', 'Leave blank to delete matches', '空欄にすると一致部分を削除', '일치하는 내용을 삭제하려면 비워 두세요'],
  global: ['全部替换', '全部取代', 'Replace all', 'すべて置換', '모두 바꾸기'],
  ignore: ['忽略大小写', '忽略大小寫', 'Ignore case', '大文字と小文字を区別しない', '대소문자 무시'],
  multiline: ['多行模式', '多行模式', 'Multiline', '複数行モード', '여러 줄 모드'],
  dotAll: ['点号匹配换行', '點號符合換行', 'Dot matches newlines', 'ドットで改行にも一致', '점으로 줄바꿈도 일치'],
  regexHelp: [
    '仅编辑自定义正则。每行一条，行首加 # 停用。',
    '僅編輯自訂正規表示式。每行一條，行首加 # 停用。',
    'Only custom expressions are editable here. Enter one per line. Prefix with # to disable.',
    'カスタム正規表現のみ編集できます。1 行に 1 件、行頭に # を付けると無効になります。',
    '사용자 지정 정규식만 편집합니다. 한 줄에 하나씩 입력하고 비활성화하려면 앞에 #을 붙이세요.',
  ],
  reset: [
    '将恢复内置正则的内容、顺序和开关，并删除自定义正则。',
    '將還原內建正規表示式的內容、順序及開關，並刪除自訂正規表示式。',
    'This restores the built-in expressions, their order and switches, and deletes custom expressions.',
    '組み込みの正規表現、順序、オン・オフを初期状態に戻し、カスタム正規表現を削除します。',
    '기본 정규식의 내용, 순서, 사용 설정을 복원하고 사용자 지정 정규식을 삭제합니다.',
  ],
  invalid: [
    '请检查规则格式、字段长度和规则数量，最多可保存 1,000 条。',
    '請檢查規則格式、欄位長度和規則數量，最多可儲存 1,000 條。',
    'Check the rule format and field lengths. You can save up to 1,000 rules.',
    '書式と入力の長さを確認してください。ルールは 1,000 件まで保存できます。',
    '규칙 형식과 입력 길이를 확인하세요. 최대 1,000개까지 저장할 수 있습니다.',
  ],
  invalidLine: ['第 {n} 行规则格式有误', '第 {n} 行規則格式有誤', 'Invalid rule on line {n}', '{n} 行目のルールが無効です', '{n}번째 줄의 규칙 형식이 잘못되었습니다'],
  sample: [
    '嗯，我我明天下午用Nola开会，， 你能参加吗？',
    '嗯，我我明天下午用Nola開會，， 你能參加嗎？',
    'Um,  can we meet  tomorrow??',
    '明日の会議は  何時ですか？？',
    '내일 회의는  몇 시인가요??',
  ],
} satisfies Record<string, [string, string, string, string, string]>

export function useLocalRulesCopy() {
  const { language } = useI18n()
  const index = { 'zh-CN': 0, 'zh-TW': 1, 'zh-HK': 1, en: 2, ja: 3, ko: 4 }[language]
  function name(rule: LocalRule) {
    const original = defaultLocalRules.find(item => item.id === rule.id)
    if (!original || original.name !== rule.name) return rule.name
    return names[rule.id]?.[index - 1] ?? rule.name
  }
  return { name, l: (key: keyof typeof labels) => labels[key][index] }
}

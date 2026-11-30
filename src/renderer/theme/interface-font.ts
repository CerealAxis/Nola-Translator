import { UI_FONTS, type UiFont } from '../../shared/settings'
import { fontFamilyCss } from '../../shared/desktop-appearance'
export { fontFamilyCss } from '../../shared/desktop-appearance'

const bundledFonts: readonly string[] = UI_FONTS

export async function loadInterfaceFont(font: UiFont): Promise<void> {
  if (font === 'system' || !bundledFonts.includes(font)) return
  const declaration = `14px ${fontFamilyCss(font)}`
  const faces = await document.fonts.load(declaration, 'Nola 中文 日本語 한국어')
  if (!faces.length || faces.some(face => face.status !== 'loaded') || !document.fonts.check(declaration)) {
    throw new Error(`Font unavailable: ${font}`)
  }
}

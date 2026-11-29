import { screenRegionSetSchema } from '../../../shared/screen-translation'

export const GAME_OCR_AREA_KEY = 'nola:game-ocr-regions:v1'

export function loadGameOcrArea() {
  try { return screenRegionSetSchema.parse(JSON.parse(localStorage.getItem(GAME_OCR_AREA_KEY) ?? 'null')) }
  catch { return screenRegionSetSchema.parse({ regions: [] }) }
}

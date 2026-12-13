"""Measured CJK lettering and installed-font access."""
from __future__ import annotations

from ...optional_components import opencv
from functools import lru_cache
import math
import os
import re
from pathlib import Path
import unicodedata
import sys

import numpy as np
from PIL import Image, ImageColor, ImageDraw, ImageFont


class Fonts:
  def __init__(self):
    self.roots = [Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts']
    if os.environ.get('LOCALAPPDATA'):
      self.roots.append(Path(os.environ['LOCALAPPDATA']) / 'Microsoft/Windows/Fonts')
    if sys.platform == 'darwin':
      self.roots = [Path('/System/Library/Fonts'), Path('/Library/Fonts'), Path.home() / 'Library/Fonts']
    elif os.name != 'nt':
      self.roots = [Path('/usr/share/fonts'), Path('/usr/local/share/fonts'),
        Path.home() / '.local/share/fonts', Path.home() / '.fonts']

  @lru_cache(maxsize=1)
  def scan(self):
    faces = {}
    regular = set()
    for root in self.roots:
      for path in sorted(root.rglob('*')):
        if path.suffix.lower() not in ('.ttf', '.otf', '.ttc', '.otc') or not path.is_file():
          continue
        # FreeType signals the end of a collection with an invalid face index.
        for index in range(256 if path.suffix.lower() in ('.ttc', '.otc') else 1):
          try:
            family, style = ImageFont.truetype(str(path), 16, index=index).getname()
          except (OSError, ValueError):
            break
          is_regular = style.casefold() in ('regular', 'normal', 'book')
          if family not in faces or (is_regular and family not in regular):
            faces[family] = (path, index)
            if is_regular:
              regular.add(family)
    return faces

  def list(self):
    return [dict(family=name, weight=400, italic=False) for name in sorted(self.scan())]

  def path(self, family):
    return self.face(family)[0]

  def face(self, family):
    face = self.scan().get(family)
    if face is None:
      raise ValueError('fontMissing')
    return face

  def load(self, family, size):
    path, index = self.face(family)
    return load_font(str(path), index, max(1, int(size)))

  def automatic(self, text, language='zh'):
    locale = language.lower()
    if locale in ('zh-hk', 'zh-tw', 'zh-hant'):
      regional = ('Microsoft JhengHei', 'Microsoft JhengHei UI', 'PMingLiU')
    elif locale.startswith('ja'):
      regional = ('Yu Gothic UI', 'Meiryo', 'MS Gothic')
    elif locale.startswith('ko'):
      regional = ('Malgun Gothic', 'Gulim')
    else:
      regional = ('Microsoft YaHei', 'Microsoft YaHei UI', 'SimSun')
    paths = self.scan()
    preferred = ('Segoe UI', *regional, 'Arial')
    choices = [name for name in dict.fromkeys((*preferred, *sorted(paths))) if name in paths]
    if not choices:
      raise ValueError('fontMissing')
    return next((name for name in choices if not self.missing_glyphs(name, text)), choices[0])

  def missing_glyphs(self, family, text):
    path, index = self.face(family)
    supported = font_characters(str(path), index)
    return any(ord(char) not in supported for char in text
      if not char.isspace() and unicodedata.category(char) not in ('Cf', 'Mn'))


@lru_cache(maxsize=128)
def load_font(path, index, size):
  font = ImageFont.truetype(path, size, index=index)
  try:
    axes = font.get_variation_axes()
    values = [max(axis['minimum'], min(axis['maximum'], 500)) if axis['name'] == b'Weight' else axis['default'] for axis in axes]
    font.set_variation_by_axes(values)
  except (OSError, AttributeError):
    pass
  return font


@lru_cache(maxsize=128)
def font_characters(path, index):
  from fontTools.ttLib import TTFont, TTLibError
  try:
    with TTFont(path, fontNumber=index, lazy=True) as font:
      return frozenset(font.getBestCmap() or {})
  except (OSError, TTLibError):
    return frozenset()


VERTICAL_PUNCTUATION = str.maketrans({'、':'︑', '。':'︒', '（':'︵', '）':'︶', '「':'﹁', '」':'﹂', '『':'﹃', '』':'﹄', 'ー':'丨', '…':'︙'})


def horizontal_lines(text, font, width, stroke):
  lines = []
  for paragraph in text.split('\n'):
    line = ''
    tokens = re.findall(r'[A-Za-z0-9]+(?:[\x27\u2019-][A-Za-z0-9]+)*|.', paragraph)
    for char in tokens:
      if line and font.getlength(line + char) + stroke * 2 > width:
        carry = ''
        if char in '、。，．！？!?：:；;）)]」』】〉》' or line[-1] in '（([「『【〈《':
          carry, line = line[-1], line[:-1]
        if line:
          lines.append(line.rstrip())
        line = carry
      if not line and char.isspace():
        continue
      if font.getlength(char) > width:
        for part in char:
          if line and font.getlength(line + part) + stroke * 2 > width:
            lines.append(line.rstrip())
            line = ''
          line += part
      else:
        line += char
    lines.append(line)
  return lines


def vertical_units(text):
  return re.findall(r'[0-9]{1,2}|[!?！？]{1,2}|[.…]{1,2}|.', text)


def measured(text, style, fonts, size, width, height):
  font = fonts.load(style.get('fontFamily'), size)
  vertical = style['direction'] == 'vertical-rl'
  factor = (1.15 if vertical else 1.25) if style.get('autoLineSpacing') else style.get('lineSpacing', 1.4)
  spacing = max(1, size * factor)
  advance = size * 1.05 if vertical and style.get('autoLineSpacing') else spacing
  stroke = style.get('strokeWidth', 0)
  if style['direction'] == 'vertical-rl':
    count = max(1, math.floor((height - stroke * 2) / advance))
    lines = []
    for paragraph in text.split('\n'):
      units = vertical_units(paragraph)
      columns = max(1, math.ceil(len(units) / count))
      balanced = max(1, math.ceil(len(units) / columns))
      lines.extend(''.join(units[i:i + balanced]) for i in range(0, len(units), balanced))
      if not paragraph:
        lines.append('')
    used_w = (max(0, len(lines)-1) * spacing + size if lines else 0) + stroke * 2
    used_h = max((len(vertical_units(line)) for line in lines), default=0) * advance + stroke * 2
  else:
    lines = horizontal_lines(text, font, width, stroke)
    used_w = max((font.getlength(line) for line in lines), default=0) + stroke * 2
    used_h = (max(0, len(lines)-1) * spacing + size if lines else 0) + stroke * 2
  return font, spacing, lines, used_w, used_h


def region_layout(region, fonts, language):
  style = dict(region['style'])
  text = region.get('targetText') or ''
  match = (region.get('resolvedLayout') or {}).get('fontMatch') if style.get('autoFont') else None
  family = match['selectedFamily'] if match else style.get('fontFamily')
  if (family not in fonts.scan() or (style.get('autoFont') and not match)
      or fonts.missing_glyphs(family, text)):
    family = fonts.automatic(text, language)
    if match:
      match = {**match, 'selectedFamily': family, 'substitution': 'fallback'}
  style['fontFamily'] = family
  size = style['fontSize']
  width, height = region['width'], region['height']
  if region.get('textQuad'):
    points = np.asarray(region['textQuad'])
    width = float((np.linalg.norm(points[1]-points[0])+np.linalg.norm(points[2]-points[3]))/2)
    height = float((np.linalg.norm(points[3]-points[0])+np.linalg.norm(points[2]-points[1]))/2)
  if style.get('autoFontSize'):
    preferred = region.get('sourceFontSize')
    low, high = 6, min(1024, max(6, round(preferred * 1.12))) if preferred else 200
    while low < high:
      mid = (low + high + 1) // 2
      _, _, _, w, h = measured(text, style, fonts, mid, width, height)
      if w <= width and h <= height:
        low = mid
      else:
        high = mid - 1
    size = low
  font, spacing, lines, used_w, used_h = measured(text, style, fonts, size, width, height)
  return dict(fontSize=size, fontFamily=family, lines=lines, lineHeight=spacing,
    glyphAdvance=size*1.05 if style['direction'] == 'vertical-rl' and style.get('autoLineSpacing') else spacing,
    lineSpacing=spacing/max(1,size),
    align='center' if style.get('autoAlign') else style.get('align','center'),
    blockAlign='center' if style.get('autoBlockAlign') else style.get('blockAlign','center'),
    x=region['x'], y=region['y'],
    width=width, height=height, direction=style['direction'], angle=style.get('angle', 0),
    overflow=used_w > width + 1 or used_h > height + 1,
    **({'fontMatch':match} if match else {}))


def offset(align, available, used):
  return 0 if align == 'left' else max(0, available - used) if align == 'right' else max(0, (available - used) / 2)


def render_page(base, regions, fonts, language):
  cv2 = opencv()
  image = base.convert('RGBA')
  for region in regions:
    if region.get('ignored') or not region.get('targetText'):
      continue
    style = region['style']
    layout = region_layout(region, fonts, language)
    region['resolvedLayout'] = layout
    region['qa'] = ['textOverflow'] if layout['overflow'] else []
    if fonts.missing_glyphs(layout['fontFamily'], region['targetText']):
      region['qa'].append('missingGlyph')
    size = layout['fontSize']
    font = fonts.load(layout['fontFamily'], size)
    stroke = round(style.get('strokeWidth', 0))
    width, height = max(2, math.ceil(layout['width'])), max(2, math.ceil(layout['height']))
    layer = Image.new('RGBA', (width, height))
    draw = ImageDraw.Draw(layer)
    lines, spacing = layout['lines'], layout['lineHeight']
    color, outline = style.get('color', '#222222'), style.get('strokeColor', '#ffffff')
    ImageColor.getrgb(color)
    ImageColor.getrgb(outline)
    if style['direction'] == 'vertical-rl':
      block_width = max(0, len(lines)-1) * spacing + size
      block_x = offset(layout['blockAlign'], width, block_width)
      for index, line in enumerate(lines):
        x = block_x + (len(lines) - index - 1) * spacing
        y = offset(layout['align'], height, len(vertical_units(line)) * layout['glyphAdvance'])
        for char in vertical_units(line):
          glyph = char.translate(VERTICAL_PUNCTUATION)
          unit_font = fonts.load(layout['fontFamily'], max(6, round(size * .62))) if len(char) > 1 else font
          draw.text((x + size / 2, y + size / 2), glyph, font=unit_font, fill=color,
            anchor='mm', stroke_width=stroke, stroke_fill=outline)
          y += layout['glyphAdvance']
    else:
      y = offset(layout['blockAlign'], height, max(0,len(lines)-1) * spacing + size)
      for line in lines:
        x = offset(layout['align'], width, font.getlength(line))
        draw.text((x, y), line, font=font, fill=color, anchor='lt', stroke_width=stroke, stroke_fill=outline)
        y += spacing
    if region.get('textQuad'):
      points = np.asarray(region['textQuad'], dtype=np.float32)
      left, top = np.maximum(0, np.floor(points.min(axis=0))).astype(int)
      right, bottom = np.minimum(image.size, np.ceil(points.max(axis=0))+1).astype(int)
      if right <= left or bottom <= top:
        continue
      original = np.array([[0,0],[width-1,0],[width-1,height-1],[0,height-1]], dtype=np.float32)
      matrix = cv2.getPerspectiveTransform(original, (points-[left,top]).astype(np.float32))
      projected = cv2.warpPerspective(np.asarray(layer), matrix, (right-left,bottom-top), flags=cv2.INTER_CUBIC)
      image.alpha_composite(Image.fromarray(projected), (int(left),int(top)))
      continue
    angle = style.get('angle', 0)
    if angle:
      layer = layer.rotate(-angle, expand=True, resample=Image.Resampling.BICUBIC)
    x = round(region['x'] + width / 2 - layer.width / 2)
    y = round(region['y'] + height / 2 - layer.height / 2)
    image.alpha_composite(layer, (x, y))
  return image.convert('RGB')

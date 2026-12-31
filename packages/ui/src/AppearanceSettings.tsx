/**
 * The appearance panel of the settings: light or dark, and how large and how
 * wide the reading text runs. Everything here applies at once and is kept in
 * this browser only.
 *
 * @module @flomo/ui/AppearanceSettings
 */

import { useState } from 'react'

import { DEFAULT_APPEARANCE, FONT_SIZES, LINE_HEIGHTS, LINE_WIDTHS, THEMES } from './appearance.ts'
import type { Appearance, LineWidth, ThemePreference } from './appearance.ts'
import { useAppearance } from './useAppearance.ts'

const THEME_LABELS: Record<ThemePreference, string> = { system: '跟随系统', light: '浅色', dark: '深色' }
const WIDTH_LABELS: Record<LineWidth, string> = { standard: '标准', wide: '宽' }

export function AppearanceSettings() {
  const [appearance, change] = useAppearance()
  const [status, setStatus] = useState('')
  const apply = (patch: Partial<Appearance>) => {
    setStatus(change(patch) ? '已保存到此浏览器' : '浏览器无法保存设置，本次打开期间有效。')
  }
  /**
   * A `<select>` always reports a string. Give back the option it names — the
   * same number or word that is in `options`, not the string it was rendered
   * as — or `undefined` when it names none.
   */
  const chosen = <T extends string | number>(options: readonly T[], value: string): T | undefined =>
    options.find((option) => String(option) === value)
  const select = <T extends string | number>(label: string, value: T, options: readonly T[], text: (option: T) => string,
    changeTo: (option: T) => void) => <label className="fl-field">
      <span className="fl-field-label">{label}</span>
      <select className="fl-input" value={value} onChange={(event) => {
        const option = chosen(options, event.target.value)
        if (option !== undefined) changeTo(option)
      }}>
        {options.map((option) => <option key={option} value={option}>{text(option)}</option>)}
      </select>
    </label>
  return <section className="fl-card-lg fl-appearance" aria-label="外观">
    <h3 className="fl-settings-title">外观</h3>
    <div className="fl-appearance-row">
      <span className="fl-field-label" id="appearance-theme-label">深色模式</span>
      <div className="fl-seg" role="radiogroup" aria-labelledby="appearance-theme-label">
        {THEMES.map((theme) => <button
          key={theme}
          type="button"
          role="radio"
          aria-checked={appearance.theme === theme}
          data-active={appearance.theme === theme}
          className="fl-seg-option"
          onClick={() => apply({ theme })}
        >{THEME_LABELS[theme]}</button>)}
      </div>
    </div>
    <div className="fl-edit-settings-fields">
      {select('字号', appearance.fontSize, FONT_SIZES, (size) => `${size} px`, (fontSize) => apply({ fontSize }))}
      {select('行高', appearance.lineHeight, LINE_HEIGHTS, (height) => `${height} 倍`, (lineHeight) => apply({ lineHeight }))}
      {select('行宽', appearance.lineWidth, LINE_WIDTHS, (width) => WIDTH_LABELS[width], (lineWidth) => apply({ lineWidth }))}
    </div>
    <p className="fl-review-note">
      字号、行高和行宽作用于笔记正文和编辑框，界面其余部分保持不变。标准行宽每行约四十六个字，长笔记更容易读。
    </p>
    <div className="fl-edit-settings-footer">
      <span role="status">{status || '改动即时生效，只保存在此浏览器。'}</span>
      <button type="button" className="fl-button fl-button-ghost" onClick={() => apply(DEFAULT_APPEARANCE)}>恢复默认</button>
    </div>
  </section>
}

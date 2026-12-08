import { describe, expect, it, vi } from 'vitest';
import i18n from '../../scripts/i18n.js';
import { getTypeSettingsEntry } from '../../scripts/type_settings.js';

describe('type_settings cache', () => {
  it('returns undefined for game types without fixtures', () => {
    expect(getTypeSettingsEntry('NoSuchType')).toBeUndefined();
    expect(getTypeSettingsEntry('toString')).toBeUndefined();
  });

  it('builds the table once, not on every lookup', () => {
    getTypeSettingsEntry('GameRoot');
    const spy = vi.spyOn(i18n, 'gettext');
    try {
      for (let i = 0; i < 300; i++) getTypeSettingsEntry('Mission');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('hands every caller its own deep copy', () => {
    const a = getTypeSettingsEntry('GameRoot');
    const b = getTypeSettingsEntry('GameRoot');
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    a.type_data.status_icons.profiles.icon.frameMap.normal.x = -1;
    expect(
      getTypeSettingsEntry('GameRoot').type_data.status_icons.profiles.icon.frameMap.normal.x
    ).toBe(331);
  });

  it('rebuilds the translated strings when the locale changes', () => {
    const before = i18n.getLocale();
    try {
      i18n.setLocale('en_US');
      const en = getTypeSettingsEntry('Mission');
      i18n.setLocale('de_AT');
      const de = getTypeSettingsEntry('Mission');
      expect(JSON.stringify(de)).not.toBe(JSON.stringify(en));
    } finally {
      i18n.setLocale(before);
    }
  });
});

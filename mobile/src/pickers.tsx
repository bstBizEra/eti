// Choice and date fields for the buy screen (data-input review H2/H3). Plain React Native, no
// native date-picker module, so the app needs no new native build: a field opens a sheet with
// the choices (searchable when the list is long) or with day, month and year columns. Each row
// is at least 44 pt and named for screen readers; dates outside `min`/`max` cannot be chosen.
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Button, T } from './components';
import { clampDate, composeDate, dateParts, formatDate, monthNames } from './dates';
import { useI18n } from './i18n';
import type { Option } from './places';
import { colors, space } from './theme';

/** The field as shown in the form: label, current value (or placeholder), error. */
function FieldButton({
  label,
  value,
  placeholder,
  hint,
  error,
  disabled,
  onPress,
}: {
  label: string;
  value: string;
  placeholder: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.field}>
      <T bold>{label}</T>
      {hint ? <T style={styles.hint}>{hint}</T> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value || placeholder}`}
        accessibilityHint={error}
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={onPress}
        style={[styles.input, error ? styles.inputError : null, disabled && { opacity: 0.55 }]}
      >
        <T style={[{ flex: 1 }, !value && { color: colors.muted }]}>{value || placeholder}</T>
        <T style={styles.chevron}>▾</T>
      </Pressable>
      {error ? (
        <T style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </T>
      ) : null}
    </View>
  );
}

function Sheet({
  title,
  visible,
  onClose,
  children,
}: {
  title: string;
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.sheetHead}>
            <T bold style={{ flex: 1 }} accessibilityRole="header">
              {title}
            </T>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Close')}
              onPress={onClose}
              style={styles.close}
            >
              <T bold style={{ color: colors.primary }}>
                {t('Close')}
              </T>
            </Pressable>
          </View>
          {children}
        </View>
      </View>
    </Modal>
  );
}

/** One choice from a list; a search box appears when there are more than 12 choices. */
export function PickerField({
  label,
  options,
  value,
  onChange,
  placeholder,
  hint,
  error,
  disabled,
  firstCount = 0,
  firstTitle,
  restTitle,
}: {
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  hint?: string;
  error?: string;
  disabled?: boolean;
  /** The first N options are a group of their own (for example neighbouring countries). */
  firstCount?: number;
  firstTitle?: string;
  restTitle?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = options.find((o) => o.value === value);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q)
      return options
        .filter((o) => `${o.label} ${o.value} ${o.detail ?? ''}`.toLowerCase().includes(q))
        .map((o) => ({ ...o, heading: undefined as string | undefined }));
    return options.map((o, i) => ({
      ...o,
      heading:
        firstCount && i === 0 ? firstTitle : firstCount && i === firstCount ? restTitle : undefined,
    }));
  }, [options, query, firstCount, firstTitle, restTitle]);
  const close = () => {
    setOpen(false);
    setQuery('');
  };
  return (
    <>
      <FieldButton
        label={label}
        value={current?.label ?? (value || '')}
        placeholder={placeholder}
        hint={hint}
        error={error}
        disabled={disabled}
        onPress={() => setOpen(true)}
      />
      <Sheet title={label} visible={open} onClose={close}>
        {options.length > 12 ? (
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('Search')}
            accessibilityLabel={`${t('Search')} · ${label}`}
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            style={styles.search}
          />
        ) : null}
        <FlatList
          data={rows}
          keyExtractor={(o) => o.value}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={20}
          ListEmptyComponent={<T style={styles.hint}>{t('No match.')}</T>}
          renderItem={({ item }) => (
            <View>
              {item.heading ? <T style={styles.group}>{item.heading}</T> : null}
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: item.value === value }}
                accessibilityLabel={item.detail ? `${item.label}, ${item.detail}` : item.label}
                onPress={() => {
                  onChange(item.value);
                  close();
                }}
                style={[styles.row, item.value === value && styles.rowOn]}
              >
                <T bold={item.value === value}>{item.label}</T>
                {item.detail ? <T style={styles.hint}>{item.detail}</T> : null}
              </Pressable>
            </View>
          )}
        />
      </Sheet>
    </>
  );
}

/** One column of the date sheet. */
function Column({
  title,
  items,
  selected,
  onPick,
}: {
  title: string;
  items: { value: number; label: string; disabled: boolean }[];
  selected: number;
  onPick: (value: number) => void;
}) {
  const index = Math.max(
    0,
    items.findIndex((i) => i.value === selected),
  );
  return (
    <View style={styles.column}>
      <T bold style={styles.columnTitle}>
        {title}
      </T>
      <FlatList
        data={items}
        keyExtractor={(i) => String(i.value)}
        initialScrollIndex={Math.max(0, index - 2)}
        getItemLayout={(_, i) => ({ length: 48, offset: 48 * i, index: i })}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="radio"
            accessibilityLabel={`${title} ${item.label}`}
            accessibilityState={{ selected: item.value === selected, disabled: item.disabled }}
            disabled={item.disabled}
            onPress={() => onPick(item.value)}
            style={[
              styles.cell,
              item.value === selected && styles.rowOn,
              item.disabled && { opacity: 0.35 },
            ]}
          >
            <T bold={item.value === selected}>{item.label}</T>
          </Pressable>
        )}
      />
    </View>
  );
}

/**
 * A calendar date ("YYYY-MM-DD") chosen as day, month and year. `min` and `max` bound it;
 * `start` is where the sheet opens when the field is empty (for example 30 years ago for a
 * date of birth).
 */
export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  start,
  hint,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min: string;
  max: string;
  start?: string;
  hint?: string;
  error?: string;
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const parts = dateParts(draft) ?? dateParts(clampDate(start ?? min, min, max))!;
  const lo = dateParts(min)!,
    hi = dateParts(max)!;
  const set = (year: number, month: number, day: number) =>
    setDraft(clampDate(composeDate(year, month, day), min, max));
  const years = Array.from({ length: hi.year - lo.year + 1 }, (_, i) => hi.year - i).map((y) => ({
    value: y,
    label: String(y),
    disabled: false,
  }));
  if (years.length < 15) years.reverse(); // Trip dates: this year first; birth years: latest first.
  const months = monthNames(lang).map((name, i) => ({
    value: i + 1,
    label: name,
    disabled: composeDate(parts.year, i + 1, 31) < min || composeDate(parts.year, i + 1, 1) > max,
  }));
  const days = Array.from({ length: 31 }, (_, i) => i + 1)
    .filter((d) => composeDate(parts.year, parts.month, d).endsWith(String(d).padStart(2, '0')))
    .map((d) => {
      const day = composeDate(parts.year, parts.month, d);
      return { value: d, label: String(d), disabled: day < min || day > max };
    });
  return (
    <>
      <FieldButton
        label={label}
        value={dateParts(value) ? formatDate(value, lang) : ''}
        placeholder={t('Choose a date')}
        hint={hint}
        error={error}
        onPress={() => {
          setDraft(dateParts(value) ? value : clampDate(start ?? min, min, max));
          setOpen(true);
        }}
      />
      <Sheet title={label} visible={open} onClose={() => setOpen(false)}>
        <T style={styles.chosen} accessibilityLiveRegion="polite">
          {formatDate(draft, lang)}
        </T>
        <View style={styles.columns}>
          <Column
            title={t('Day')}
            items={days}
            selected={parts.day}
            onPick={(d) => set(parts.year, parts.month, d)}
          />
          <Column
            title={t('Month')}
            items={months}
            selected={parts.month}
            onPick={(m) => set(parts.year, m, parts.day)}
          />
          <Column
            title={t('Year')}
            items={years}
            selected={parts.year}
            onPick={(y) => set(y, parts.month, parts.day)}
          />
        </View>
        <Button
          label={t('Use this date')}
          onPress={() => {
            onChange(clampDate(composeDate(parts.year, parts.month, parts.day), min, max));
            setOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.xs },
  hint: { color: colors.muted, fontSize: 14 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: space.md,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
  },
  inputError: { borderColor: colors.danger, borderWidth: 2 },
  chevron: { color: colors.muted, marginLeft: space.sm },
  error: { color: colors.danger, fontSize: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '85%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: space.lg,
    gap: space.md,
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center' },
  close: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingHorizontal: space.md,
    color: colors.ink,
  },
  group: { color: colors.muted, fontSize: 13, marginTop: space.md, marginBottom: space.xs },
  row: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: 8,
  },
  rowOn: { backgroundColor: colors.mint },
  chosen: { fontSize: 18, textAlign: 'center' },
  columns: { flexDirection: 'row', gap: space.sm, height: 288 },
  column: { flex: 1 },
  columnTitle: { textAlign: 'center', marginBottom: space.xs },
  cell: { height: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 8 },
});
